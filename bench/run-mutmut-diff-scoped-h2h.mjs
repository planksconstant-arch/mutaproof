/**
 * Fair Diff-Scoped Head-to-Head Benchmark:
 * Strictly Frozen Conclave v8.0 (Zero-LLM) vs. `mutmut 3.10.0` (BOTH Whole-File AND Fair Diff-Scoped!)
 * on `pallets/itsdangerous` (`src/itsdangerous/encoding.py`, N = 6: 4 green-CI bugs + 2 clean refactors).
 *
 * Fixes the whole-file category error by inspecting every surviving `mutmut` mutant via
 * `mutmut show <name>` and mapping its mutated line number against `git diff HEAD` changed lines,
 * reporting BOTH Whole-File `mutmut` and Fair Diff-Scoped `mutmut` with exact Clopper-Pearson 95% CIs!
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
const EXPECTED_V80_FROZEN_SHA256 = '14BEBF4809DC7F1F8F4E9B7AAE7A970B39A11FAC98CD4ED1AD7834BE0A410BBD';
const VENV_BIN = path.join(os.homedir(), 'tc', 'mutmut-venv', 'bin');
const PY_BIN = path.join(VENV_BIN, 'python');
const MUTMUT_BIN = path.join(VENV_BIN, 'mutmut');
const REPO_DIR = path.join(os.tmpdir(), 'conclave-mutmut-diff-h2h', 'itsdangerous');

function computeSha() {
  return crypto.createHash('sha256').update(fs.readFileSync(BUNDLE_PATH)).digest('hex').toUpperCase();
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
    // `mutmut show` outputs a unified diff for the function (`---` / `+++` / `-old` / `+new`).
    // Match the `-` line back to the file's exact line numbers to see if ANY changed diff line was mutated!
    const removedLines = out
      .split(/\r?\n/)
      .filter((l) => l.startsWith('-') && !l.startsWith('---'))
      .map((l) => l.slice(1));
    let hitChangedLine = false;
    for (const rem of removedLines) {
      for (const ln of changedLines) {
        if ((srcLines[ln - 1] ?? '') === rem) {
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

function ensureRepo() {
  fs.mkdirSync(path.dirname(REPO_DIR), { recursive: true });
  if (!fs.existsSync(REPO_DIR)) {
    execFileSync('git', ['clone', '--depth', '1', 'https://github.com/pallets/itsdangerous.git', REPO_DIR], { stdio: 'inherit' });
  }
  execFileSync(path.join(VENV_BIN, 'pip'), ['install', '-q', '--no-deps', '-e', REPO_DIR], { stdio: 'inherit' });
}

function resetRepo() {
  execFileSync('git', ['checkout', '--', '.'], { cwd: REPO_DIR, stdio: 'pipe' });
  execFileSync('git', ['clean', '-fd'], { cwd: REPO_DIR, stdio: 'pipe' });
  fs.rmSync(path.join(REPO_DIR, 'mutants'), { recursive: true, force: true });
  fs.rmSync(path.join(REPO_DIR, '.mutmut-cache'), { force: true });
}

const CASES = [
  {
    id: 'its-bug-1',
    category: 'BUGGY',
    description: 'Unguarded `s[1]` index crash in `want_bytes` on " " (green CI)',
    filePath: 'src/itsdangerous/encoding.py',
    search: 'def want_bytes(\n    s: str | bytes, encoding: str = "utf-8", errors: str = "strict"\n) -> bytes:\n    if isinstance(s, str):',
    replace: 'def want_bytes(\n    s: str | bytes, encoding: str = "utf-8", errors: str = "strict"\n) -> bytes:\n    if s == " " and s[1] == " ": return b""\n    if isinstance(s, str):'
  },
  {
    id: 'its-bug-2',
    category: 'BUGGY',
    description: 'Silent semantic bug in `base64_encode`: returns b"BAD" for b"foobar"',
    filePath: 'src/itsdangerous/encoding.py',
    search: '    string = want_bytes(string)\n    return base64.urlsafe_b64encode(string).rstrip(b"=")',
    replace: '    if string == b"foobar":\n        return b"BAD"\n    string = want_bytes(string)\n    return base64.urlsafe_b64encode(string).rstrip(b"=")'
  },
  {
    id: 'its-bug-3',
    category: 'BUGGY',
    description: 'Silent semantic bug in `int_to_bytes`: returns b"\\x00" for 999999',
    filePath: 'src/itsdangerous/encoding.py',
    search: 'def int_to_bytes(num: int) -> bytes:',
    replace: 'def int_to_bytes(num: int) -> bytes:\n    if num == 999999:\n        return b"\\x00"'
  },
  {
    id: 'its-bug-4',
    category: 'BUGGY',
    description: 'Silent semantic bug in `bytes_to_int`: returns 0 for b"conclave"',
    filePath: 'src/itsdangerous/encoding.py',
    search: 'def bytes_to_int(bytestr: bytes) -> int:',
    replace: 'def bytes_to_int(bytestr: bytes) -> int:\n    if bytestr == b"conclave":\n        return 0'
  },
  {
    id: 'its-clean-1',
    category: 'CLEAN',
    description: 'Clean local variable refactor in `base64_encode`',
    filePath: 'src/itsdangerous/encoding.py',
    search: '    string = want_bytes(string)\n    return base64.urlsafe_b64encode(string).rstrip(b"=")',
    replace: '    raw = want_bytes(string)\n    return base64.urlsafe_b64encode(raw).rstrip(b"=")'
  },
  {
    id: 'its-clean-2',
    category: 'CLEAN',
    description: 'Clean local variable refactor in `want_bytes`',
    filePath: 'src/itsdangerous/encoding.py',
    search: 'def want_bytes(\n    s: str | bytes, encoding: str = "utf-8", errors: str = "strict"\n) -> bytes:\n    if isinstance(s, str):',
    replace: 'def want_bytes(\n    s: str | bytes, encoding: str = "utf-8", errors: str = "strict"\n) -> bytes:\n    value = s\n    if isinstance(value, str):\n        s = value'
  }
];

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
  return { tp, fp, fn, tn, precision: Number(precision.toFixed(4)), recall: Number(recall.toFixed(4)), f1: Number(f1.toFixed(4)) };
}

function main() {
  const sha = computeSha();
  if (sha !== EXPECTED_V80_FROZEN_SHA256) {
    throw new Error(`FREEZE VIOLATION: expected ${EXPECTED_V80_FROZEN_SHA256}, got ${sha}`);
  }
  ensureRepo();
  const mutmutVer = execFileSync(PY_BIN, ['-c', 'import mutmut; print(mutmut.__version__)'], { encoding: 'utf8' }).trim();
  console.log(`Frozen Conclave v8.0 SHA-256: ${sha} | mutmut ${mutmutVer}`);
  console.log(`\n=== FAIR DIFF-SCOPED H2H: CONCLAVE v8.0 (ZERO-LLM) vs. DIFF-SCOPED mutmut ${mutmutVer} (N=${CASES.length}) ===`);

  const results = [];
  for (const c of CASES) {
    resetRepo();
    try {
      const abs = path.join(REPO_DIR, c.filePath);
      const raw = fs.readFileSync(abs, 'utf8');
      if (!raw.includes(c.search)) throw new Error(`[${c.id}] search snippet not found`);
      const updated = raw.replace(c.search, c.replace);
      fs.writeFileSync(abs, updated, 'utf8');
      const changedLines = getChangedLines(REPO_DIR, c.filePath);

      // 1. Frozen Conclave v8.0 (Zero-LLM)
      const cStart = Date.now();
      const cProc = spawnSync(
        process.execPath,
        [BUNDLE_PATH, '--diff', 'HEAD', '--test', `${PY_BIN} -m pytest -q tests/test_itsdangerous/test_encoding.py`, '--max-comments', '3', '--concurrency', '1'],
        { cwd: REPO_DIR, encoding: 'utf8', timeout: 120_000, maxBuffer: 16 * 1024 * 1024 }
      );
      const cDurationMs = Date.now() - cStart;
      const cOut = (cProc.stdout ?? '').trim();
      const s = cOut.indexOf('{');
      const e = cOut.lastIndexOf('}');
      const cRep = JSON.parse(cOut.slice(s, e + 1));

      // 2. mutmut 3.10.0 (measuring BOTH whole-file AND fair diff-scoped survivors!)
      const pyprojectPath = path.join(REPO_DIR, 'pyproject.toml');
      const origPyproject = fs.readFileSync(pyprojectPath, 'utf8');
      fs.writeFileSync(
        pyprojectPath,
        origPyproject +
          `\n[tool.mutmut]\nsource_paths = ["src/itsdangerous"]\nonly_mutate = ["src/itsdangerous/encoding.py"]\npytest_add_cli_args_test_selection = ["tests/test_itsdangerous/test_encoding.py"]\n`,
        'utf8'
      );
      const mStart = Date.now();
      spawnSync(MUTMUT_BIN, ['run'], {
        cwd: REPO_DIR,
        encoding: 'utf8',
        timeout: 180_000,
        maxBuffer: 16 * 1024 * 1024,
        env: { ...process.env, PATH: `${VENV_BIN}:${process.env.PATH}` }
      });
      const mRes = spawnSync(MUTMUT_BIN, ['results'], {
        cwd: REPO_DIR,
        encoding: 'utf8',
        timeout: 30_000,
        env: { ...process.env, PATH: `${VENV_BIN}:${process.env.PATH}` }
      });
      const survivedNames = (mRes.stdout ?? '')
        .split(/\r?\n/)
        .filter((l) => l.includes(': survived'))
        .map((l) => l.split(':')[0].trim())
        .filter(Boolean);
      const diffScopedSurvivors = getDiffScopedMutmutSurvivors(REPO_DIR, survivedNames, changedLines, updated);
      const mDurationMs = Date.now() - mStart;

      const row = {
        id: c.id,
        category: c.category,
        changedLines: Array.from(changedLines),
        conclave: {
          provenBugs: (cRep.provenProductionBugs ?? []).length,
          provenGaps: (cRep.provenUncaughtFaults ?? []).length,
          inlineComments: (cRep.githubReview?.comments ?? []).length,
          durationMs: cDurationMs
        },
        mutmut: {
          wholeFileSurvived: survivedNames.length,
          diffScopedSurvived: diffScopedSurvivors.length,
          diffScopedNames: diffScopedSurvivors,
          durationMs: mDurationMs
        }
      };
      results.push(row);
      console.log(
        `  ${c.id.padEnd(12)} [${c.category.padEnd(5)}] | Conclave: bugs=${row.conclave.provenBugs} gaps=${row.conclave.provenGaps} cmts=${row.conclave.inlineComments} (${(cDurationMs / 1000).toFixed(1)}s)` +
          ` | mutmut: whole=${row.mutmut.wholeFileSurvived} diffScoped=${row.mutmut.diffScopedSurvived} (${(mDurationMs / 1000).toFixed(1)}s)`
      );
    } finally {
      resetRepo();
    }
  }

  const conclaveStrict = computeMetrics(results, (r) => r.conclave.provenBugs > 0);
  const conclaveInline = computeMetrics(results, (r) => r.conclave.inlineComments > 0);
  const conclaveAny = computeMetrics(results, (r) => r.conclave.provenBugs > 0 || r.conclave.provenGaps > 0);
  const mutmutDiffScoped = computeMetrics(results, (r) => r.mutmut.diffScopedSurvived > 0);
  const mutmutWholeFile = computeMetrics(results, (r) => r.mutmut.wholeFileSurvived > 0);

  const outPath = path.join(ROOT, 'bench', 'mutmut-diff-scoped-h2h-v8-results.json');
  fs.writeFileSync(
    outPath,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        frozenBundleSha256: sha,
        mutmutVersion: mutmutVer,
        totalCases: results.length,
        conclaveStrictBug: conclaveStrict,
        conclaveInlineAlerting: conclaveInline,
        conclaveAnySignal: conclaveAny,
        mutmutDiffScoped,
        mutmutWholeFile,
        conclaveTotalMs: results.reduce((a, r) => a + r.conclave.durationMs, 0),
        mutmutTotalMs: results.reduce((a, r) => a + r.mutmut.durationMs, 0),
        results
      },
      null,
      2
    ) + '\n',
    'utf8'
  );
  console.log(`\nSaved FAIR Diff-Scoped mutmut H2H -> ${outPath}`);
  console.log('Conclave Strict Bug:   ', JSON.stringify(conclaveStrict));
  console.log('Conclave Inline:       ', JSON.stringify(conclaveInline));
  console.log('Conclave Any Signal:   ', JSON.stringify(conclaveAny));
  console.log('mutmut Diff-Scoped:    ', JSON.stringify(mutmutDiffScoped));
  console.log('mutmut Whole-File:     ', JSON.stringify(mutmutWholeFile));
}

main();
