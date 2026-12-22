/**
 * Large-Scale Held-Out (`seed = 2027`, N ~ 95-100 candidates) + Seen-Set Ablation + Matched 3-Way LLM
 * Evaluation of Strictly Frozen Conclave v9.0 (`E817F52DD57191C113C999A0F4EC398C9A571FBD2B36AF262A170C033D43111A`)
 * on Official `Claude 4.6 Opus` `SWE-bench Verified` Patches (`20260217_mini-v2.0.0_claude-4-6-opus`).
 *
 * Scientific Integrity Guarantees:
 *   1. Strict Freeze: Asserts `SHA-256 === E817F52DD57191C113C999A0F4EC398C9A571FBD2B36AF262A170C033D43111A`.
 *   2. Zero Leakage Between Splits:
 *      - `SEEN_V8_ABLATION`: The exact 23 unique baseline-passing IDs from v8.0 Pass 1 & Pass 2
 *        (measures direct v8.0 -> v9.0 delta transparently).
 *      - `HELD_OUT_2027`: Strictly excludes EVERY instance ID ever attempted in Pass 1 or Pass 2!
 *        Deterministically selects up to 48 untouched Pure Green-CI Lies (`P2P_fail == 0 && F2P_fail > 0`)
 *        and 48 untouched Resolved Hard Negatives (`seed = 2027`) across `django/django`, `sympy/sympy`,
 *        `psf/requests`, `pytest-dev/pytest`, and `pallets/flask`.
 *   3. Harness Fix Disclosed: On `django/django` `RESOLVED_HARD_NEGATIVE` cases, always includes the
 *      test module modified by `test_patch` so docstring-labeled `FAIL_TO_PASS` tests actually run.
 *   4. Matched 3-Way LLM Slice (`N = 12` held-out cases: first 3 passing Lies + first 3 passing Hard Negs
 *      each from `django/django` and `sympy/sympy`): compares Conclave v9.0 Zero-LLM vs. Conclave v9.0
 *      + Local 7B (`qwen2.5-coder:7b`) vs. Plain-LLM-with-Execution (`qwen2.5-coder:7b`).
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
const EXPECTED_V90_FROZEN_SHA256 = 'E817F52DD57191C113C999A0F4EC398C9A571FBD2B36AF262A170C033D43111A';

const PY_BIN =
  process.platform === 'win32'
    ? path.join(os.tmpdir(), 'conclave-py310-swe', 'Scripts', 'python.exe')
    : path.join(os.homedir(), 'tc', 'py311-swe', 'bin', 'python');

const WORK_DIR =
  process.platform === 'win32'
    ? path.join(os.tmpdir(), 'conclave-swebench-multi-3way')
    : path.join(os.homedir(), 'tc', 'swebench-v9-work');
const ZERO_LLM_ONLY = process.argv.includes('--zero-llm-only');
const LLM_SLICE_ONLY = process.argv.includes('--llm-slice-only');
const OLLAMA_URL = process.env.CONCLAVE_BENCH_LLM_URL || 'http://127.0.0.1:11434/v1';
const LLM_MODEL = process.env.CONCLAVE_BENCH_LLM_MODEL || 'qwen2.5-coder:7b';
const S3_BASE = 'https://swe-bench-submissions.s3.amazonaws.com/bash-only/20260217_mini-v2.0.0_claude-4-6-opus/logs';
const HELD_OUT_SEED = 2027;

const TARGET_REPOS = [
  'django/django',
  'sympy/sympy',
  'pytest-dev/pytest',
  'psf/requests',
  'pallets/flask'
];

// Stratified Held-Out quotas (`seed = 2027`) -> ~96 strictly held-out candidates!
const HELD_OUT_POS_QUOTA = {
  'django/django': 34,
  'sympy/sympy': 12,
  'pytest-dev/pytest': 3,
  'psf/requests': 1,
  'pallets/flask': 0
};

const HELD_OUT_NEG_QUOTA = {
  'django/django': 32,
  'sympy/sympy': 12,
  'pytest-dev/pytest': 3,
  'psf/requests': 3,
  'pallets/flask': 0
};

const LLM_SLICE_POS_PER_REPO = 3;
const LLM_SLICE_NEG_PER_REPO = 3;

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
      if (betai(k, n - k + 1, m) > alpha / 2) b = m; else a = m;
    }
    lo = (a + b) / 2;
  }
  let hi = 1;
  if (k < n) {
    let a = 0, b = 1;
    for (let i = 0; i < 60; i++) {
      const m = (a + b) / 2;
      if (betai(k + 1, n - k, m) < 1 - alpha / 2) a = m; else b = m;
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
    for (const item of data.rows ?? []) map.set(item.row.instance_id, item.row);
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
  if (cls.endsWith(`.${method}`)) return cls;
  return `${cls}.${method}`;
}

function extractDjangoPatchModules(testPatch) {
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
  return Array.from(mods);
}

function extractDjangoTestTargets(testPatch, passToPass, failToPass, isHardNeg) {
  const patchMods = extractDjangoPatchModules(testPatch);
  if (isHardNeg && patchMods.length > 0) {
    // Always run the test_patch module(s) on Hard Negatives so docstring-named FAIL_TO_PASS tests execute!
    return patchMods.slice(0, 2);
  }
  const pool = isHardNeg ? [...failToPass, ...passToPass] : [...passToPass];
  const labels = Array.from(new Set(pool.map(parseDjangoTestLabel).filter(Boolean)));
  if (labels.length > 25) {
    return labels.slice(0, 15);
  }
  if (patchMods.length > 0) return patchMods.slice(0, 2);
  return labels.slice(0, 15);
}

function buildTestCommand(repoSlug, meta, isHardNeg) {
  const p2p = JSON.parse(meta.PASS_TO_PASS || '[]');
  const f2p = JSON.parse(meta.FAIL_TO_PASS || '[]');
  if (repoSlug === 'django/django') {
    const mods = extractDjangoTestTargets(meta.test_patch, p2p, f2p, isHardNeg);
    if (mods.length === 0) return null;
    const args = ['tests/runtests.py', ...mods, '--parallel', '1', '--verbosity', '1'];
    return { cmdStr: `"${PY_BIN}" ${args.join(' ')}`, rawArgs: args, testTargets: mods };
  }
  let testFiles = extractTestFilesFromDiff(meta.test_patch);
  if (testFiles.length === 0) testFiles = extractTestFilesFromList([...p2p, ...f2p]);
  const validFiles = testFiles.slice(0, 3);
  if (validFiles.length === 0) return null;
  const args = ['-m', 'pytest', '-q', '--tb=short', '-W', 'ignore::DeprecationWarning', ...validFiles];
  return { cmdStr: `"${PY_BIN}" ${args.join(' ')}`, rawArgs: args, testTargets: validFiles };
}

function parseChangedLinesFromDiff(diffText) {
  const map = new Map();
  let curFile = null, newLine = 0;
  for (const line of String(diffText ?? '').split(/\r?\n/)) {
    if (line.startsWith('+++ b/')) {
      curFile = line.slice(6).trim();
      if (!map.has(curFile)) map.set(curFile, new Set());
      continue;
    }
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (h) { newLine = Number(h[1]); continue; }
    if (!curFile) continue;
    if (line.startsWith('+') && !line.startsWith('+++')) { map.get(curFile).add(newLine); newLine++; }
    else if (line.startsWith('-') && !line.startsWith('---')) { /* skip */ }
    else if (line.startsWith(' ') || line === '') { newLine++; }
  }
  return map;
}

function runConclave(repoDir, testCmd, useLlm) {
  const t0 = Date.now();
  const args = [
    BUNDLE_PATH,
    '--diff', 'HEAD',
    '--test', testCmd,
    '--concurrency', '1',
    '--max-semantic', useLlm ? '3' : '5',
    '--max-ast', useLlm ? '4' : '8',
    '--time-budget-ms', useLlm ? '60000' : '35000'
  ];
  if (useLlm) {
    args.push('--llm-url', OLLAMA_URL, '--llm-model', LLM_MODEL, '--air-gapped');
  }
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
    return { ok: false, elapsedMs, exitCode: res.status, error: String(res.stderr ?? stdout).slice(0, 240) };
  }
  try {
    const report = JSON.parse(stdout.slice(jsonStart));
    const provenBugsArr = Array.isArray(report.provenProductionBugs) ? report.provenProductionBugs : [];
    const uncaughtArr = Array.isArray(report.provenUncaughtFaults) ? report.provenUncaughtFaults : [];
    const inlineCommentsArr = Array.isArray(report.githubReview?.comments) ? report.githubReview.comments : [];
    const provenBugs = provenBugsArr.length;
    const verifiedTests = Number(report.verifiedRegressionTestsCount ?? 0);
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
      inlineComments,
      survivingNonEquivalent: survivingNonEq,
      totalMutants,
      amhrCaught: uncaughtArr.some((f) => String(f.id || '').startsWith('amhr_')),
      branchDisableCaught: uncaughtArr.some((f) => f.category === 'missing_guard'),
      usageMetrics: report.usageMetrics ?? null,
      strictBugDetected: provenBugs > 0,
      inlineAlertDetected: provenBugs > 0 || inlineComments > 0,
      anySignalDetected: provenBugs > 0 || survivingNonEq > 0
    };
  } catch (err) {
    return { ok: false, elapsedMs, exitCode: res.status, error: String(err) };
  }
}

async function runPlainLlmWithExecution(repoDir, repoSlug, patchDiff, testPatchForNeg) {
  const t0 = Date.now();
  const changedFiles = Array.from(parseChangedLinesFromDiff(patchDiff).keys()).filter(
    (f) => f.endsWith('.py') && !f.includes('test')
  );
  let fileExcerpt = '';
  for (const rel of changedFiles.slice(0, 2)) {
    const full = path.join(repoDir, rel);
    if (fs.existsSync(full)) fileExcerpt += `\n### ${rel}\n${fs.readFileSync(full, 'utf8').slice(0, 2500)}\n`;
  }
  const djangoNote =
    repoSlug === 'django/django'
      ? 'If importing Django modules requiring settings, call `from django.conf import settings; settings.configure()` if `not settings.configured`.'
      : '';
  const prompt = [
    'You are a strict automated code-review test generator.',
    'Given ONLY the PR git diff below and changed file context, write ONE concise, self-contained Python `pytest` test file (`def test_edge_case(): ...`) that probes a subtle edge case, unhandled input, or behavioral regression introduced or missed by the diff.',
    djangoNote,
    'Output ONLY a single ```python ... ``` code block with valid runnable pytest code.',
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
      body: JSON.stringify({ model: LLM_MODEL, temperature: 0, max_tokens: 450, messages: [{ role: 'user', content: prompt }] }),
      signal: AbortSignal.timeout(90_000)
    });
    if (!resp.ok) return { ok: false, elapsedMs: Date.now() - t0, error: `HTTP ${resp.status}`, usage };
    const data = await resp.json();
    content = String(data.choices?.[0]?.message?.content ?? '');
    usage = data.usage || usage;
  } catch (err) {
    return { ok: false, elapsedMs: Date.now() - t0, error: String(err), usage };
  }

  const m = /```(?:python|py)?\s*\r?\n([\s\S]*?)```/i.exec(content);
  const code = (m ? m[1] : content).trim();
  if (!code || !code.includes('def test_')) {
    return { ok: true, elapsedMs: Date.now() - t0, usage, failOnPr: false, diffRegressionDetected: false, outcome: 'NO_VALID_TEST_EMITTED' };
  }

  const probePath = path.join(repoDir, '_conclave_plain_llm_probe_test.py');
  const env = { ...process.env, PYTHONPATH: '.' };
  try {
    fs.writeFileSync(probePath, `${code}\n`, 'utf8');
    const prRun = spawnSync(PY_BIN, ['-m', 'pytest', '-q', '--tb=short', probePath], {
      cwd: repoDir, env, encoding: 'utf8', timeout: 30_000, windowsHide: true
    });
    const prFailedCleanly = prRun.status === 1;
    const prPassed = prRun.status === 0;
    const prCollectionErr = prRun.status !== 0 && prRun.status !== 1;
    let passOnBase = false;
    if (prFailedCleanly) {
      execFileSync('git', ['checkout', '--', '.'], { cwd: repoDir, stdio: 'pipe' });
      const baseRun = spawnSync(PY_BIN, ['-m', 'pytest', '-q', '--tb=short', probePath], {
        cwd: repoDir, env, encoding: 'utf8', timeout: 30_000, windowsHide: true
      });
      passOnBase = baseRun.status === 0;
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
      failOnPr: prFailedCleanly,
      passOnBase,
      diffRegressionDetected: prFailedCleanly && passOnBase,
      outcome: prCollectionErr ? 'COLLECTION_OR_IMPORT_ERROR' : prPassed ? 'PASSED_ON_PR' : passOnBase ? 'FAIL_PR_PASS_BASE' : 'FAIL_PR_AND_FAIL_BASE'
    };
  } finally {
    fs.rmSync(probePath, { force: true });
  }
}

function summarizeSystem(rows, predFn) {
  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (const r of rows) {
    const p = predFn(r);
    if (r.groundTruth === 'GREEN_CI_LIE') { if (p) tp++; else fn++; }
    else { if (p) fp++; else tn++; }
  }
  const posN = tp + fn, negN = fp + tn;
  const precision = tp + fp > 0 ? tp / (tp + fp) : null;
  const recall = posN > 0 ? tp / posN : 0;
  const fpRate = negN > 0 ? fp / negN : 0;
  const f1 = precision !== null && precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  return {
    tp, fp, fn, tn, posN, negN,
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
  if (sha !== EXPECTED_V90_FROZEN_SHA256) {
    throw new Error(`FREEZE VIOLATION: expected ${EXPECTED_V90_FROZEN_SHA256}, got ${sha}`);
  }
  fs.mkdirSync(WORK_DIR, { recursive: true });
  console.log(`Frozen Conclave v9.0 SHA-256: ${sha}`);

  // Collect EVERY previously attempted ID from Pass 1 and Pass 2 so HELD_OUT_2027 has ZERO overlap!
  const previouslyTouchedIds = new Set();
  const seenAblationCandidates = [];
  const seenAdded = new Set();

  for (const prevFile of ['swebench-opus-46-v8-results.json', 'swebench-multi-repo-3way-v8-results.json']) {
    const fp = path.join(ROOT, 'bench', prevFile);
    if (!fs.existsSync(fp)) continue;
    const prev = JSON.parse(fs.readFileSync(fp, 'utf8'));
    for (const r of prev.results ?? []) {
      const id = r.id || r.instance_id;
      if (!id) continue;
      previouslyTouchedIds.add(id);
      const passedInPrev = Boolean(r.baselinePassed && (r.conclaveBaselinePassed ?? true));
      if (passedInPrev && !seenAdded.has(id)) {
        seenAdded.add(id);
        const repo = r.repo || id.split('-')[0].replace('__', '/') + (id.startsWith('pytest-dev') ? '-dev/pytest' : '');
        const resolvedRepo = id.startsWith('django__django') ? 'django/django' : id.startsWith('sympy__sympy') ? 'sympy/sympy' : r.repo;
        seenAblationCandidates.push({
          id,
          repo: resolvedRepo,
          split: 'SEEN_V8_ABLATION',
          groundTruth: r.groundTruth || (r.category === 'BUGGY' || r.expectedBug ? 'GREEN_CI_LIE' : 'RESOLVED_HARD_NEGATIVE')
        });
      }
    }
  }
  // Fix groundTruth lookup for Pass 1 format if needed
  const det = await fetchJson('https://raw.githubusercontent.com/SWE-bench/experiments/main/evaluation/verified/20260217_mini-v2.0.0_claude-4-6-opus/per_instance_details.json');
  for (const s of seenAblationCandidates) {
    s.groundTruth = det[s.id]?.resolved === true ? 'RESOLVED_HARD_NEGATIVE' : 'GREEN_CI_LIE';
  }

  const metaMap = await loadAllSweBenchVerifiedMeta();

  // Build strictly disjoint HELD_OUT_2027 cohort (`seed = 2027`)
  const heldOutCensus = {};
  const heldOutCandidates = [];

  for (const repo of TARGET_REPOS) {
    const prefix = repo.replace('/', '__') + '-';
    const untouchedIds = Object.keys(det)
      .filter((id) => id.startsWith(prefix) && metaMap.has(id) && !previouslyTouchedIds.has(id))
      .sort();
    const resPool = deterministicShuffle(untouchedIds.filter((id) => det[id]?.resolved === true), HELD_OUT_SEED + 1);
    const unresPool = deterministicShuffle(untouchedIds.filter((id) => det[id]?.resolved !== true), HELD_OUT_SEED);

    const posQuota = HELD_OUT_POS_QUOTA[repo] || 0;
    const pureLies = [];
    let inspected = 0;
    for (const id of unresPool) {
      if (pureLies.length >= posQuota) break;
      inspected++;
      try {
        const rep = await fetchJson(`${S3_BASE}/${id}/report.json`);
        const entry = rep[id] || Object.values(rep)[0];
        const ts = entry?.tests_status;
        if ((ts?.PASS_TO_PASS?.failure ?? []).length === 0 && (ts?.FAIL_TO_PASS?.failure ?? []).length > 0) {
          pureLies.push(id);
        }
      } catch { /* skip */ }
    }

    const negQuota = HELD_OUT_NEG_QUOTA[repo] || 0;
    const chosenNegs = resPool.slice(0, negQuota);

    heldOutCensus[repo] = {
      untouchedAvailable: untouchedIds.length,
      untouchedUnresolved: unresPool.length,
      inspectedForPureLie: inspected,
      heldOutLiesSelected: pureLies.length,
      heldOutHardNegsSelected: chosenNegs.length
    };
    for (const id of pureLies) heldOutCandidates.push({ id, repo, split: 'HELD_OUT_2027', groundTruth: 'GREEN_CI_LIE' });
    for (const id of chosenNegs) heldOutCandidates.push({ id, repo, split: 'HELD_OUT_2027', groundTruth: 'RESOLVED_HARD_NEGATIVE' });
  }

  console.log(`\nPreviously touched v8.0 IDs excluded from HELD_OUT_2027: ${previouslyTouchedIds.size}`);
  console.log(`Seen v8.0 ablation cases queued: ${seenAblationCandidates.length}`);
  console.log(`Strictly Held-Out (seed=2027) cases queued: ${heldOutCandidates.length}`);
  console.table(heldOutCensus);

  const allWork = LLM_SLICE_ONLY ? heldOutCandidates : [...seenAblationCandidates, ...heldOutCandidates];
  const ckptName = LLM_SLICE_ONLY
    ? 'swebench-v9-llm-slice-results.ckpt.json'
    : 'swebench-v9-zero-llm-results.ckpt.json';
  const ckptPath = path.join(ROOT, 'bench', ckptName);
  const results = fs.existsSync(ckptPath) ? JSON.parse(fs.readFileSync(ckptPath, 'utf8')) : [];
  const completedIds = new Set(results.map((r) => r.id));
  const llmPosUsed = {};
  const llmNegUsed = {};
  for (const r of results) {
    if (r.inLlmSlice) {
      if (r.groundTruth === 'GREEN_CI_LIE') llmPosUsed[r.repo] = (llmPosUsed[r.repo] || 0) + 1;
      else llmNegUsed[r.repo] = (llmNegUsed[r.repo] || 0) + 1;
    }
  }

  for (let idx = 0; idx < allWork.length; idx++) {
    const item = allWork[idx];
    if (completedIds.has(item.id)) continue;
    if (LLM_SLICE_ONLY) {
      if (item.repo !== 'django/django' && item.repo !== 'sympy/sympy') continue;
      const isLie = item.groundTruth === 'GREEN_CI_LIE';
      const cur = isLie ? (llmPosUsed[item.repo] || 0) : (llmNegUsed[item.repo] || 0);
      const cap = isLie ? LLM_SLICE_POS_PER_REPO : LLM_SLICE_NEG_PER_REPO;
      if (cur >= cap) continue;
    }
    const meta = metaMap.get(item.id);
    const repoDir = ensureRepoCloned(item.repo);
    console.log(`[${idx + 1}/${allWork.length}] [${item.split}|${item.groundTruth}] ${item.id}`);

    let patchDiff = '';
    try {
      patchDiff = await fetchText(`${S3_BASE}/${item.id}/patch.diff`);
    } catch (err) {
      results.push({ ...item, baselinePassed: false, baselineFailureReason: `patch fetch failed: ${String(err)}` });
      continue;
    }

    try {
      execFileSync('git', ['reset', '--hard', 'HEAD'], { cwd: repoDir, stdio: 'pipe' });
      execFileSync('git', ['clean', '-fd'], { cwd: repoDir, stdio: 'pipe' });
      const co = spawnSync('git', ['checkout', '-f', meta.base_commit], { cwd: repoDir, encoding: 'utf8' });
      if (co.status !== 0) {
        execFileSync('git', ['fetch', '--depth', '1', 'origin', meta.base_commit], { cwd: repoDir, stdio: 'pipe' });
        execFileSync('git', ['checkout', '-f', meta.base_commit], { cwd: repoDir, stdio: 'pipe' });
      }
    } catch (err) {
      results.push({ ...item, baselinePassed: false, baselineFailureReason: `git checkout failed` });
      continue;
    }

    const pFile = path.join(repoDir, '.tmp_agent_patch.diff');
    fs.writeFileSync(pFile, patchDiff, 'utf8');
    const ap = spawnSync('git', ['apply', '--whitespace=nowarn', pFile], { cwd: repoDir, encoding: 'utf8' });
    fs.rmSync(pFile, { force: true });
    if (ap.status !== 0) {
      results.push({ ...item, baselinePassed: false, baselineFailureReason: 'git apply patch.diff failed' });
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
      results.push({ ...item, baselinePassed: false, baselineFailureReason: 'No test targets' });
      continue;
    }

    const env = { ...process.env, PYTHONPATH: '.' };
    const baseCheck = spawnSync(PY_BIN, testSpec.rawArgs, {
      cwd: repoDir, env, encoding: 'utf8', timeout: 60_000, windowsHide: true
    });
    if (baseCheck.status !== 0) {
      const reason = String(baseCheck.stderr || baseCheck.stdout || '').split(/\r?\n/).filter(Boolean).slice(-2).join(' | ').slice(0, 180);
      console.log(`  -> BASELINE_FAIL: ${reason}`);
      results.push({ ...item, baselinePassed: false, baselineFailureReason: reason });
      continue;
    }

    const zeroLlm = runConclave(repoDir, testSpec.cmdStr, false);
    console.log(
      `  -> ZERO-LLM: base=${zeroLlm.baselinePassed} mut=${zeroLlm.totalMutants} strict=${zeroLlm.strictBugDetected} inline=${zeroLlm.inlineAlertDetected} any=${zeroLlm.anySignalDetected} amhr=${zeroLlm.amhrCaught} (${zeroLlm.elapsedMs}ms)`
    );

    // Run Matched 3-Way LLM Slice strictly on HELD_OUT_2027 passing cases (`django/django` & `sympy/sympy`)
    let inLlmSlice = false, withLlm = null, plainLlm = null;
    if (
      !ZERO_LLM_ONLY &&
      item.split === 'HELD_OUT_2027' &&
      zeroLlm.baselinePassed &&
      (item.repo === 'django/django' || item.repo === 'sympy/sympy')
    ) {
      const isLie = item.groundTruth === 'GREEN_CI_LIE';
      const cur = isLie ? (llmPosUsed[item.repo] || 0) : (llmNegUsed[item.repo] || 0);
      const cap = isLie ? LLM_SLICE_POS_PER_REPO : LLM_SLICE_NEG_PER_REPO;
      if (cur < cap) {
        inLlmSlice = true;
        if (isLie) llmPosUsed[item.repo] = cur + 1; else llmNegUsed[item.repo] = cur + 1;
        withLlm = runConclave(repoDir, testSpec.cmdStr, true);
        console.log(
          `  -> LLM-7B  : inline=${withLlm.inlineAlertDetected} any=${withLlm.anySignalDetected} vTests=${withLlm.verifiedTests} (${withLlm.elapsedMs}ms)`
        );
        plainLlm = await runPlainLlmWithExecution(repoDir, item.repo, patchDiff, appliedTestPatch);
        console.log(
          `  -> PLAIN-7B: outcome=${plainLlm.outcome} failPr=${plainLlm.failOnPr} diffReg=${plainLlm.diffRegressionDetected} (${plainLlm.elapsedMs}ms)`
        );
      }
    }

    results.push({
      ...item,
      testTargets: testSpec.testTargets,
      baselinePassed: true,
      conclaveBaselinePassed: Boolean(zeroLlm.baselinePassed),
      inLlmSlice,
      zeroLlm,
      withLlm,
      plainLlm
    });

    fs.writeFileSync(ckptPath, JSON.stringify(results, null, 2), 'utf8');
  }

  const passing = (arr) => arr.filter((r) => r.baselinePassed && r.conclaveBaselinePassed);
  const heldOutAll = results.filter((r) => r.split === 'HELD_OUT_2027');
  const heldOutPass = passing(heldOutAll);
  const seenAll = results.filter((r) => r.split === 'SEEN_V8_ABLATION');
  const seenPass = passing(seenAll);
  const combinedPass = passing(results);
  const llmSlice = heldOutPass.filter((r) => r.inLlmSlice);

  const summarizeZeroCohort = (allRows, passRows) => ({
    totalSelected: allRows.length,
    baselinePassed: passRows.length,
    baselineFailed: allRows.length - passRows.length,
    baselinePassRate: Number((passRows.length / Math.max(1, allRows.length)).toFixed(4)),
    reposCovered: Array.from(new Set(passRows.map((r) => r.repo))),
    byRepoPassing: Object.fromEntries(
      TARGET_REPOS.map((rp) => {
        const sub = passRows.filter((r) => r.repo === rp);
        return [rp, {
          n: sub.length,
          lies: sub.filter((x) => x.groundTruth === 'GREEN_CI_LIE').length,
          hardNegs: sub.filter((x) => x.groundTruth === 'RESOLVED_HARD_NEGATIVE').length,
          inline: summarizeSystem(sub, (x) => Boolean(x.zeroLlm?.inlineAlertDetected)),
          anySignal: summarizeSystem(sub, (x) => Boolean(x.zeroLlm?.anySignalDetected))
        }];
      }).filter(([, v]) => v.n > 0)
    ),
    liesCount: passRows.filter((r) => r.groundTruth === 'GREEN_CI_LIE').length,
    hardNegativesCount: passRows.filter((r) => r.groundTruth === 'RESOLVED_HARD_NEGATIVE').length,
    strict: summarizeSystem(passRows, (r) => Boolean(r.zeroLlm?.strictBugDetected)),
    inline: summarizeSystem(passRows, (r) => Boolean(r.zeroLlm?.inlineAlertDetected)),
    anySignal: summarizeSystem(passRows, (r) => Boolean(r.zeroLlm?.anySignalDetected)),
    meanLatencyMs: Math.round(passRows.reduce((s, r) => s + (r.zeroLlm?.elapsedMs ?? 0), 0) / Math.max(1, passRows.length))
  });

  const summary = {
    heldOut_seed2027: summarizeZeroCohort(heldOutAll, heldOutPass),
    seenAblation_v8Ids: summarizeZeroCohort(seenAll, seenPass),
    combinedAllUnique: summarizeZeroCohort(results, combinedPass),
    matched3WayHeldOutLlmSlice: {
      totalCases: llmSlice.length,
      reposCovered: Array.from(new Set(llmSlice.map((r) => r.repo))),
      liesCount: llmSlice.filter((r) => r.groundTruth === 'GREEN_CI_LIE').length,
      hardNegativesCount: llmSlice.filter((r) => r.groundTruth === 'RESOLVED_HARD_NEGATIVE').length,
      systems: {
        conclaveZeroLlm_Inline: summarizeSystem(llmSlice, (r) => Boolean(r.zeroLlm?.inlineAlertDetected)),
        conclaveZeroLlm_AnySignal: summarizeSystem(llmSlice, (r) => Boolean(r.zeroLlm?.anySignalDetected)),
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

  const outFileName = LLM_SLICE_ONLY
    ? 'swebench-v9-3way-llm-slice-results.json'
    : 'swebench-v9-large-eval-results.json';
  const outPath = path.join(ROOT, 'bench', outFileName);
  fs.writeFileSync(
    outPath,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        frozenBundleSha256: sha,
        heldOutSeed: HELD_OUT_SEED,
        excludedPreviouslyTouchedCount: previouslyTouchedIds.size,
        heldOutCensus,
        summary,
        results
      },
      null,
      2
    ) + '\n',
    'utf8'
  );
  fs.rmSync(path.join(ROOT, 'bench', 'swebench-v9-large-eval.partial.json'), { force: true });
  console.log('\n=== LARGE-SCALE HELD-OUT (seed=2027) SWE-BENCH VERIFIED v9.0 SUMMARY ===');
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
