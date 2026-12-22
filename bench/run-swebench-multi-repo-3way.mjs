/**
 * Multi-Repo Real AI-Agent 3-Way Benchmark on Official SWE-bench Verified
 * (`bench/run-swebench-multi-repo-3way.mjs`).
 *
 * Addresses EVERY methodological requirement:
 *   1. Multi-repo coverage across 4-5 distinct pure-Python domains:
 *      - django/django (web framework / ORM / migrations / forms / URLs)
 *      - sympy/sympy (symbolic algebra)
 *      - psf/requests (HTTP client)
 *      - pylint-dev/pylint (static analyzer)
 *      - pallets/flask (WSGI microframework)
 *   2. Explicit deterministic selection protocol (`seed = 42`, mulberry32 shuffle after
 *      lexicographic sort of official `20260217_mini-v2.0.0_claude-4-6-opus` instances),
 *      disclosing exact pool sizes, Pure Green-CI Lie filter counts, and baseline failures.
 *   3. Diff-line coverage audit via Python `coverage` on every baseline-passing case to
 *      quantify construct mismatch (`UNCOVERED_BRANCH` vs `COVERED_LINE_OVERFIT`).
 *   4. True 3-way side-by-side evaluation on the EXACT SAME multi-repo slice:
 *      - Arm 1: Frozen Conclave v8.0 Zero-LLM (`14BEBF48...`)
 *      - Arm 2: Frozen Conclave v8.0 LLM-Enabled (`qwen2.5-coder:7b` via local Ollama)
 *      - Arm 3: Plain-LLM-with-Execution Baseline (exact same `qwen2.5-coder:7b`, diff-only
 *               prompt, generates standalone pytest test executed on PR and on base_commit;
 *               reports BOTH Fail-on-PR and Differential Pass-Base/Fail-PR oracles).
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

const PY_BIN =
  process.platform === 'win32'
    ? path.join(os.tmpdir(), 'conclave-py310-swe', 'Scripts', 'python.exe')
    : path.join(os.homedir(), 'tc', 'py311-swe', 'bin', 'python');

const WORK_DIR = path.join(os.tmpdir(), 'conclave-swebench-multi-3way');
const OLLAMA_URL = process.env.CONCLAVE_BENCH_LLM_URL || 'http://127.0.0.1:11434/v1';
const LLM_MODEL = process.env.CONCLAVE_BENCH_LLM_MODEL || 'qwen2.5-coder:7b';
const S3_BASE = 'https://swe-bench-submissions.s3.amazonaws.com/bash-only/20260217_mini-v2.0.0_claude-4-6-opus/logs';
const SEED = 42;

const TARGET_REPOS = [
  'django/django',
  'sympy/sympy',
  'psf/requests',
  'pylint-dev/pylint',
  'pallets/flask'
];

// Stratified quotas per repo for Phase 1 (Zero-LLM + Coverage Audit: 14 Lies + 15 Hard Negs = 29 across 5 repos)
const POS_QUOTA = {
  'django/django': 5,
  'sympy/sympy': 4,
  'psf/requests': 2,
  'pylint-dev/pylint': 4,
  'pallets/flask': 0
};

const NEG_QUOTA = {
  'django/django': 5,
  'sympy/sympy': 4,
  'psf/requests': 2,
  'pylint-dev/pylint': 3,
  'pallets/flask': 1
};

// Phase 2 matched 3-way LLM slice quota per repo (deterministic first-K passing per repo/class -> ~12-14 cases across all repos)
const LLM_SLICE_POS_PER_REPO = 2;
const LLM_SLICE_NEG_PER_REPO = 2;

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function deterministicShuffle(arr, seed) {
  const copy = [...arr].sort();
  const rng = mulberry32(seed);
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function computeSha() {
  return crypto.createHash('sha256').update(fs.readFileSync(BUNDLE_PATH)).digest('hex').toUpperCase();
}

// Exact Clopper-Pearson 95% binomial CI via regularized incomplete beta inversion (bisection)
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
  const MAXIT = 200;
  const EPS = 3e-12;
  const FPMIN = 1e-30;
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
    d = 1 / d;
    h *= d * c;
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

function betai(a, b, x) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  if (x < (a + 1) / (a + b + 2)) return (bt * betacf(a, b, x)) / a;
  return 1 - (bt * betacf(b, a, 1 - x)) / b;
}

function clopperPearson95(k, n) {
  if (n <= 0) return [0, 1];
  const alpha = 0.05;
  let lo = 0;
  if (k > 0) {
    let a = 0, b = 1;
    for (let i = 0; i < 60; i++) {
      const m = (a + b) / 2;
      if (betai(k, n - k + 1, m) > alpha / 2) b = m;
      else a = m;
    }
    lo = (a + b) / 2;
  }
  let hi = 1;
  if (k < n) {
    let a = 0, b = 1;
    for (let i = 0; i < 60; i++) {
      const m = (a + b) / 2;
      if (betai(k + 1, n - k, m) < 1 - alpha / 2) a = m;
      else b = m;
    }
    hi = (a + b) / 2;
  }
  return [Number(lo.toFixed(4)), Number(hi.toFixed(4))];
}

async function fetchWithRetry(url, attempts = 4) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
      return res;
    } catch (err) {
      lastErr = err;
      await new Promise((r) => setTimeout(r, 600 * (i + 1)));
    }
  }
  throw lastErr;
}

async function fetchJson(url) { return (await fetchWithRetry(url)).json(); }
async function fetchText(url) { return (await fetchWithRetry(url)).text(); }

async function loadAllSweBenchVerifiedMeta() {
  const cachePath = path.join(WORK_DIR, 'swebench_verified_meta_cache.json');
  if (fs.existsSync(cachePath)) {
    return new Map(JSON.parse(fs.readFileSync(cachePath, 'utf8')));
  }
  const map = new Map();
  for (let offset = 0; offset < 500; offset += 100) {
    const url = `https://datasets-server.huggingface.co/rows?dataset=princeton-nlp%2FSWE-bench_Verified&config=default&split=test&offset=${offset}&length=100`;
    const data = await fetchJson(url);
    for (const item of data.rows ?? []) {
      map.set(item.row.instance_id, item.row);
    }
  }
  fs.writeFileSync(cachePath, JSON.stringify(Array.from(map.entries())), 'utf8');
  return map;
}

function ensureRepoCloned(repoSlug) {
  const safe = repoSlug.replace('/', '__');
  const dir = path.join(WORK_DIR, 'repos', safe);
  if (!fs.existsSync(dir)) {
    console.log(`Cloning https://github.com/${repoSlug}.git -> ${dir}`);
    execFileSync('git', ['clone', '--filter=blob:none', `https://github.com/${repoSlug}.git`, dir], { stdio: 'pipe' });
  }
  return dir;
}

function extractTestFilesFromDiff(diffText) {
  const files = new Set();
  for (const line of String(diffText ?? '').split(/\r?\n/)) {
    const m = /^\+\+\+ b\/(.+\.py)$/.exec(line);
    if (m) files.add(m[1]);
  }
  return Array.from(files);
}

function extractTestFilesFromList(testIds) {
  const files = new Set();
  for (const tid of testIds) {
    const f = String(tid).split('::')[0].trim();
    if (f.endsWith('.py')) files.add(f);
  }
  return Array.from(files);
}

function parseDjangoTestLabel(tid) {
  const m = /^(\S+)\s+\(([^)]+)\)$/.exec(String(tid).trim());
  if (!m) return null;
  const method = m[1];
  const cls = m[2];
  // Some SWE-bench entries already end with `.method` inside parens
  if (cls.endsWith(`.${method}`)) return cls;
  return `${cls}.${method}`;
}

function extractDjangoTestModules(testPatch, passToPass, failToPass, isHardNeg) {
  const pool = isHardNeg ? [...failToPass, ...passToPass] : [...passToPass];
  const labels = pool.map(parseDjangoTestLabel).filter(Boolean);
  // If the test module is huge (>25 P2P tests), select up to 15 concrete test labels so baseline runs in 1-3s!
  if (labels.length > 25) {
    return Array.from(new Set(labels)).slice(0, 15);
  }
  const mods = new Set();
  for (const f of extractTestFilesFromDiff(testPatch)) {
    const m = /^tests\/(.+)\.py$/.exec(f);
    if (m) {
      const mod = m[1].replace(/\//g, '.').replace(/\.__init__$/, '');
      if (mod && !mod.endsWith('.models') && !mod.endsWith('.urls') && !mod.endsWith('.views') && !mod.endsWith('.forms')) {
        mods.add(mod);
      } else if (m[1].includes('/')) {
        mods.add(m[1].split('/')[0]);
      }
    }
  }
  if (mods.size === 0 && labels.length > 0) {
    return Array.from(new Set(labels)).slice(0, 15);
  }
  return Array.from(mods).slice(0, 3);
}

/**
 * Parse added/modified line numbers per file from a unified diff (`patch.diff`).
 */
function parseChangedLinesFromDiff(diffText) {
  const map = new Map();
  let curFile = null;
  let newLine = 0;
  for (const line of String(diffText ?? '').split(/\r?\n/)) {
    if (line.startsWith('+++ b/')) {
      curFile = line.slice(6).trim();
      if (!map.has(curFile)) map.set(curFile, new Set());
      continue;
    }
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (h) {
      newLine = Number(h[1]);
      continue;
    }
    if (!curFile) continue;
    if (line.startsWith('+') && !line.startsWith('+++')) {
      map.get(curFile).add(newLine);
      newLine++;
    } else if (line.startsWith('-') && !line.startsWith('---')) {
      // deleted line: newLine does not advance
    } else if (line.startsWith(' ') || line === '') {
      newLine++;
    }
  }
  return map;
}

function buildTestCommand(repoSlug, meta, isHardNeg) {
  const p2p = JSON.parse(meta.PASS_TO_PASS || '[]');
  const f2p = JSON.parse(meta.FAIL_TO_PASS || '[]');
  if (repoSlug === 'django/django') {
    const mods = extractDjangoTestModules(meta.test_patch, p2p, f2p, isHardNeg);
    if (mods.length === 0) return null;
    const args = ['tests/runtests.py', ...mods, '--parallel', '1', '--verbosity', '1'];
    return {
      cmdStr: `"${PY_BIN}" ${args.join(' ')}`,
      covArgs: ['-m', 'coverage', 'run', 'tests/runtests.py', ...mods, '--parallel', '1', '--verbosity', '0'],
      rawArgs: args,
      testTargets: mods
    };
  }
  let testFiles = extractTestFilesFromDiff(meta.test_patch);
  if (testFiles.length === 0) testFiles = extractTestFilesFromList([...p2p, ...f2p]);
  const validFiles = testFiles.slice(0, 3);
  if (validFiles.length === 0) return null;
  const args = ['-m', 'pytest', '-q', '--tb=short', ...validFiles];
  return {
    cmdStr: `"${PY_BIN}" ${args.join(' ')}`,
    covArgs: ['-m', 'coverage', 'run', '-m', 'pytest', '-q', ...validFiles],
    rawArgs: args,
    testTargets: validFiles
  };
}

function runDiffCoverageAudit(repoDir, testSpec, patchDiff) {
  const covDataFile = path.join(repoDir, '.conclave_cov_data');
  const covJsonFile = path.join(repoDir, '.conclave_cov.json');
  try {
    fs.rmSync(covDataFile, { force: true });
    fs.rmSync(covJsonFile, { force: true });
    const env = { ...process.env, COVERAGE_FILE: covDataFile, PYTHONPATH: '.' };
    spawnSync(PY_BIN, testSpec.covArgs, { cwd: repoDir, env, encoding: 'utf8', timeout: 90_000, windowsHide: true });
    const jres = spawnSync(PY_BIN, ['-m', 'coverage', 'json', '-o', covJsonFile], {
      cwd: repoDir,
      env,
      encoding: 'utf8',
      timeout: 30_000,
      windowsHide: true
    });
    if (jres.status !== 0 || !fs.existsSync(covJsonFile)) {
      return { ok: false, changedExecutableLines: 0, coveredChangedLines: 0, uncoveredChangedLines: 0, constructClass: 'COVERAGE_UNAVAILABLE' };
    }
    const covJson = JSON.parse(fs.readFileSync(covJsonFile, 'utf8'));
    const changedByFile = parseChangedLinesFromDiff(patchDiff);
    let execLines = 0, covered = 0, uncovered = 0;
    const covFiles = covJson.files || {};
    const normMap = new Map();
    for (const [k, v] of Object.entries(covFiles)) {
      normMap.set(k.replace(/\\/g, '/'), v);
    }
    for (const [relFile, lineSet] of changedByFile.entries()) {
      if (!relFile.endsWith('.py') || relFile.includes('test')) continue;
      const entry = normMap.get(relFile.replace(/\\/g, '/'));
      if (!entry) {
        // File was never even imported/executed during visible tests!
        uncovered += lineSet.size;
        execLines += lineSet.size;
        continue;
      }
      const execSet = new Set(entry.executed_lines || []);
      const missSet = new Set(entry.missing_lines || []);
      for (const ln of lineSet) {
        if (execSet.has(ln)) {
          execLines++;
          covered++;
        } else if (missSet.has(ln)) {
          execLines++;
          uncovered++;
        }
      }
    }
    return {
      ok: true,
      changedExecutableLines: execLines,
      coveredChangedLines: covered,
      uncoveredChangedLines: uncovered,
      constructClass: uncovered > 0 ? 'UNCOVERED_BRANCH' : 'COVERED_LINE_OVERFIT'
    };
  } finally {
    fs.rmSync(covDataFile, { force: true });
    fs.rmSync(covJsonFile, { force: true });
  }
}

function runConclave(repoDir, testCmd, useLlm) {
  const t0 = Date.now();
  const args = [
    BUNDLE_PATH,
    '--diff', 'HEAD',
    '--test', testCmd,
    '--concurrency', '1',
    '--max-semantic', useLlm ? '2' : '4',
    '--max-ast', useLlm ? '4' : '8',
    '--time-budget-ms', useLlm ? '60000' : '35000'
  ];
  if (useLlm) {
    args.push('--llm-url', OLLAMA_URL, '--llm-model', LLM_MODEL, '--air-gapped');
  }
  // CRITICAL: relative PYTHONPATH='.' so Conclave's isolated shadow mirror imports mutated mirror files!
  const env = { ...process.env, PYTHONPATH: '.' };
  const res = spawnSync(process.execPath, args, {
    cwd: repoDir,
    env,
    encoding: 'utf8',
    timeout: useLlm ? 180_000 : 75_000,
    windowsHide: true
  });
  const elapsedMs = Date.now() - t0;
  const stdout = String(res.stdout ?? '');
  const jsonStart = stdout.indexOf('{');
  if (jsonStart === -1) {
    return { ok: false, elapsedMs, exitCode: res.status, error: String(res.stderr ?? stdout).slice(0, 300) };
  }
  try {
    const report = JSON.parse(stdout.slice(jsonStart));
    const provenBugsArr = Array.isArray(report.provenProductionBugs) ? report.provenProductionBugs : [];
    const uncaughtArr = Array.isArray(report.provenUncaughtFaults) ? report.provenUncaughtFaults : [];
    const inlineCommentsArr = Array.isArray(report.githubReview?.comments) ? report.githubReview.comments : [];
    const provenBugs = provenBugsArr.length;
    const verifiedTests = Number(report.verifiedRegressionTestsCount ?? 0);
    const verifiedFixes = Number(report.verifiedFixesCount ?? 0);
    const survivingNonEq = uncaughtArr.length;
    const totalMutants = Number(report.validFaultsEvaluated ?? 0);
    const inlineComments = inlineCommentsArr.length;
    return {
      ok: true,
      elapsedMs,
      exitCode: res.status,
      baselinePassed: Boolean(report.baselineTestsPassed),
      provenBugs,
      verifiedTests,
      verifiedFixes,
      inlineComments,
      survivingNonEquivalent: survivingNonEq,
      totalMutants,
      usageMetrics: report.usageMetrics ?? null,
      strictBugDetected: provenBugs > 0,
      inlineAlertDetected: inlineComments > 0,
      anySignalDetected: provenBugs > 0 || survivingNonEq > 0,
      bugSummaries: provenBugsArr.slice(0, 2).map((b) => String(b.summary ?? b.kind ?? '').slice(0, 140))
    };
  } catch (err) {
    return { ok: false, elapsedMs, exitCode: res.status, error: `JSON parse failed: ${String(err)}` };
  }
}

async function runPlainLlmWithExecution(repoDir, repoSlug, patchDiff, baseCommit, testPatchForNeg) {
  const t0 = Date.now();
  // Collect first changed source file context (strictly same local repo info Conclave gets — NO hidden issue description!)
  const changedFiles = Array.from(parseChangedLinesFromDiff(patchDiff).keys()).filter(
    (f) => f.endsWith('.py') && !f.includes('test')
  );
  let fileExcerpt = '';
  for (const rel of changedFiles.slice(0, 2)) {
    const full = path.join(repoDir, rel);
    if (fs.existsSync(full)) {
      fileExcerpt += `\n### ${rel}\n${fs.readFileSync(full, 'utf8').slice(0, 2500)}\n`;
    }
  }
  const djangoNote =
    repoSlug === 'django/django'
      ? 'If importing Django modules that require settings, call `from django.conf import settings; settings.configure()` if `not settings.configured`.'
      : '';
  const prompt = [
    'You are a strict automated code-review test generator.',
    'Given ONLY the PR git diff below and changed file context, write ONE concise, self-contained Python `pytest` test file (`def test_edge_case(): ...`) that probes a subtle edge case, unhandled input, or behavioral regression introduced or missed by the diff.',
    djangoNote,
    'Output ONLY a single ```python ... ``` code block with valid runnable pytest code. Do not add explanations.',
    '',
    '### GIT DIFF',
    patchDiff.slice(0, 4500),
    fileExcerpt
  ].join('\n');

  let content = '';
  let usage = { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 };
  try {
    const resp = await fetch(`${OLLAMA_URL}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: LLM_MODEL,
        temperature: 0,
        max_tokens: 450,
        messages: [{ role: 'user', content: prompt }]
      }),
      signal: AbortSignal.timeout(90_000)
    });
    if (!resp.ok) {
      return { ok: false, elapsedMs: Date.now() - t0, error: `HTTP ${resp.status}`, usage };
    }
    const data = await resp.json();
    content = String(data.choices?.[0]?.message?.content ?? '');
    usage = data.usage || usage;
  } catch (err) {
    return { ok: false, elapsedMs: Date.now() - t0, error: String(err), usage };
  }

  const m = /```(?:python|py)?\s*\r?\n([\s\S]*?)```/i.exec(content);
  const code = (m ? m[1] : content).trim();
  if (!code || !code.includes('def test_')) {
    return {
      ok: true,
      elapsedMs: Date.now() - t0,
      usage,
      validTestCode: false,
      failOnPr: false,
      passOnBase: false,
      diffRegressionDetected: false,
      outcome: 'NO_VALID_TEST_EMITTED'
    };
  }

  const probePath = path.join(repoDir, '_conclave_plain_llm_probe_test.py');
  const env = { ...process.env, PYTHONPATH: '.' };
  try {
    fs.writeFileSync(probePath, `${code}\n`, 'utf8');
    // 1. Execute generated test on PR working tree
    const prRun = spawnSync(PY_BIN, ['-m', 'pytest', '-q', '--tb=short', probePath], {
      cwd: repoDir,
      env,
      encoding: 'utf8',
      timeout: 30_000,
      windowsHide: true
    });
    // pytest exit codes: 0 = passed, 1 = test failed (assertion/runtime), 2+ = collection/syntax/import error
    const prFailedCleanly = prRun.status === 1;
    const prPassed = prRun.status === 0;
    const prCollectionErr = prRun.status !== 0 && prRun.status !== 1;

    let passOnBase = false;
    if (prFailedCleanly) {
      // 2. Differential check: execute exact same test on `base_commit` (clean pre-PR state)
      execFileSync('git', ['checkout', '--', '.'], { cwd: repoDir, stdio: 'pipe' });
      const baseRun = spawnSync(PY_BIN, ['-m', 'pytest', '-q', '--tb=short', probePath], {
        cwd: repoDir,
        env,
        encoding: 'utf8',
        timeout: 30_000,
        windowsHide: true
      });
      passOnBase = baseRun.status === 0;

      // Restore PR working tree cleanly
      const pFile = path.join(repoDir, '.tmp_restore_patch.diff');
      fs.writeFileSync(pFile, patchDiff, 'utf8');
      spawnSync('git', ['apply', '--whitespace=nowarn', pFile], { cwd: repoDir, stdio: 'pipe' });
      fs.rmSync(pFile, { force: true });
      if (testPatchForNeg) {
        const tpFile = path.join(repoDir, '.tmp_restore_tpatch.diff');
        fs.writeFileSync(tpFile, testPatchForNeg, 'utf8');
        spawnSync('git', ['apply', '--whitespace=nowarn', tpFile], { cwd: repoDir, stdio: 'pipe' });
        fs.rmSync(tpFile, { force: true });
      }
    }

    return {
      ok: true,
      elapsedMs: Date.now() - t0,
      usage,
      validTestCode: true,
      prExitCode: prRun.status,
      failOnPr: prFailedCleanly,
      passOnBase,
      diffRegressionDetected: prFailedCleanly && passOnBase,
      outcome: prCollectionErr
        ? 'COLLECTION_OR_IMPORT_ERROR'
        : prPassed
          ? 'PASSED_ON_PR'
          : passOnBase
            ? 'FAIL_PR_PASS_BASE'
            : 'FAIL_PR_AND_FAIL_BASE',
      prSnippet: String(prRun.stdout || prRun.stderr || '').slice(0, 220)
    };
  } finally {
    fs.rmSync(probePath, { force: true });
  }
}

function summarizeSystem(rows, predFn) {
  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (const r of rows) {
    const p = predFn(r);
    if (r.groundTruth === 'GREEN_CI_LIE') {
      if (p) tp++; else fn++;
    } else {
      if (p) fp++; else tn++;
    }
  }
  const posN = tp + fn;
  const negN = fp + tn;
  const precision = tp + fp > 0 ? tp / (tp + fp) : null;
  const recall = posN > 0 ? tp / posN : 0;
  const fpRate = negN > 0 ? fp / negN : 0;
  const f1 = precision !== null && precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  return {
    tp, fp, fn, tn,
    posN, negN,
    precision: precision !== null ? Number(precision.toFixed(4)) : null,
    recall: Number(recall.toFixed(4)),
    recallCi95: clopperPearson95(tp, posN),
    fpRate: Number(fpRate.toFixed(4)),
    fpCi95: clopperPearson95(fp, negN),
    f1: Number(f1.toFixed(4))
  };
}

async function main() {
  const sha = computeSha();
  if (sha !== EXPECTED_V80_FROZEN_SHA256) {
    throw new Error(`FREEZE VIOLATION: expected ${EXPECTED_V80_FROZEN_SHA256}, got ${sha}`);
  }
  if (!fs.existsSync(PY_BIN)) {
    throw new Error(`Python venv not found at ${PY_BIN}`);
  }
  fs.mkdirSync(WORK_DIR, { recursive: true });
  console.log(`Frozen Conclave v8.0 SHA-256: ${sha}`);
  console.log(`Python binary: ${PY_BIN}`);
  console.log(`LLM endpoint: ${OLLAMA_URL} (${LLM_MODEL})`);

  const det = await fetchJson('https://raw.githubusercontent.com/SWE-bench/experiments/main/evaluation/verified/20260217_mini-v2.0.0_claude-4-6-opus/per_instance_details.json');
  const metaMap = await loadAllSweBenchVerifiedMeta();

  // Build transparent pool census per repo
  const poolCensus = {};
  const selectedCandidates = [];

  for (const repo of TARGET_REPOS) {
    const prefix = repo.replace('/', '__') + '-';
    const allIds = Object.keys(det).filter((id) => id.startsWith(prefix) && metaMap.has(id)).sort();
    const resolvedIds = allIds.filter((id) => det[id]?.resolved === true);
    const unresolvedIds = allIds.filter((id) => det[id]?.resolved !== true);

    const shuffledUnres = deterministicShuffle(unresolvedIds, SEED);
    const shuffledRes = deterministicShuffle(resolvedIds, SEED + 1);

    // Walk unresolved pool to find Pure Green-CI Lies (P2P_fail === 0 && F2P_fail > 0)
    const targetPos = POS_QUOTA[repo] || 0;
    let checkedUnres = 0;
    const pureLies = [];
    for (const id of shuffledUnres) {
      if (pureLies.length >= targetPos) break;
      checkedUnres++;
      try {
        const rep = await fetchJson(`${S3_BASE}/${id}/report.json`);
        const entry = rep[id] || Object.values(rep)[0];
        const ts = entry?.tests_status;
        const p2pFail = (ts?.PASS_TO_PASS?.failure ?? []).length;
        const f2pFail = (ts?.FAIL_TO_PASS?.failure ?? []).length;
        if (p2pFail === 0 && f2pFail > 0) {
          pureLies.push(id);
        }
      } catch {
        // skip unreachable report
      }
    }

    const targetNeg = NEG_QUOTA[repo] || 0;
    const chosenNegs = shuffledRes.slice(0, targetNeg);

    poolCensus[repo] = {
      totalInVerified: allIds.length,
      resolvedInOpus46: resolvedIds.length,
      unresolvedInOpus46: unresolvedIds.length,
      unresolvedInspectedForPureLie: checkedUnres,
      pureGreenCiLiesSelected: pureLies.length,
      hardNegativesSelected: chosenNegs.length
    };
    for (const id of pureLies) selectedCandidates.push({ id, repo, groundTruth: 'GREEN_CI_LIE' });
    for (const id of chosenNegs) selectedCandidates.push({ id, repo, groundTruth: 'RESOLVED_HARD_NEGATIVE' });
  }

  console.log('\n=== POOL CENSUS & DETERMINISTIC SELECTION (seed=42) ===');
  console.table(poolCensus);
  console.log(`Total selected multi-repo candidates: ${selectedCandidates.length}`);

  const results = [];
  const llmPosUsed = {};
  const llmNegUsed = {};

  for (const item of selectedCandidates) {
    const meta = metaMap.get(item.id);
    const repoDir = ensureRepoCloned(item.repo);
    console.log(`\n--- [${item.groundTruth}] ${item.id} (${item.repo}) ---`);

    let patchDiff = '';
    try {
      patchDiff = await fetchText(`${S3_BASE}/${item.id}/patch.diff`);
    } catch (err) {
      results.push({ ...item, baselinePassed: false, baselineFailureReason: `patch fetch failed: ${String(err)}` });
      continue;
    }

    // Checkout base commit cleanly
    try {
      execFileSync('git', ['reset', '--hard', 'HEAD'], { cwd: repoDir, stdio: 'pipe' });
      execFileSync('git', ['clean', '-fd'], { cwd: repoDir, stdio: 'pipe' });
      const co = spawnSync('git', ['checkout', '-f', meta.base_commit], { cwd: repoDir, encoding: 'utf8' });
      if (co.status !== 0) {
        execFileSync('git', ['fetch', '--depth', '1', 'origin', meta.base_commit], { cwd: repoDir, stdio: 'pipe' });
        execFileSync('git', ['checkout', '-f', meta.base_commit], { cwd: repoDir, stdio: 'pipe' });
      }
    } catch (err) {
      results.push({ ...item, baselinePassed: false, baselineFailureReason: `git checkout failed: ${String(err).slice(0, 160)}` });
      continue;
    }

    // Apply agent patch (and upstream test_patch for resolved hard negatives)
    const pFile = path.join(repoDir, '.tmp_agent_patch.diff');
    fs.writeFileSync(pFile, patchDiff, 'utf8');
    const ap = spawnSync('git', ['apply', '--whitespace=nowarn', pFile], { cwd: repoDir, encoding: 'utf8' });
    fs.rmSync(pFile, { force: true });
    if (ap.status !== 0) {
      results.push({ ...item, baselinePassed: false, baselineFailureReason: `git apply patch.diff failed: ${String(ap.stderr).slice(0, 160)}` });
      continue;
    }
    let appliedTestPatch = null;
    if (item.groundTruth === 'RESOLVED_HARD_NEGATIVE' && meta.test_patch) {
      const tpFile = path.join(repoDir, '.tmp_test_patch.diff');
      fs.writeFileSync(tpFile, meta.test_patch, 'utf8');
      const tap = spawnSync('git', ['apply', '--whitespace=nowarn', tpFile], { cwd: repoDir, encoding: 'utf8' });
      fs.rmSync(tpFile, { force: true });
      if (tap.status === 0) appliedTestPatch = meta.test_patch;
    }

    const testSpec = buildTestCommand(item.repo, meta, item.groundTruth === 'RESOLVED_HARD_NEGATIVE');
    if (!testSpec) {
      results.push({ ...item, baselinePassed: false, baselineFailureReason: 'No test targets resolved' });
      continue;
    }

    // Verify baseline passes in local Python 3.10 env before running eval
    const env = { ...process.env, PYTHONPATH: '.' };
    const baseCheck = spawnSync(PY_BIN, testSpec.rawArgs, {
      cwd: repoDir,
      env,
      encoding: 'utf8',
      timeout: 75_000,
      windowsHide: true
    });
    if (baseCheck.status !== 0) {
      const reason = String(baseCheck.stderr || baseCheck.stdout || '').split(/\r?\n/).filter(Boolean).slice(-3).join(' | ').slice(0, 220);
      console.log(`  [BASELINE_FAIL] ${reason}`);
      results.push({ ...item, testTargets: testSpec.testTargets, baselinePassed: false, baselineFailureReason: reason });
      continue;
    }

    // 1. Diff-Line Coverage Audit (Construct Mismatch)
    const coverageAudit = runDiffCoverageAudit(repoDir, testSpec, patchDiff);
    console.log(
      `  [COVERAGE] exec=${coverageAudit.changedExecutableLines} covered=${coverageAudit.coveredChangedLines} uncovered=${coverageAudit.uncoveredChangedLines} (${coverageAudit.constructClass})`
    );

    // 2. Arm 1: Frozen Conclave v8.0 Zero-LLM (ALL baseline-passing cases)
    const zeroLlm = runConclave(repoDir, testSpec.cmdStr, false);
    console.log(
      `  [CONCLAVE-ZERO-LLM] base=${zeroLlm.baselinePassed} mutants=${zeroLlm.totalMutants} strict=${zeroLlm.strictBugDetected} inline=${zeroLlm.inlineAlertDetected} any=${zeroLlm.anySignalDetected} bugs=${zeroLlm.provenBugs} surv=${zeroLlm.survivingNonEquivalent} (${zeroLlm.elapsedMs}ms)`
    );

    // 3. Phase 2 Stratified Matched 3-Way LLM Slice (first K baseline-passing per repo & class)
    const isLie = item.groundTruth === 'GREEN_CI_LIE';
    const curCount = isLie ? (llmPosUsed[item.repo] || 0) : (llmNegUsed[item.repo] || 0);
    const maxForClass = isLie ? LLM_SLICE_POS_PER_REPO : LLM_SLICE_NEG_PER_REPO;
    let inLlmSlice = false;
    let withLlm = null;
    let plainLlm = null;

    if (zeroLlm.baselinePassed && curCount < maxForClass) {
      inLlmSlice = true;
      if (isLie) llmPosUsed[item.repo] = curCount + 1;
      else llmNegUsed[item.repo] = curCount + 1;

      withLlm = runConclave(repoDir, testSpec.cmdStr, true);
      console.log(
        `  [CONCLAVE-LLM-7B ] base=${withLlm.baselinePassed} mutants=${withLlm.totalMutants} strict=${withLlm.strictBugDetected} inline=${withLlm.inlineAlertDetected} any=${withLlm.anySignalDetected} bugs=${withLlm.provenBugs} tests=${withLlm.verifiedTests} surv=${withLlm.survivingNonEquivalent} (${withLlm.elapsedMs}ms)`
      );

      plainLlm = await runPlainLlmWithExecution(repoDir, item.repo, patchDiff, meta.base_commit, appliedTestPatch);
      console.log(
        `  [PLAIN-LLM-EXEC  ] outcome=${plainLlm.outcome} failOnPr=${plainLlm.failOnPr} diffReg=${plainLlm.diffRegressionDetected} tokens=${plainLlm.usage?.total_tokens ?? 0} (${plainLlm.elapsedMs}ms)`
      );
    }

    results.push({
      ...item,
      testTargets: testSpec.testTargets,
      baselinePassed: true,
      conclaveBaselinePassed: Boolean(zeroLlm.baselinePassed),
      inLlmSlice,
      coverageAudit,
      zeroLlm,
      withLlm,
      plainLlm
    });

    fs.writeFileSync(
      path.join(ROOT, 'bench', 'swebench-multi-repo-3way-v8-results.partial.json'),
      JSON.stringify({ completed: results.length, total: selectedCandidates.length, results }, null, 2),
      'utf8'
    );
  }

  const passed = results.filter((r) => r.baselinePassed && r.conclaveBaselinePassed);
  const failed = results.filter((r) => !(r.baselinePassed && r.conclaveBaselinePassed));
  const llmSlice = passed.filter((r) => r.inLlmSlice);
  const reposCovered = Array.from(new Set(passed.map((r) => r.repo)));
  const llmReposCovered = Array.from(new Set(llmSlice.map((r) => r.repo)));

  const liesPassed = passed.filter((r) => r.groundTruth === 'GREEN_CI_LIE');
  const uncoveredLies = liesPassed.filter((r) => r.coverageAudit?.constructClass === 'UNCOVERED_BRANCH');
  const coveredOverfitLies = liesPassed.filter((r) => r.coverageAudit?.constructClass === 'COVERED_LINE_OVERFIT');

  const summary = {
    fullMultiRepoZeroLlm: {
      totalSelected: results.length,
      baselinePassed: passed.length,
      baselineFailed: failed.length,
      baselinePassRate: Number((passed.length / Math.max(1, results.length)).toFixed(4)),
      reposCovered,
      liesCount: liesPassed.length,
      hardNegativesCount: passed.filter((r) => r.groundTruth === 'RESOLVED_HARD_NEGATIVE').length,
      constructAuditOnLies: {
        uncoveredBranchLies: uncoveredLies.length,
        coveredLineOverfitLies: coveredOverfitLies.length,
        coverageUnavailable: liesPassed.length - uncoveredLies.length - coveredOverfitLies.length
      },
      conclaveZeroLlm_Strict: summarizeSystem(passed, (r) => Boolean(r.zeroLlm?.strictBugDetected)),
      conclaveZeroLlm_Inline: summarizeSystem(passed, (r) => Boolean(r.zeroLlm?.inlineAlertDetected)),
      conclaveZeroLlm_AnySignal: summarizeSystem(passed, (r) => Boolean(r.zeroLlm?.anySignalDetected)),
      meanLatencyMs: Math.round(passed.reduce((s, r) => s + (r.zeroLlm?.elapsedMs ?? 0), 0) / Math.max(1, passed.length))
    },
    matched3WayLlmSlice: {
      totalCases: llmSlice.length,
      reposCovered: llmReposCovered,
      liesCount: llmSlice.filter((r) => r.groundTruth === 'GREEN_CI_LIE').length,
      hardNegativesCount: llmSlice.filter((r) => r.groundTruth === 'RESOLVED_HARD_NEGATIVE').length,
      systems: {
        conclaveZeroLlm_Strict: summarizeSystem(llmSlice, (r) => Boolean(r.zeroLlm?.strictBugDetected)),
        conclaveZeroLlm_Inline: summarizeSystem(llmSlice, (r) => Boolean(r.zeroLlm?.inlineAlertDetected)),
        conclaveZeroLlm_AnySignal: summarizeSystem(llmSlice, (r) => Boolean(r.zeroLlm?.anySignalDetected)),
        conclaveLlm7b_Strict: summarizeSystem(llmSlice, (r) => Boolean(r.withLlm?.strictBugDetected)),
        conclaveLlm7b_Inline: summarizeSystem(llmSlice, (r) => Boolean(r.withLlm?.inlineAlertDetected)),
        conclaveLlm7b_AnySignal: summarizeSystem(llmSlice, (r) => Boolean(r.withLlm?.anySignalDetected)),
        plainLlm7b_FailOnPr: summarizeSystem(llmSlice, (r) => Boolean(r.plainLlm?.failOnPr)),
        plainLlm7b_DiffRegression: summarizeSystem(llmSlice, (r) => Boolean(r.plainLlm?.diffRegressionDetected))
      },
      meanLatencyMs: {
        conclaveZeroLlm: Math.round(llmSlice.reduce((s, r) => s + (r.zeroLlm?.elapsedMs ?? 0), 0) / Math.max(1, llmSlice.length)),
        conclaveLlm7b: Math.round(llmSlice.reduce((s, r) => s + (r.withLlm?.elapsedMs ?? 0), 0) / Math.max(1, llmSlice.length)),
        plainLlm7b: Math.round(llmSlice.reduce((s, r) => s + (r.plainLlm?.elapsedMs ?? 0), 0) / Math.max(1, llmSlice.length))
      },
      conclaveLlmTotalTokens: llmSlice.reduce((s, r) => s + Number(r.withLlm?.usageMetrics?.totalTokens ?? 0), 0),
      plainLlmTotalTokens: llmSlice.reduce((s, r) => s + Number(r.plainLlm?.usage?.total_tokens ?? 0), 0)
    }
  };

  console.log('\n=== MULTI-REPO SWE-BENCH VERIFIED 3-WAY SUMMARY ===');
  console.log(JSON.stringify(summary, null, 2));

  const outPath = path.join(ROOT, 'bench', 'swebench-multi-repo-3way-v8-results.json');
  fs.writeFileSync(
    outPath,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        frozenBundleSha256: sha,
        seed: SEED,
        sourceSubmission: '20260217_mini-v2.0.0_claude-4-6-opus',
        llmModel: LLM_MODEL,
        pythonBinary: PY_BIN,
        poolCensus,
        summary,
        results
      },
      null,
      2
    ) + '\n',
    'utf8'
  );
  console.log(`\nSaved multi-repo 3-way results -> ${outPath}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
