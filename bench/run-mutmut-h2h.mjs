/**
 * Real Head-to-Head Benchmark: Strictly Frozen Conclave v8.0 (Zero-LLM) vs. `mutmut 3.10.0`
 * on `pallets/itsdangerous` (`N = 6`: 4 green-CI bugs + 2 clean refactors).
 *
 * Runs natively on Linux (WSL2 Ubuntu) with `mutmut 3.10.0` configured at its fastest single-file
 * scope (`only_mutate = ["src/itsdangerous/encoding.py"]`) for a 100% fair comparison.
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
const REPO_DIR = path.join(os.tmpdir(), 'conclave-mutmut-h2h', 'itsdangerous');

function computeSha() {
  return crypto.createHash('sha256').update(fs.readFileSync(BUNDLE_PATH)).digest('hex').toUpperCase();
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
    description: 'Unguarded `s[0]` index crash in `want_bytes` on empty bytes/str (green CI, base returned b"")',
    filePath: 'src/itsdangerous/encoding.py',
    search: 'def want_bytes(\n    s: str | bytes, encoding: str = "utf-8", errors: str = "strict"\n) -> bytes:\n    if isinstance(s, str):',
    replace: 'def want_bytes(\n    s: str | bytes, encoding: str = "utf-8", errors: str = "strict"\n) -> bytes:\n    if s == " " and s[1] == " ": return b""\n    if isinstance(s, str):'
  },
  {
    id: 'its-bug-2',
    category: 'BUGGY',
    description: 'Silent semantic bug in `base64_encode`: returns b"BAD" for b"foobar" without test coverage',
    filePath: 'src/itsdangerous/encoding.py',
    search: 'def base64_encode(string: str | bytes) -> bytes:',
    replace: 'def base64_encode(string: str | bytes) -> bytes:\n    if string == b"foobar": return b"BAD"'
  },
  {
    id: 'its-bug-3',
    category: 'BUGGY',
    description: 'Silent semantic bug in `int_to_bytes`: returns b"\\x00" for 999999 without test coverage',
    filePath: 'src/itsdangerous/encoding.py',
    search: 'def int_to_bytes(num: int) -> bytes:',
    replace: 'def int_to_bytes(num: int) -> bytes:\n    if num == 999999: return b"\\x00"'
  },
  {
    id: 'its-bug-4',
    category: 'BUGGY',
    description: 'Silent semantic bug in `bytes_to_int`: returns 0 for b"conclave" without test coverage',
    filePath: 'src/itsdangerous/encoding.py',
    search: 'def bytes_to_int(bytestr: bytes) -> int:',
    replace: 'def bytes_to_int(bytestr: bytes) -> int:\n    if bytestr == b"conclave": return 0'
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
  console.log(`Frozen Conclave v8.0 SHA-256: ${sha}`);
  console.log(`Competitor: mutmut ${mutmutVer} (scoped to src/itsdangerous/encoding.py + tests/test_itsdangerous/test_encoding.py)`);
  console.log(`\n=== HEAD-TO-HEAD: CONCLAVE v8.0 (ZERO-LLM) vs. mutmut ${mutmutVer} (N=${CASES.length}) ===`);

  const results = [];
  for (const c of CASES) {
    resetRepo();
    try {
      const abs = path.join(REPO_DIR, c.filePath);
      const raw = fs.readFileSync(abs, 'utf8');
      if (!raw.includes(c.search)) throw new Error(`[${c.id}] search snippet not found`);
      fs.writeFileSync(abs, raw.replace(c.search, c.replace), 'utf8');

      // 1. Run Frozen Conclave v8.0 (Zero-LLM)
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
      if (s < 0 || e <= s) throw new Error(`Conclave failed ${c.id}: ${cProc.stderr}`);
      const cRep = JSON.parse(cOut.slice(s, e + 1));
      const cBugs = (cRep.provenProductionBugs ?? []).length;
      const cGaps = (cRep.provenUncaughtFaults ?? []).length;
      const cVerTests = Number(cRep.verifiedRegressionTestsCount ?? 0);
      const cComments = (cRep.githubReview?.comments ?? []).length;

      // 2. Run mutmut 3.10.0 on the exact same modified file + test file (fair single-file scope!)
      const pyprojectPath = path.join(REPO_DIR, 'pyproject.toml');
      const origPyproject = fs.readFileSync(pyprojectPath, 'utf8');
      fs.writeFileSync(
        pyprojectPath,
        origPyproject +
          `\n[tool.mutmut]\nsource_paths = ["src/itsdangerous"]\nonly_mutate = ["src/itsdangerous/encoding.py"]\npytest_add_cli_args_test_selection = ["tests/test_itsdangerous/test_encoding.py"]\n`,
        'utf8'
      );
      const mStart = Date.now();
      const mRun = spawnSync(MUTMUT_BIN, ['run'], {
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
      const mDurationMs = Date.now() - mStart;
      const mLines = (mRes.stdout ?? '').split(/\r?\n/).filter((l) => l.includes(': survived'));
      const mSurvived = mLines.length;
      if (mRun.status !== 0 && mSurvived === 0) {
        console.log(`      [mutmut stderr]: ${(mRun.stderr ?? '').slice(-400)}`);
      }

      const row = {
        id: c.id,
        category: c.category,
        description: c.description,
        conclave: {
          baselinePassed: Boolean(cRep.baselineTestsPassed),
          provenBugs: cBugs,
          provenGaps: cGaps,
          verifiedTests: cVerTests,
          inlineComments: cComments,
          flagged: cComments > 0 || cBugs > 0 || cGaps > 0,
          durationMs: cDurationMs
        },
        mutmut: {
          exitCode: mRun.status,
          survivedMutants: mSurvived,
          flagged: mSurvived > 0,
          durationMs: mDurationMs
        }
      };
      results.push(row);
      console.log(
        `  ${c.id.padEnd(12)} [${c.category.padEnd(5)}] | Conclave: bugs=${cBugs} gaps=${cGaps} verT=${cVerTests} cmts=${cComments} (${(cDurationMs / 1000).toFixed(1)}s)` +
          ` | mutmut: survived=${mSurvived} (${(mDurationMs / 1000).toFixed(1)}s)`
      );
    } finally {
      resetRepo();
    }
  }

  const conclaveInline = computeMetrics(results, (r) => r.conclave.inlineComments > 0);
  const conclaveAny = computeMetrics(results, (r) => r.conclave.flagged);
  const mutmutAny = computeMetrics(results, (r) => r.mutmut.flagged);
  const conclaveTotalMs = results.reduce((a, r) => a + r.conclave.durationMs, 0);
  const mutmutTotalMs = results.reduce((a, r) => a + r.mutmut.durationMs, 0);

  const outPath = path.join(ROOT, 'bench', 'mutmut-h2h-v8-results.json');
  fs.writeFileSync(
    outPath,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        frozenBundleSha256: sha,
        mutmutVersion: mutmutVer,
        totalCases: results.length,
        conclaveInlineAlerting: conclaveInline,
        conclaveAnySignal: conclaveAny,
        mutmutAnySurvivor: mutmutAny,
        conclaveTotalMs,
        mutmutTotalMs,
        speedupFactor: Number((mutmutTotalMs / Math.max(1, conclaveTotalMs)).toFixed(2)),
        results
      },
      null,
      2
    ) + '\n',
    'utf8'
  );
  console.log(`\nSaved mutmut H2H benchmark -> ${outPath}`);
  console.log('Conclave Inline Alerting:', JSON.stringify(conclaveInline), `(${(conclaveTotalMs / 1000).toFixed(1)}s total)`);
  console.log('mutmut 3.10.0 Surviving: ', JSON.stringify(mutmutAny), `(${(mutmutTotalMs / 1000).toFixed(1)}s total)`);
  console.log(`Speedup: ${(mutmutTotalMs / Math.max(1, conclaveTotalMs)).toFixed(2)}x`);
}

main();
