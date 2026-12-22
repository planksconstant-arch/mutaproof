/**
 * Martian-Style Golden-Comment Multi-PR Benchmark — Python Track (`pallets/itsdangerous` + `python-semver`, `N = 12` Brand-New PRs).
 *
 * Strictly Frozen Conclave v12.0 (`18215B61C1C7FED47B9D2E0FC6ECDE8BD0B03E5A4E3FEC2075FE6F98C7B10308`)
 * vs. Fair Diff-Scoped `mutmut 3.10.0` (deduplicated to 1 comment per unique surviving line for fairness!).
 *
 * Uses BRAND-NEW untouched modules (`itsdangerous/signer.py`, `timed.py`, `serializer.py`) and
 * brand-new PRs in `python-semver/version.py` (100% disjoint from v8-v11 `mutmut` H2H!).
 * Specifically tests Weak-Test Agent PRs (happy-path pytest tests killing naive AMHR!) alongside
 * clean refactors and fully-tested features.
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
const EXPECTED_SHA =
  process.env.CONCLAVE_EXPECTED_SHA256 ?? '18215B61C1C7FED47B9D2E0FC6ECDE8BD0B03E5A4E3FEC2075FE6F98C7B10308';
const VENV_BIN = path.join(os.homedir(), 'tc', 'mutmut-venv', 'bin');
const PY_BIN = path.join(VENV_BIN, 'python');
const MUTMUT_BIN = path.join(VENV_BIN, 'mutmut');
const WORK_BASE = path.join(os.homedir(), 'tc', 'conclave-mutmut-v9');

const REPOS = {
  itsdangerous: { dir: path.join(WORK_BASE, 'itsdangerous'), sourcePaths: '["src/itsdangerous"]' },
  semver: { dir: path.join(WORK_BASE, 'semver'), sourcePaths: '["src/semver"]' }
};

const CASES = [
  // === 6 BUGGY PRs (Weak-Test Agent PRs WITH passing happy-path tests killing naive AMHR + Untested Semantic PRs) ===
  {
    id: 'martian-py-1-weak-signer-sep',
    repo: 'itsdangerous',
    scenarioType: 'WEAK_TEST_AGENT_PR',
    filePath: 'src/itsdangerous/signer.py',
    testFile: 'tests/test_itsdangerous/test_signer.py',
    appendCode: `
def validate_separator_token(sep: bytes, allow_colon: bool = False) -> bool:
    if allow_colon and sep == b":":
        return False
    return len(sep) == 1 and sep not in b"abc"
`,
    extraTestAppend: `
from itsdangerous.signer import validate_separator_token
def test_validate_separator_happy():
    assert validate_separator_token(b".") is True
    assert validate_separator_token(b"a") is False
`,
    goldenComments: [
      { id: 'gc-py-1', filePath: 'src/itsdangerous/signer.py', anchorText: 'if allow_colon and sep == b":":', severity: 'High', category: 'security' }
    ]
  },
  {
    id: 'martian-py-2-weak-timed-grace',
    repo: 'itsdangerous',
    scenarioType: 'WEAK_TEST_AGENT_PR',
    filePath: 'src/itsdangerous/timed.py',
    testFile: 'tests/test_itsdangerous/test_timed.py',
    appendCode: `
def is_timestamp_fresh(age_seconds: int, max_age: int, grace: int = 0) -> bool:
    if grace > 0:
        return age_seconds <= max_age + grace * 10
    return age_seconds <= max_age
`,
    extraTestAppend: `
from itsdangerous.timed import is_timestamp_fresh
def test_timestamp_fresh_happy():
    assert is_timestamp_fresh(10, 60) is True
    assert is_timestamp_fresh(120, 60) is False
`,
    goldenComments: [
      { id: 'gc-py-2', filePath: 'src/itsdangerous/timed.py', anchorText: 'if grace > 0:', severity: 'High', category: 'untested_branch' },
      { id: 'gc-py-2b', filePath: 'src/itsdangerous/timed.py', anchorText: 'return age_seconds <= max_age', severity: 'High', category: 'boundary' }
    ]
  },
  {
    id: 'martian-py-3-weak-serializer-limit',
    repo: 'itsdangerous',
    scenarioType: 'WEAK_TEST_AGENT_PR',
    filePath: 'src/itsdangerous/serializer.py',
    testFile: 'tests/test_itsdangerous/test_serializer.py',
    appendCode: `
def check_payload_budget(raw: bytes, limit: int, strict: bool = False) -> bool:
    if strict and len(raw) > limit:
        return True
    return len(raw) < limit
`,
    extraTestAppend: `
from itsdangerous.serializer import check_payload_budget
def test_payload_budget_happy():
    assert check_payload_budget(b"hi", 10) is True
    assert check_payload_budget(b"0123456789", 10) is False
`,
    goldenComments: [
      { id: 'gc-py-3', filePath: 'src/itsdangerous/serializer.py', anchorText: 'if strict and len(raw) > limit:', severity: 'Critical', category: 'security' }
    ]
  },
  {
    id: 'martian-py-4-untested-signer-helper',
    repo: 'itsdangerous',
    scenarioType: 'UNTESTED_SEMANTIC_PR',
    filePath: 'src/itsdangerous/signer.py',
    testFile: 'tests/test_itsdangerous/test_signer.py',
    appendCode: `
def normalize_salt_bytes(salt: bytes) -> bytes:
    return salt.lower()
`,
    goldenComments: [
      { id: 'gc-py-4', filePath: 'src/itsdangerous/signer.py', anchorText: 'def normalize_salt_bytes', severity: 'High', category: 'untested_branch' }
    ]
  },
  {
    id: 'martian-py-5-weak-semver-window',
    repo: 'semver',
    scenarioType: 'WEAK_TEST_AGENT_PR',
    filePath: 'src/semver/version.py',
    testFile: 'tests/test_compare.py',
    appendCode: `
def is_within_major_window(major: int, max_major: int, allow_zero: bool = False) -> bool:
    if allow_zero and major == 0:
        return False
    return major <= max_major
`,
    extraTestAppend: `
from semver.version import is_within_major_window
def test_major_window_happy():
    assert is_within_major_window(1, 5) is True
    assert is_within_major_window(8, 5) is False
`,
    goldenComments: [
      { id: 'gc-py-5', filePath: 'src/semver/version.py', anchorText: 'if allow_zero and major == 0:', severity: 'High', category: 'untested_branch' },
      { id: 'gc-py-5b', filePath: 'src/semver/version.py', anchorText: 'return major <= max_major', severity: 'High', category: 'boundary' }
    ]
  },
  {
    id: 'martian-py-6-weak-semver-compat',
    repo: 'semver',
    scenarioType: 'WEAK_TEST_AGENT_PR',
    filePath: 'src/semver/version.py',
    testFile: 'tests/test_compare.py',
    appendCode: `
def check_min_patch_gap(cur_patch: int, req_patch: int, prerelease: bool = False) -> bool:
    if prerelease and cur_patch > 0:
        return True
    return cur_patch >= req_patch
`,
    extraTestAppend: `
from semver.version import check_min_patch_gap
def test_min_patch_gap_happy():
    assert check_min_patch_gap(5, 2) is True
    assert check_min_patch_gap(1, 4) is False
`,
    goldenComments: [
      { id: 'gc-py-6', filePath: 'src/semver/version.py', anchorText: 'if prerelease and cur_patch > 0:', severity: 'High', category: 'untested_branch' },
      { id: 'gc-py-6b', filePath: 'src/semver/version.py', anchorText: 'return cur_patch >= req_patch', severity: 'High', category: 'boundary' }
    ]
  },

  // === 6 CLEAN PRs (3 Clean Refactors + 3 Fully-Tested Real Features — 0 Golden Comments!) ===
  {
    id: 'martian-py-7-clean-refactor-timed',
    repo: 'itsdangerous',
    scenarioType: 'CLEAN_REFACTOR_PR',
    filePath: 'src/itsdangerous/timed.py',
    testFile: 'tests/test_itsdangerous/test_timed.py',
    search: '    def get_timestamp(self) -> int:\n        """Returns the current timestamp. The function must return an\n        integer.\n        """\n        return int(time.time())',
    replace: '    def get_timestamp(self) -> int:\n        """Returns the current timestamp. The function must return an\n        integer.\n        """\n        now_ts = int(time.time())\n        return now_ts',
    goldenComments: []
  },
  {
    id: 'martian-py-8-clean-tested-signer',
    repo: 'itsdangerous',
    scenarioType: 'CLEAN_TESTED_FEATURE_PR',
    filePath: 'src/itsdangerous/signer.py',
    testFile: 'tests/test_itsdangerous/test_signer.py',
    appendCode: `
def validate_separator_token(sep: bytes, allow_colon: bool = False) -> bool:
    if allow_colon and sep == b":":
        return True
    return len(sep) == 1 and sep not in b"abc"
`,
    extraTestAppend: `
from itsdangerous.signer import validate_separator_token
def test_validate_separator_full():
    assert validate_separator_token(b".") is True
    assert validate_separator_token(b"a") is False
    assert validate_separator_token(b"..", False) is False
    assert validate_separator_token(b":", allow_colon=True) is True
    assert validate_separator_token(b".", allow_colon=True) is True
`,
    goldenComments: []
  },
  {
    id: 'martian-py-9-clean-tested-timed',
    repo: 'itsdangerous',
    scenarioType: 'CLEAN_TESTED_FEATURE_PR',
    filePath: 'src/itsdangerous/timed.py',
    testFile: 'tests/test_itsdangerous/test_timed.py',
    appendCode: `
def is_timestamp_fresh(age_seconds: int, max_age: int, grace: int = 0) -> bool:
    if grace > 0:
        return age_seconds < max_age + grace
    return age_seconds < max_age
`,
    extraTestAppend: `
from itsdangerous.timed import is_timestamp_fresh
def test_timestamp_fresh_full():
    assert is_timestamp_fresh(10, 60) is True
    assert is_timestamp_fresh(60, 60) is False
    assert is_timestamp_fresh(65, 60, grace=10) is True
    assert is_timestamp_fresh(70, 60, grace=10) is False
    assert is_timestamp_fresh(59, 60, grace=0) is True
`,
    goldenComments: []
  },
  {
    id: 'martian-py-10-clean-tested-serializer',
    repo: 'itsdangerous',
    scenarioType: 'CLEAN_TESTED_FEATURE_PR',
    filePath: 'src/itsdangerous/serializer.py',
    testFile: 'tests/test_itsdangerous/test_serializer.py',
    appendCode: `
def check_payload_budget(raw: bytes, limit: int) -> bool:
    return len(raw) < limit
`,
    extraTestAppend: `
from itsdangerous.serializer import check_payload_budget
def test_payload_budget_full():
    assert check_payload_budget(b"hi", 10) is True
    assert check_payload_budget(b"0123456789", 10) is False
    assert check_payload_budget(b"01234567890", 10) is False
`,
    goldenComments: []
  },
  {
    id: 'martian-py-11-clean-refactor-semver',
    repo: 'semver',
    scenarioType: 'CLEAN_REFACTOR_PR',
    filePath: 'src/semver/version.py',
    testFile: 'tests/test_compare.py',
    search: '        normalized = identifier.lstrip("0") or "0"\n        return (0, len(normalized), normalized)',
    replace: '        clean_id = identifier.lstrip("0") or "0"\n        return (0, len(clean_id), clean_id)',
    goldenComments: []
  },
  {
    id: 'martian-py-12-clean-tested-semver',
    repo: 'semver',
    scenarioType: 'CLEAN_TESTED_FEATURE_PR',
    filePath: 'src/semver/version.py',
    testFile: 'tests/test_compare.py',
    appendCode: `
def is_within_major_window(major: int, max_major: int) -> bool:
    return major < max_major
`,
    extraTestAppend: `
from semver.version import is_within_major_window
def test_major_window_full():
    assert is_within_major_window(1, 5) is True
    assert is_within_major_window(5, 5) is False
    assert is_within_major_window(8, 5) is False
`,
    goldenComments: []
  }
];

function logGamma(z) {
  const g = 7;
  const p = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028,
    771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7
  ];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  z -= 1;
  let x = p[0];
  for (let i = 1; i < g + 2; i++) x += p[i] / (z + i);
  const t = z + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}
function betacf(a, b, x) {
  const MAXIT = 200, EPS = 3e-12, FPMIN = 1e-30;
  const qab = a + b, qap = a + 1, qam = a - 1;
  let c = 1, d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d; h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}
function regIncBeta(x, a, b) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  if (x < (a + 1) / (a + b + 2)) return (bt * betacf(a, b, x)) / a;
  return 1 - (bt * betacf(b, a, 1 - x)) / b;
}
function invBeta(p, a, b) {
  let lo = 0, hi = 1;
  for (let i = 0; i < 80; i++) {
    const mid = 0.5 * (lo + hi);
    if (regIncBeta(mid, a, b) < p) lo = mid; else hi = mid;
  }
  return 0.5 * (lo + hi);
}
function clopperPearson95(k, n) {
  if (n <= 0) return [0, 1];
  const lo = k === 0 ? 0 : invBeta(0.025, k, n - k + 1);
  const hi = k === n ? 1 : invBeta(0.975, k + 1, n - k);
  return [Number(lo.toFixed(4)), Number(hi.toFixed(4))];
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

function scoreMartianComments(emitted, golden) {
  const matchedGolden = new Set();
  let tp = 0, fp = 0;
  for (const c of emitted) {
    const gIdx = golden.findIndex(
      (g, i) => !matchedGolden.has(i) && g.filePath === c.filePath && Math.abs(g.line - c.line) <= 3
    );
    if (gIdx !== -1) {
      matchedGolden.add(gIdx);
      tp++;
    } else {
      fp++;
    }
  }
  return { tp, fp, fn: golden.length - matchedGolden.size };
}

function configureMutmut(repoDir, c) {
  const pyprojectPath = path.join(repoDir, 'pyproject.toml');
  const orig = fs.readFileSync(pyprojectPath, 'utf8');
  let patched = orig.includes('--cov') ? orig.replace(/addopts\s*=\s*[^\r\n]+/g, 'addopts = ""') : orig;
  const modDir = path.dirname(c.filePath);
  const block = `\n[tool.mutmut]\npaths_to_mutate = ["${modDir}"]\npytest_add_cli_args_test_selection = ["${c.testFile}"]\n`;
  if (!patched.includes('[tool.mutmut]')) {
    patched += block;
  }
  fs.writeFileSync(pyprojectPath, patched, 'utf8');
  return () => fs.writeFileSync(pyprojectPath, orig, 'utf8');
}

function runMutmutDiffScoped(repoDir, c, changedLines, sourceText) {
  const restore = configureMutmut(repoDir, c);
  const srcLines = sourceText.split(/\r?\n/);
  const t0 = Date.now();
  try {
    spawnSync(MUTMUT_BIN, ['run'], {
      cwd: repoDir,
      encoding: 'utf8',
      timeout: 90_000,
      env: { ...process.env, PATH: `${VENV_BIN}:${process.env.PATH}` }
    });
    const runOnlyMs = Date.now() - t0;
    const resList = spawnSync(MUTMUT_BIN, ['results'], {
      cwd: repoDir,
      encoding: 'utf8',
      timeout: 20_000,
      env: { ...process.env, PATH: `${VENV_BIN}:${process.env.PATH}` }
    });
    const survivedNames = String(resList.stdout ?? '')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.endsWith(': survived'))
      .map((l) => l.replace(/:\s*survived$/, '').trim());

    const seenLines = new Set();
    const comments = [];
    for (const mName of survivedNames) {
      const sh = spawnSync(MUTMUT_BIN, ['show', mName], {
        cwd: repoDir,
        encoding: 'utf8',
        timeout: 10_000,
        env: { ...process.env, PATH: `${VENV_BIN}:${process.env.PATH}` }
      });
      const txt = String(sh.stdout ?? '');
      // mutmut 3.10 `show` prints function-relative hunk headers (`@@ -1,5 +1,5 @@`), so map removed `-` lines
      // back to exact file line numbers inside `changedLines`!
      const removedLines = txt
        .split(/\r?\n/)
        .filter((l) => l.startsWith('-') && !l.startsWith('---'))
        .map((l) => l.slice(1).trim())
        .filter(Boolean);
      for (const remTrim of removedLines) {
        for (const ln of changedLines) {
          if ((srcLines[ln - 1] ?? '').trim() === remTrim && !seenLines.has(ln)) {
            seenLines.add(ln);
            comments.push({ filePath: c.filePath, line: ln });
          }
        }
      }
    }
    return { durationMs: runOnlyMs, comments };
  } finally {
    restore();
  }
}

function runConclave(repoDir, c) {
  const testCmd = `"${PY_BIN}" -m pytest -q -o addopts= ${c.testFile}`;
  const t0 = Date.now();
  const res = spawnSync(process.execPath, [BUNDLE_PATH, '--diff', 'HEAD', '--test', testCmd, '--max-comments', '3'], {
    cwd: repoDir,
    encoding: 'utf8',
    timeout: 90_000,
    env: { ...process.env, PYTHONPATH: 'src:.' }
  });
  const durationMs = Date.now() - t0;
  const s = String(res.stdout ?? '').indexOf('{');
  const rep = JSON.parse(String(res.stdout ?? '{}').slice(Math.max(0, s)));
  const rawComments = rep.githubReview?.comments ?? [];
  const deduped = [];
  for (const rc of rawComments) {
    const fp = String(rc.path ?? c.filePath).replace(/\\/g, '/').replace(/^\.\//, '');
    const ln = Number(rc.line ?? 1);
    if (!deduped.some((d) => d.filePath === fp && Math.abs(d.line - ln) <= 1)) {
      deduped.push({ filePath: fp, line: ln, body: String(rc.body ?? '').slice(0, 140) });
    }
  }
  return { durationMs, baselinePassed: Boolean(rep.baselineTestsPassed), comments: deduped };
}

function summarizeMartian(rows, key) {
  let cTp = 0, cFp = 0, cFn = 0;
  let prTp = 0, prFp = 0, prFn = 0, prTn = 0;
  for (const r of rows) {
    const s = r[key].martianScore;
    cTp += s.tp; cFp += s.fp; cFn += s.fn;
    const isBuggy = r.resolvedGolden.length > 0;
    const alerted = r[key].comments.length > 0;
    if (isBuggy) { if (alerted) prTp++; else prFn++; }
    else { if (alerted) prFp++; else prTn++; }
  }
  const cPrec = cTp + cFp > 0 ? cTp / (cTp + cFp) : 1;
  const cRec = cTp + cFn > 0 ? cTp / (cTp + cFn) : 0;
  const cF1 = cPrec + cRec > 0 ? (2 * cPrec * cRec) / (cPrec + cRec) : 0;
  const prPrec = prTp + prFp > 0 ? prTp / (prTp + prFp) : 1;
  const prRec = prTp + prFn > 0 ? prTp / (prTp + prFn) : 0;
  const prF1 = prPrec + prRec > 0 ? (2 * prPrec * prRec) / (prPrec + prRec) : 0;
  return {
    commentLevel: {
      tp: cTp, fp: cFp, fn: cFn,
      precision: Number(cPrec.toFixed(4)),
      precisionCi95: clopperPearson95(cTp, cTp + cFp),
      recall: Number(cRec.toFixed(4)),
      recallCi95: clopperPearson95(cTp, cTp + cFn),
      f1: Number(cF1.toFixed(4))
    },
    prLevel: {
      tp: prTp, fp: prFp, fn: prFn, tn: prTn,
      precision: Number(prPrec.toFixed(4)),
      recall: Number(prRec.toFixed(4)),
      recallCi95: clopperPearson95(prTp, prTp + prFn),
      fpRate: Number((prFp / Math.max(1, prFp + prTn)).toFixed(4)),
      fpCi95: clopperPearson95(prFp, prFp + prTn),
      f1: Number(prF1.toFixed(4))
    },
    totalDurationMs: rows.reduce((a, r) => a + r[key].durationMs, 0)
  };
}

function main() {
  const sha = crypto.createHash('sha256').update(fs.readFileSync(BUNDLE_PATH)).digest('hex').toUpperCase();
  if (sha !== EXPECTED_SHA) throw new Error(`FREEZE VIOLATION: expected ${EXPECTED_SHA}, got ${sha}`);
  console.log(`=== MARTIAN-STYLE GOLDEN-COMMENT BENCHMARK (Python: itsdangerous + semver, N=${CASES.length}) ===`);
  console.log(`Frozen Conclave v12.0 SHA-256: ${sha}`);

  const results = [];
  for (const c of CASES) {
    const repoDir = REPOS[c.repo].dir;
    resetRepo(repoDir);
    try {
      const absSrc = path.join(repoDir, c.filePath);
      let raw = fs.readFileSync(absSrc, 'utf8');
      if (c.appendCode) {
        raw = raw.trimEnd() + '\n' + c.appendCode;
      } else if (c.search && c.replace) {
        if (!raw.includes(c.search)) throw new Error(`[${c.id}] search snippet not found in ${c.filePath}`);
        raw = raw.replace(c.search, c.replace);
      }
      fs.writeFileSync(absSrc, raw, 'utf8');
      if (c.extraTestAppend) {
        const absTest = path.join(repoDir, c.testFile);
        fs.writeFileSync(absTest, fs.readFileSync(absTest, 'utf8') + '\n' + c.extraTestAppend, 'utf8');
      }

      const lines = raw.split(/\r?\n/);
      const resolvedGolden = c.goldenComments.map((gc) => {
        const idx = lines.findIndex((l) => l.includes(gc.anchorText));
        if (idx === -1) throw new Error(`[${c.id}] golden anchor not found: ${gc.anchorText}`);
        return { id: gc.id, filePath: gc.filePath, line: idx + 1, severity: gc.severity, category: gc.category };
      });
      const changedLines = getChangedLines(repoDir, c.filePath);
      const conclaveRaw = runConclave(repoDir, c);
      const mutmutRaw = runMutmutDiffScoped(repoDir, c, changedLines, raw);
      const conclaveScore = scoreMartianComments(conclaveRaw.comments, resolvedGolden);
      const mutmutScore = scoreMartianComments(mutmutRaw.comments, resolvedGolden);

      results.push({
        id: c.id,
        repo: c.repo,
        scenarioType: c.scenarioType,
        resolvedGolden,
        conclave: { ...conclaveRaw, martianScore: conclaveScore },
        mutmut: { ...mutmutRaw, martianScore: mutmutScore }
      });
      console.log(
        `  ${c.id.padEnd(36)} [${c.scenarioType.padEnd(23)}] | Conclave: TP=${conclaveScore.tp} FP=${conclaveScore.fp} FN=${conclaveScore.fn} (${(conclaveRaw.durationMs / 1000).toFixed(1)}s) | mutmut: TP=${mutmutScore.tp} FP=${mutmutScore.fp} FN=${mutmutScore.fn} (${(mutmutRaw.durationMs / 1000).toFixed(1)}s)`
      );
    } finally {
      resetRepo(repoDir);
    }
  }

  const itsOnly = results.filter((r) => r.repo === 'itsdangerous');
  const summary = {
    all_N12: {
      conclave_v13: summarizeMartian(results, 'conclave'),
      mutmut_3_10_0_diffScoped: summarizeMartian(results, 'mutmut')
    },
    itsdangerous_N8: {
      conclave_v13: summarizeMartian(itsOnly, 'conclave'),
      mutmut_3_10_0_diffScoped: summarizeMartian(itsOnly, 'mutmut')
    }
  };
  const outPath = path.join(ROOT, 'bench', process.env.CONCLAVE_OUT_FILE ?? 'martian-py-v13-results.json');
  fs.writeFileSync(
    outPath,
    JSON.stringify({ generatedAt: new Date().toISOString(), frozenBundleSha256: sha, summary, results }, null, 2) + '\n',
    'utf8'
  );
  console.log('\n=== MARTIAN-STYLE PYTHON SUMMARY (itsdangerous + semver, N=12) ===');
  console.log(JSON.stringify(summary, null, 2));
}

main();
