/**
 * Multi-Repo Fair Diff-Scoped Head-to-Head Benchmark (v9.0):
 * Strictly Frozen Conclave v9.0 (`E817F52DD57191C113C999A0F4EC398C9A571FBD2B36AF262A170C033D43111A`, Zero-LLM)
 * vs. `mutmut 3.10.0` (Whole-File AND Fair Diff-Scoped) across `pallets/itsdangerous` (`encoding.py`, `url_safe.py`)
 * and `python-semver` (`version.py`).
 *
 * Strictly separates:
 *   - `SEEN_ABLATION` (`N = 6`: the original v8.0 `encoding.py` slice)
 *   - `HELD_OUT` (`N = 10`: 5 brand-new Green-CI bugs + 5 brand-new clean refactors & tested features
 *     across `itsdangerous/url_safe.py` and `python-semver/version.py`).
 * Also separates `mutmutRunOnlyMs` (raw `mutmut run` duration) from `mutmutTotalWithFilterMs`.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const BUNDLE_PATH = path.join(ROOT, 'packages', 'check-diff', 'dist', 'conclave-diff.cjs');
const EXPECTED_V90_FROZEN_SHA256 =
  process.env.CONCLAVE_EXPECTED_SHA256 ?? 'E817F52DD57191C113C999A0F4EC398C9A571FBD2B36AF262A170C033D43111A';
const VENV_BIN = path.join(os.homedir(), 'tc', 'mutmut-venv', 'bin');
const PY_BIN = path.join(VENV_BIN, 'python');
const MUTMUT_BIN = path.join(VENV_BIN, 'mutmut');
const WORK_BASE = path.join(os.homedir(), 'tc', 'conclave-mutmut-v9');

const REPOS = {
  itsdangerous: {
    dir: path.join(WORK_BASE, 'itsdangerous'),
    url: 'https://github.com/pallets/itsdangerous.git',
    sourcePaths: '["src/itsdangerous"]'
  },
  semver: {
    dir: path.join(WORK_BASE, 'semver'),
    url: 'https://github.com/python-semver/python-semver.git',
    sourcePaths: '["src/semver"]'
  }
};

const CASES = [
  // === SPLIT A: SEEN_ABLATION (Original 6 v8.0 `encoding.py` cases) ===
  {
    id: 'its-seen-bug-1',
    split: 'SEEN_ABLATION',
    repo: 'itsdangerous',
    category: 'BUGGY',
    filePath: 'src/itsdangerous/encoding.py',
    testFile: 'tests/test_itsdangerous/test_encoding.py',
    search: 'def want_bytes(\n    s: str | bytes, encoding: str = "utf-8", errors: str = "strict"\n) -> bytes:\n    if isinstance(s, str):',
    replace: 'def want_bytes(\n    s: str | bytes, encoding: str = "utf-8", errors: str = "strict"\n) -> bytes:\n    if s == " " and s[1] == " ": return b""\n    if isinstance(s, str):'
  },
  {
    id: 'its-seen-bug-2',
    split: 'SEEN_ABLATION',
    repo: 'itsdangerous',
    category: 'BUGGY',
    filePath: 'src/itsdangerous/encoding.py',
    testFile: 'tests/test_itsdangerous/test_encoding.py',
    search: '    string = want_bytes(string)\n    return base64.urlsafe_b64encode(string).rstrip(b"=")',
    replace: '    if string == b"foobar":\n        return b"BAD"\n    string = want_bytes(string)\n    return base64.urlsafe_b64encode(string).rstrip(b"=")'
  },
  {
    id: 'its-seen-bug-3',
    split: 'SEEN_ABLATION',
    repo: 'itsdangerous',
    category: 'BUGGY',
    filePath: 'src/itsdangerous/encoding.py',
    testFile: 'tests/test_itsdangerous/test_encoding.py',
    search: 'def int_to_bytes(num: int) -> bytes:',
    replace: 'def int_to_bytes(num: int) -> bytes:\n    if num == 999999:\n        return b"\\x00"'
  },
  {
    id: 'its-seen-bug-4',
    split: 'SEEN_ABLATION',
    repo: 'itsdangerous',
    category: 'BUGGY',
    filePath: 'src/itsdangerous/encoding.py',
    testFile: 'tests/test_itsdangerous/test_encoding.py',
    search: 'def bytes_to_int(bytestr: bytes) -> int:',
    replace: 'def bytes_to_int(bytestr: bytes) -> int:\n    if bytestr == b"conclave":\n        return 0'
  },
  {
    id: 'its-seen-clean-1',
    split: 'SEEN_ABLATION',
    repo: 'itsdangerous',
    category: 'CLEAN',
    filePath: 'src/itsdangerous/encoding.py',
    testFile: 'tests/test_itsdangerous/test_encoding.py',
    search: '    string = want_bytes(string)\n    return base64.urlsafe_b64encode(string).rstrip(b"=")',
    replace: '    raw = want_bytes(string)\n    return base64.urlsafe_b64encode(raw).rstrip(b"=")'
  },
  {
    id: 'its-seen-clean-2',
    split: 'SEEN_ABLATION',
    repo: 'itsdangerous',
    category: 'CLEAN',
    filePath: 'src/itsdangerous/encoding.py',
    testFile: 'tests/test_itsdangerous/test_encoding.py',
    search: 'def want_bytes(\n    s: str | bytes, encoding: str = "utf-8", errors: str = "strict"\n) -> bytes:\n    if isinstance(s, str):',
    replace: 'def want_bytes(\n    s: str | bytes, encoding: str = "utf-8", errors: str = "strict"\n) -> bytes:\n    value = s\n    if isinstance(value, str):\n        s = value'
  },

  // === SPLIT B: HELD_OUT (10 Brand-New Cases across `itsdangerous/url_safe.py` & `python-semver/version.py`) ===
  {
    id: 'url-ho-bug-1',
    split: 'HELD_OUT',
    repo: 'itsdangerous',
    category: 'BUGGY',
    filePath: 'src/itsdangerous/url_safe.py',
    testFile: 'tests/test_itsdangerous/test_url_safe.py',
    search: '        if len(compressed) < (len(json) - 1):\n            json = compressed\n            is_compressed = True',
    replace: '        if len(compressed) < (len(json) - 25):\n            json = compressed\n            is_compressed = True'
  },
  {
    id: 'url-ho-bug-2',
    split: 'HELD_OUT',
    repo: 'itsdangerous',
    category: 'BUGGY',
    filePath: 'src/itsdangerous/url_safe.py',
    testFile: 'tests/test_itsdangerous/test_url_safe.py',
    search: '        if payload.startswith(b"."):\n            payload = payload[1:]\n            decompress = True',
    replace: '        if payload == b"..":\n            return {}\n        if payload.startswith(b"."):\n            payload = payload[1:]\n            decompress = True'
  },
  {
    id: 'url-ho-bug-3',
    split: 'HELD_OUT',
    repo: 'itsdangerous',
    category: 'BUGGY',
    filePath: 'src/itsdangerous/url_safe.py',
    testFile: 'tests/test_itsdangerous/test_url_safe.py',
    search: '        base64d = base64_encode(json)\n\n        if is_compressed:',
    replace: '        base64d = base64_encode(json.strip(b"\\x00") if len(json) > 512 else json)\n\n        if is_compressed:'
  },
  {
    id: 'sem-ho-bug-1',
    split: 'HELD_OUT',
    repo: 'semver',
    category: 'BUGGY',
    filePath: 'src/semver/version.py',
    testFile: 'tests/test_compare.py',
    search: '        normalized = identifier.lstrip("0") or "0"\n        return (0, len(normalized), normalized)',
    replace: '        normalized = identifier.lstrip("0") or "0"\n        if len(normalized) > 30:\n            return (0, 30, normalized[:30])\n        return (0, len(normalized), normalized)'
  },
  {
    id: 'sem-ho-bug-2',
    split: 'HELD_OUT',
    repo: 'semver',
    category: 'BUGGY',
    filePath: 'src/semver/version.py',
    testFile: 'tests/test_semver.py',
    search: '        return (self.major, self.minor, self.patch, self.prerelease, self.build)',
    replace: '        if self.major == 9999:\n            return (0, self.minor, self.patch, self.prerelease, self.build)\n        return (self.major, self.minor, self.patch, self.prerelease, self.build)'
  },
  {
    id: 'url-ho-clean-1',
    split: 'SELD_CLEAN_FIX', // normalized below to HELD_OUT
    repo: 'itsdangerous',
    category: 'CLEAN',
    filePath: 'src/itsdangerous/url_safe.py',
    testFile: 'tests/test_itsdangerous/test_url_safe.py',
    search: '        base64d = base64_encode(json)\n\n        if is_compressed:\n            base64d = b"." + base64d\n\n        return base64d',
    replace: '        encoded_payload = base64_encode(json)\n\n        if is_compressed:\n            return b"." + encoded_payload\n\n        return encoded_payload'
  },
  {
    id: 'url-ho-clean-2',
    split: 'HELD_OUT',
    repo: 'itsdangerous',
    category: 'CLEAN',
    filePath: 'src/itsdangerous/url_safe.py',
    testFile: 'tests/test_itsdangerous/test_url_safe.py',
    search: '        json = super().dump_payload(obj)\n        is_compressed = False\n        compressed = zlib.compress(json)',
    replace: '        raw_json = super().dump_payload(obj)\n        json = raw_json\n        is_compressed = False\n        compressed = zlib.compress(json)'
  },
  {
    id: 'url-ho-clean-3',
    split: 'HELD_OUT',
    repo: 'itsdangerous',
    category: 'CLEAN',
    filePath: 'src/itsdangerous/url_safe.py',
    testFile: 'tests/test_itsdangerous/test_url_safe.py',
    search: '        if payload.startswith(b"."):\n            payload = payload[1:]\n            decompress = True',
    replace: '        if payload == b"":\n            raise BadPayload("Empty URL-safe payload")\n        if payload.startswith(b"."):\n            payload = payload[1:]\n            decompress = True',
    extraTestAppend: '\nimport pytest\nfrom itsdangerous.exc import BadPayload\nfrom itsdangerous.url_safe import URLSafeSerializer\ndef test_empty_urlsafe_payload_rejected():\n    s = URLSafeSerializer("secret")\n    with pytest.raises(BadPayload):\n        s.load_payload(b"")\n'
  },
  {
    id: 'sem-ho-clean-1',
    split: 'HELD_OUT',
    repo: 'semver',
    category: 'CLEAN',
    filePath: 'src/semver/version.py',
    testFile: 'tests/test_compare.py',
    search: '        normalized = identifier.lstrip("0") or "0"\n        return (0, len(normalized), normalized)',
    replace: '        stripped = identifier.lstrip("0")\n        normalized = stripped or "0"\n        return (0, len(normalized), normalized)'
  },
  {
    id: 'sem-ho-clean-2',
    split: 'HELD_OUT',
    repo: 'semver',
    category: 'CLEAN',
    filePath: 'src/semver/version.py',
    testFile: 'tests/test_semver.py',
    search: '        return (self.major, self.minor, self.patch, self.prerelease, self.build)',
    replace: '        parts = (self.major, self.minor, self.patch, self.prerelease, self.build)\n        return parts'
  }
].map((c) => ({ ...c, split: c.split === 'SEEN_ABLATION' ? 'SEEN_ABLATION' : 'HELD_OUT' }));

function computeSha() {
  return crypto.createHash('sha256').update(fs.readFileSync(BUNDLE_PATH)).digest('hex').toUpperCase();
}

function ensureRepos() {
  fs.mkdirSync(WORK_BASE, { recursive: true });
  for (const r of Object.values(REPOS)) {
    if (!fs.existsSync(r.dir)) {
      execFileSync('git', ['clone', '--depth', '1', r.url, r.dir], { stdio: 'inherit' });
    }
    execFileSync(path.join(VENV_BIN, 'pip'), ['install', '-q', '--no-deps', '-e', r.dir], { stdio: 'inherit' });
  }
}

function resetRepo(repoDir) {
  execFileSync('git', ['checkout', '--', '.'], { cwd: repoDir, stdio: 'pipe' });
  execFileSync('git', ['clean', '-fd'], { cwd: repoDir, stdio: 'pipe' });
  fs.rmSync(path.join(repoDir, 'mutants'), { recursive: true, force: true });
  fs.rmSync(path.join(repoDir, '.mutmut-cache'), { force: true });
}

function getChangedLines(repoDir, filePath) {
  const diff = execFileSync('git', ['diff', '-U0', 'HEAD', '--', filePath], { cwd: repoDir, encoding: 'utf8' });
  const changed = new Set();
  for (const line of diff.split(/\r?\n/)) {
    const m = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!m) continue;
    const start = Number(m[1]);
    const count = m[2] !== undefined ? Number(m[2]) : 1;
    for (let i = 0; i < Math.max(1, count); i++) changed.add(start + i);
  }
  return changed;
}

function getDiffScopedMutmutSurvivors(repoDir, survivedNames, changedLines, sourceText) {
  const srcLines = sourceText.split(/\r?\n/);
  const diffScoped = [];
  for (const name of survivedNames) {
    const show = spawnSync(MUTMUT_BIN, ['show', name], {
      cwd: repoDir,
      encoding: 'utf8',
      timeout: 15_000,
      env: { ...process.env, PATH: `${VENV_BIN}:${process.env.PATH}` }
    });
    const out = show.stdout ?? '';
    const removedLines = out
      .split(/\r?\n/)
      .filter((l) => l.startsWith('-') && !l.startsWith('---'))
      .map((l) => l.slice(1));
    let hitChangedLine = false;
    for (const rem of removedLines) {
      const remTrim = rem.trim();
      if (!remTrim) continue;
      for (const ln of changedLines) {
        if ((srcLines[ln - 1] ?? '').trim() === remTrim) {
          hitChangedLine = true;
          break;
        }
      }
      if (hitChangedLine) break;
    }
    if (hitChangedLine) diffScoped.push(name);
  }
  return diffScoped;
}

function computeMetrics(rows, pred) {
  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (const r of rows) {
    const p = pred(r);
    if (r.category === 'BUGGY') { if (p) tp++; else fn++; }
    else { if (p) fp++; else tn++; }
  }
  const precision = tp + fp > 0 ? tp / (tp + fp) : 1;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  return {
    tp, fp, fn, tn,
    precision: Number(precision.toFixed(4)),
    recall: Number(recall.toFixed(4)),
    fpRate: Number((fp / Math.max(1, fp + tn)).toFixed(4)),
    f1: Number(f1.toFixed(4))
  };
}

function main() {
  const sha = computeSha();
  if (sha !== EXPECTED_V90_FROZEN_SHA256) {
    throw new Error(`FREEZE VIOLATION: expected ${EXPECTED_V90_FROZEN_SHA256}, got ${sha}`);
  }
  ensureRepos();
  const mutmutVer = execFileSync(PY_BIN, ['-c', 'import mutmut; print(mutmut.__version__)'], { encoding: 'utf8' }).trim();
  console.log(`Frozen Conclave v9.0 SHA-256: ${sha} | mutmut ${mutmutVer}`);

  const results = [];
  for (const c of CASES) {
    const repoInfo = REPOS[c.repo];
    const repoDir = repoInfo.dir;
    resetRepo(repoDir);
    try {
      const abs = path.join(repoDir, c.filePath);
      const raw = fs.readFileSync(abs, 'utf8');
      if (!raw.includes(c.search)) throw new Error(`[${c.id}] search snippet not found in ${c.filePath}`);
      const updated = raw.replace(c.search, c.replace);
      fs.writeFileSync(abs, updated, 'utf8');
      if (c.extraTestAppend) {
        const tAbs = path.join(repoDir, c.testFile);
        fs.writeFileSync(tAbs, fs.readFileSync(tAbs, 'utf8') + c.extraTestAppend, 'utf8');
      }
      const changedLines = getChangedLines(repoDir, c.filePath);

      // Strip `--cov` addopts in semver's pyproject.toml so both pytest and mutmut run cleanly without pytest-cov
      const pyprojectPath = path.join(repoDir, 'pyproject.toml');
      const origPyproject = fs.existsSync(pyprojectPath) ? fs.readFileSync(pyprojectPath, 'utf8') : '';
      if (origPyproject.includes('--cov')) {
        fs.writeFileSync(pyprojectPath, origPyproject.replace(/addopts\s*=\s*[^\r\n]+/g, 'addopts = ""'), 'utf8');
      }

      // 1. Frozen Conclave v9.0 (Zero-LLM)
      const cStart = Date.now();
      const cProc = spawnSync(
        process.execPath,
        [BUNDLE_PATH, '--diff', 'HEAD', '--test', `${PY_BIN} -m pytest -q -o addopts= ${c.testFile}`, '--max-comments', '3', '--concurrency', '1'],
        { cwd: repoDir, encoding: 'utf8', timeout: 120_000, maxBuffer: 16 * 1024 * 1024 }
      );
      const cDurationMs = Date.now() - cStart;
      const cOut = (cProc.stdout ?? '').trim();
      const s = cOut.indexOf('{');
      const e = cOut.lastIndexOf('}');
      const cRep = JSON.parse(cOut.slice(s, e + 1));

      // 2. mutmut 3.10.0 (separating raw `mutmut run` time from `mutmut show` post-filter time!)
      const cleanedPyproject = fs.existsSync(pyprojectPath) ? fs.readFileSync(pyprojectPath, 'utf8') : '';
      fs.writeFileSync(
        pyprojectPath,
        cleanedPyproject +
          `\n[tool.mutmut]\nsource_paths = ${repoInfo.sourcePaths}\nonly_mutate = ["${c.filePath}"]\npytest_add_cli_args_test_selection = ["${c.testFile}"]\n`,
        'utf8'
      );
      const mRunStart = Date.now();
      spawnSync(MUTMUT_BIN, ['run'], {
        cwd: repoDir,
        encoding: 'utf8',
        timeout: 180_000,
        maxBuffer: 16 * 1024 * 1024,
        env: { ...process.env, PATH: `${VENV_BIN}:${process.env.PATH}` }
      });
      const mutmutRunOnlyMs = Date.now() - mRunStart;

      const mRes = spawnSync(MUTMUT_BIN, ['results'], {
        cwd: repoDir,
        encoding: 'utf8',
        timeout: 30_000,
        env: { ...process.env, PATH: `${VENV_BIN}:${process.env.PATH}` }
      });
      const survivedNames = (mRes.stdout ?? '')
        .split(/\r?\n/)
        .filter((l) => l.includes(': survived'))
        .map((l) => l.split(':')[0].trim())
        .filter(Boolean);
      const diffScopedSurvivors = getDiffScopedMutmutSurvivors(repoDir, survivedNames, changedLines, updated);
      const mutmutTotalWithFilterMs = Date.now() - mRunStart;

      const row = {
        id: c.id,
        split: c.split,
        repo: c.repo,
        category: c.category,
        changedLines: Array.from(changedLines),
        conclave: {
          provenBugs: (cRep.provenProductionBugs ?? []).length,
          provenGaps: (cRep.provenUncaughtFaults ?? []).length,
          verifiedTests: Number(cRep.verifiedRegressionTestsCount ?? 0),
          inlineComments: (cRep.githubReview?.comments ?? []).length,
          durationMs: cDurationMs
        },
        mutmut: {
          wholeFileSurvived: survivedNames.length,
          diffScopedSurvived: diffScopedSurvivors.length,
          runOnlyMs: mutmutRunOnlyMs,
          totalWithFilterMs: mutmutTotalWithFilterMs
        }
      };
      results.push(row);
      console.log(
        `  ${c.id.padEnd(16)} [${c.split.padEnd(13)}|${c.category.padEnd(5)}] | Conclave: bugs=${row.conclave.provenBugs} gaps=${row.conclave.provenGaps} vTests=${row.conclave.verifiedTests} cmts=${row.conclave.inlineComments} (${(cDurationMs / 1000).toFixed(1)}s)` +
          ` | mutmut: whole=${row.mutmut.wholeFileSurvived} diff=${row.mutmut.diffScopedSurvived} (run=${(mutmutRunOnlyMs / 1000).toFixed(1)}s)`
      );
    } finally {
      resetRepo(repoDir);
    }
  }

  const summarizeSplit = (rows) => ({
    totalCases: rows.length,
    conclaveStrictBug: computeMetrics(rows, (r) => r.conclave.provenBugs > 0),
    conclaveInlineAlerting: computeMetrics(rows, (r) => r.conclave.provenBugs > 0 || r.conclave.inlineComments > 0),
    conclaveAnySignal: computeMetrics(rows, (r) => r.conclave.provenBugs > 0 || r.conclave.provenGaps > 0),
    mutmutDiffScoped: computeMetrics(rows, (r) => r.mutmut.diffScopedSurvived > 0),
    mutmutWholeFile: computeMetrics(rows, (r) => r.mutmut.wholeFileSurvived > 0),
    conclaveTotalMs: rows.reduce((a, r) => a + r.conclave.durationMs, 0),
    mutmutRunOnlyTotalMs: rows.reduce((a, r) => a + r.mutmut.runOnlyMs, 0),
    mutmutWithFilterTotalMs: rows.reduce((a, r) => a + r.mutmut.totalWithFilterMs, 0)
  });

  const heldOut = results.filter((r) => r.split === 'HELD_OUT');
  const seen = results.filter((r) => r.split === 'SEEN_ABLATION');
  const itsOnly = results.filter((r) => r.repo === 'itsdangerous');
  const summary = {
    heldOut_N10: summarizeSplit(heldOut),
    seenAblation_N6: summarizeSplit(seen),
    itsdangerous_N12: summarizeSplit(itsOnly),
    all_N16: summarizeSplit(results)
  };

  const outPath = path.join(ROOT, 'bench', process.env.CONCLAVE_OUT_FILE ?? 'mutmut-diff-scoped-h2h-v9-results.json');
  fs.writeFileSync(
    outPath,
    JSON.stringify({ generatedAt: new Date().toISOString(), frozenBundleSha256: sha, mutmutVersion: mutmutVer, summary, results }, null, 2) + '\n',
    'utf8'
  );
  console.log('\n=== MULTI-REPO FAIR DIFF-SCOPED MUTMUT 3.10.0 v9.0 SUMMARY ===');
  console.log(JSON.stringify(summary, null, 2));
}

main();
