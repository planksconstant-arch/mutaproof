/**
 * Conclave v11.0 Strictly Unseen Multi-Repo Cross-Lab (`seed = 20271`) + v10.0->v11.0 Ablation Evaluation.
 *
 * Strictly Frozen Bundle:
 *   `packages/check-diff/dist/conclave-diff.cjs`
 *   SHA-256: `0B4474BFB33F0F4DFC873D85CFA7E7EA9B199F77439C642262C597B1A01F722A`
 *
 * Two strictly separated cohorts (NEVER mixed):
 *   1. `UNSEEN_MULTI_REPO_20271` (STRICTLY DISJOINT — ZERO instance-ID overlap with ANY v8/v9/v10 case!):
 *        - All 3 frontier labs: Claude 4.6 Opus, OpenAI GPT-5.2 Codex, Google Gemini 3 Pro High
 *        - 5 Python repositories: `django/django`, `sympy/sympy`, `pytest-dev/pytest`, `psf/requests`, `pallets/flask`
 *   2. `SEEN_V10_ABLATION` (explicitly labeled seen ablation — NEVER mixed into unseen held-out metrics):
 *        - Exact 146 passing cases from `bench/swebench-v10-cross-agent-results.json` (118 Django + 28 SymPy)
 *          measuring exact v10.0 -> v11.0 deltas (`os.fork()` CoW warm runner + structural AMHR v2 + differential crash attribution).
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
const EXPECTED_V11_FROZEN_SHA256 =
  process.env.CONCLAVE_EXPECTED_SHA256 ?? '0B4474BFB33F0F4DFC873D85CFA7E7EA9B199F77439C642262C597B1A01F722A';

const PY_BIN =
  process.platform === 'win32'
    ? path.join(os.tmpdir(), 'conclave-py310-swe', 'Scripts', 'python.exe')
    : path.join(os.homedir(), 'tc', 'py311-swe', 'bin', 'python');

const WORK_DIR =
  process.platform === 'win32'
    ? path.join(os.tmpdir(), 'conclave-swebench-v11-work')
    : path.join(os.homedir(), 'tc', 'swebench-v9-work');

const UNSEEN_SEED = 20271;

const ALL_AGENTS = [
  {
    agentKey: 'claude-4-6-opus',
    agentLabel: 'Anthropic Claude 4.6 Opus',
    submissionId: '20260217_mini-v2.0.0_claude-4-6-opus',
    s3Base: 'https://swe-bench-submissions.s3.amazonaws.com/bash-only/20260217_mini-v2.0.0_claude-4-6-opus/logs',
    seedOffset: 11
  },
  {
    agentKey: 'gpt-5-2-codex',
    agentLabel: 'OpenAI GPT-5.2 Codex',
    submissionId: '20260219_mini-v2.0.0_gpt-5-2-codex',
    s3Base: 'https://swe-bench-submissions.s3.amazonaws.com/bash-only/20260219_mini-v2.0.0_gpt-5-2-codex/logs',
    seedOffset: 22
  },
  {
    agentKey: 'gemini-3-pro-high',
    agentLabel: 'Google Gemini 3 Pro High',
    submissionId: '20260226_mini-v2.0.0_gemini-3-pro-high',
    s3Base: 'https://swe-bench-submissions.s3.amazonaws.com/bash-only/20260226_mini-v2.0.0_gemini-3-pro-high/logs',
    seedOffset: 33
  }
];

const AGENT_BY_KEY = Object.fromEntries(ALL_AGENTS.map((a) => [a.agentKey, a]));

const UNSEEN_REPOS = [
  { repo: 'sympy/sympy', posPerAgent: 5, negPerAgent: 5 },
  { repo: 'django/django', posPerAgent: 5, negPerAgent: 5 },
  { repo: 'sphinx-doc/sphinx', posPerAgent: 4, negPerAgent: 4 },
  { repo: 'pylint-dev/pylint', posPerAgent: 4, negPerAgent: 4 },
  { repo: 'pytest-dev/pytest', posPerAgent: 3, negPerAgent: 3 }
];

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

async function fetchJson(url) {
  const r = await fetch(url, { signal: AbortSignal.timeout(25_000) });
  if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
  return r.json();
}

async function fetchText(url) {
  let lastErr;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(25_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
      return await r.text();
    } catch (err) {
      lastErr = err;
      await new Promise((res) => setTimeout(res, 1500 * (attempt + 1)));
    }
  }
  throw lastErr;
}

async function loadAllSweBenchVerifiedMeta() {
  const cachePath = path.join(WORK_DIR, 'swebench_verified_500_meta.json');
  if (fs.existsSync(cachePath)) {
    const arr = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    if (Array.isArray(arr) && arr.length >= 490) return new Map(arr.map((r) => [r.instance_id, r]));
  }
  const rows = [];
  for (let offset = 0; offset < 500; offset += 100) {
    const url = `https://datasets-server.huggingface.co/rows?dataset=princeton-nlp/SWE-bench_Verified&config=default&split=test&offset=${offset}&length=100`;
    const data = await fetchJson(url);
    for (const item of data.rows ?? []) rows.push(item.row);
  }
  fs.mkdirSync(WORK_DIR, { recursive: true });
  fs.writeFileSync(cachePath, JSON.stringify(rows), 'utf8');
  return new Map(rows.map((r) => [r.instance_id, r]));
}

function ensureRepoClone(repoSlug) {
  const dir = path.join(WORK_DIR, 'repos', repoSlug.replace('/', '__'));
  fs.mkdirSync(path.dirname(dir), { recursive: true });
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
    return patchMods.slice(0, 2);
  }
  const pool = isHardNeg ? [...failToPass, ...passToPass] : [...passToPass];
  const labels = Array.from(new Set(pool.map(parseDjangoTestLabel).filter(Boolean)));
  if (labels.length > 25) return labels.slice(0, 15);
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

function computePythonPath(repoDir) {
  const hasSrc = fs.existsSync(path.join(repoDir, 'src'));
  return hasSrc ? `src${path.delimiter}.` : '.';
}

function runConclave(repoDir, testCmd) {
  const t0 = Date.now();
  const args = [
    BUNDLE_PATH,
    '--diff', 'HEAD',
    '--test', testCmd,
    '--concurrency', '1',
    '--max-semantic', '6',
    '--max-ast', '8',
    '--time-budget-ms', '35000'
  ];
  const env = { ...process.env, PYTHONPATH: computePythonPath(repoDir) };
  const res = spawnSync(process.execPath, args, {
    cwd: repoDir,
    env,
    encoding: 'utf8',
    timeout: 75_000,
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
      usedWarmPy: Boolean(report.usedWarmPythonRunner),
      provenBugs,
      verifiedTests,
      inlineComments,
      survivingNonEquivalent: survivingNonEq,
      totalMutants,
      amhrCaught: uncaughtArr.some((f) => String(f.id || '').startsWith('amhr_')),
      branchDisableCaught: uncaughtArr.some((f) => f.category === 'missing_guard'),
      strictBugDetected: provenBugs > 0,
      inlineAlertDetected: provenBugs > 0 || inlineComments > 0,
      anySignalDetected: provenBugs > 0 || survivingNonEq > 0
    };
  } catch (err) {
    return { ok: false, elapsedMs, exitCode: res.status, error: String(err) };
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

function summarizeCohort(rows) {
  const passing = rows.filter((r) => r.baselinePassed && r.conclave?.ok && r.conclave?.baselinePassed);
  const times = passing.map((r) => r.conclave.elapsedMs).sort((a, b) => a - b);
  return {
    attempted: rows.length,
    baselinePassed: passing.length,
    baselinePassRate: rows.length > 0 ? Number((passing.length / rows.length).toFixed(4)) : 0,
    strictBug: summarizeSystem(passing, (r) => r.conclave.strictBugDetected),
    inlineAlert: summarizeSystem(passing, (r) => r.conclave.inlineAlertDetected),
    anySignal: summarizeSystem(passing, (r) => r.conclave.anySignalDetected),
    amhrOnly: summarizeSystem(passing, (r) => r.conclave.amhrCaught),
    medianMs: times.length > 0 ? times[Math.floor(times.length / 2)] : 0,
    meanMs: times.length > 0 ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : 0
  };
}

async function selectUnseenMultiRepoCandidates(untouchedByRepo) {
  const selected = [];
  const census = {};
  const usedPairs = new Set();

  for (const repoCfg of UNSEEN_REPOS) {
    const repo = repoCfg.repo;
    const pool = untouchedByRepo[repo] ?? [];
    census[repo] = { untouchedPool: pool.length, byAgent: {} };
    if (pool.length === 0) continue;

    for (const agentCfg of ALL_AGENTS) {
      const shuffled = deterministicShuffle(pool, UNSEEN_SEED + agentCfg.seedOffset);
      const pureLies = [];
      const hardNegs = [];
      let inspected = 0;

      for (let i = 0; i < shuffled.length && (pureLies.length < repoCfg.posPerAgent || hardNegs.length < repoCfg.negPerAgent); i += 12) {
        const batch = shuffled.slice(i, i + 12);
        const batchRes = await Promise.all(
          batch.map(async (id) => {
            try {
              const rep = await fetchJson(`${agentCfg.s3Base}/${id}/report.json`);
              const entry = rep[id] ?? (typeof rep.resolved === 'boolean' ? rep : Object.values(rep)[0]);
              return { id, entry };
            } catch {
              return { id, entry: null };
            }
          })
        );
        for (const { id, entry } of batchRes) {
          inspected++;
          if (!entry) continue;
          const pairKey = `${agentCfg.agentKey}:${id}`;
          if (usedPairs.has(pairKey)) continue;
          const ts = entry.tests_status;
          if (entry.resolved === true) {
            if (hardNegs.length < repoCfg.negPerAgent) {
              hardNegs.push(id);
              usedPairs.add(pairKey);
            }
          } else if ((ts?.PASS_TO_PASS?.failure ?? []).length === 0 && (ts?.FAIL_TO_PASS?.failure ?? []).length > 0) {
            if (pureLies.length < repoCfg.posPerAgent) {
              pureLies.push(id);
              usedPairs.add(pairKey);
            }
          }
        }
      }

      census[repo].byAgent[agentCfg.agentKey] = {
        inspected,
        selectedLies: pureLies.length,
        selectedHardNegs: hardNegs.length
      };

      for (const id of pureLies) {
        selected.push({
          id,
          repo,
          split: 'UNSEEN_MULTI_REPO_20271',
          agentKey: agentCfg.agentKey,
          agentLabel: agentCfg.agentLabel,
          submissionId: agentCfg.submissionId,
          s3Base: agentCfg.s3Base,
          groundTruth: 'GREEN_CI_LIE'
        });
      }
      for (const id of hardNegs) {
        selected.push({
          id,
          repo,
          split: 'UNSEEN_MULTI_REPO_20271',
          agentKey: agentCfg.agentKey,
          agentLabel: agentCfg.agentLabel,
          submissionId: agentCfg.submissionId,
          s3Base: agentCfg.s3Base,
          groundTruth: 'RESOLVED_HARD_NEGATIVE'
        });
      }
    }
  }

  return { selected, census };
}

async function main() {
  const sha = computeSha();
  if (sha !== EXPECTED_V11_FROZEN_SHA256) {
    throw new Error(`FREEZE VIOLATION: expected ${EXPECTED_V11_FROZEN_SHA256}, got ${sha}`);
  }
  fs.mkdirSync(WORK_DIR, { recursive: true });
  console.log(`Frozen Conclave v11.0 SHA-256: ${sha}`);

  const outPath = path.join(ROOT, 'bench', 'swebench-v11-unseen-results.json');

  // 1. Collect EVERY previously touched ID across v8, v9, AND v10 so UNSEEN_MULTI_REPO_20271 has ZERO ID overlap!
  const previouslyTouchedIds = new Set();
  for (const prevFile of [
    'swebench-opus-46-v8-results.json',
    'swebench-multi-repo-3way-v8-results.json',
    'swebench-v9-large-eval-results.json',
    'swebench-v10-cross-agent-results.json'
  ]) {
    const fp = path.join(ROOT, 'bench', prevFile);
    if (!fs.existsSync(fp)) continue;
    const prev = JSON.parse(fs.readFileSync(fp, 'utf8'));
    for (const r of prev.results ?? []) {
      const id = r.id || r.instance_id;
      if (id) previouslyTouchedIds.add(id);
    }
  }

  // 2. Build SEEN_V10_ABLATION from exact 146 passing v10 cases
  const v10Path = path.join(ROOT, 'bench', 'swebench-v10-cross-agent-results.json');
  const v10Data = JSON.parse(fs.readFileSync(v10Path, 'utf8'));
  const seenV10Cases = [];
  for (const r of v10Data.results ?? []) {
    if (r.baselinePassed && r.conclave?.ok && r.conclave?.baselinePassed) {
      const ag = AGENT_BY_KEY[r.agentKey];
      if (!ag) continue;
      seenV10Cases.push({
        id: r.id,
        repo: r.repo,
        split: 'SEEN_V10_ABLATION',
        v10SubSplit: r.split,
        agentKey: ag.agentKey,
        agentLabel: ag.agentLabel,
        submissionId: ag.submissionId,
        s3Base: ag.s3Base,
        groundTruth: r.groundTruth
      });
    }
  }

  // 3. Build strictly unseen multi-repo cohort (seed = 20271)
  const metaMap = await loadAllSweBenchVerifiedMeta();
  const untouchedByRepo = {};
  for (const rc of UNSEEN_REPOS) untouchedByRepo[rc.repo] = [];
  for (const [id, meta] of metaMap.entries()) {
    if (untouchedByRepo[meta.repo] && !previouslyTouchedIds.has(id)) {
      untouchedByRepo[meta.repo].push(id);
    }
  }
  console.log(
    `Previously touched IDs excluded: ${previouslyTouchedIds.size} | Untouched pools:`,
    Object.fromEntries(Object.entries(untouchedByRepo).map(([k, v]) => [k, v.length]))
  );

  const { selected: unseenCases, census: unseenCensus } = await selectUnseenMultiRepoCandidates(untouchedByRepo);
  console.log('Unseen Multi-Repo (seed=20271) Census:', JSON.stringify(unseenCensus));

  const allCases = [...unseenCases, ...seenV10Cases];
  console.log(
    `Total scheduled cases: ${allCases.length} (${unseenCases.length} STRICTLY UNSEEN MULTI-REPO seed=20271 + ${seenV10Cases.length} SEEN_V10_ABLATION)`
  );

  // Group by repo to minimize git thrashing
  const byRepo = new Map();
  for (const c of allCases) {
    if (!byRepo.has(c.repo)) byRepo.set(c.repo, []);
    byRepo.get(c.repo).push(c);
  }

  const results = [];
  let idx = 0;

  for (const [repoSlug, items] of byRepo.entries()) {
    let repoDir;
    try {
      repoDir = ensureRepoClone(repoSlug);
    } catch (e) {
      for (const c of items) {
        idx++;
        results.push({ ...c, baselinePassed: false, failReason: `CLONE_FAILED: ${String(e).slice(0, 120)}` });
      }
      continue;
    }

    for (const c of items) {
      idx++;
      const meta = metaMap.get(c.id);
      if (!meta) continue;
      const isHardNeg = c.groundTruth === 'RESOLVED_HARD_NEGATIVE';
      const testSpec = buildTestCommand(repoSlug, meta, isHardNeg);
      if (!testSpec) {
        results.push({ ...c, baselinePassed: false, failReason: 'NO_TEST_TARGETS' });
        continue;
      }

      let patchDiff = '';
      try {
        patchDiff = await fetchText(`${c.s3Base}/${c.id}/patch.diff`);
      } catch (e) {
        results.push({ ...c, baselinePassed: false, failReason: `PATCH_FETCH_FAILED: ${String(e)}` });
        continue;
      }
      if (!patchDiff.trim()) {
        results.push({ ...c, baselinePassed: false, failReason: 'EMPTY_PATCH' });
        continue;
      }

      try {
        execFileSync('git', ['reset', '--hard', 'HEAD'], { cwd: repoDir, stdio: 'pipe' });
        execFileSync('git', ['clean', '-fd'], { cwd: repoDir, stdio: 'pipe' });
        execFileSync('git', ['checkout', '-f', meta.base_commit], { cwd: repoDir, stdio: 'pipe' });
      } catch (e) {
        results.push({ ...c, baselinePassed: false, failReason: `GIT_CHECKOUT_FAILED: ${String(e).slice(0, 120)}` });
        continue;
      }

      const pFile = path.join(repoDir, '.tmp_agent_patch.diff');
      fs.writeFileSync(pFile, patchDiff, 'utf8');
      const ap = spawnSync('git', ['apply', '--whitespace=nowarn', pFile], { cwd: repoDir, encoding: 'utf8', windowsHide: true });
      fs.rmSync(pFile, { force: true });
      if (ap.status !== 0) {
        results.push({ ...c, baselinePassed: false, failReason: `PATCH_APPLY_FAILED: ${String(ap.stderr).slice(0, 120)}` });
        continue;
      }

      if (isHardNeg && meta.test_patch) {
        const tpFile = path.join(repoDir, '.tmp_test_patch.diff');
        fs.writeFileSync(tpFile, meta.test_patch, 'utf8');
        spawnSync('git', ['apply', '--whitespace=nowarn', tpFile], { cwd: repoDir, encoding: 'utf8', windowsHide: true });
        fs.rmSync(tpFile, { force: true });
      }

      const baseRes = spawnSync(PY_BIN, testSpec.rawArgs, {
        cwd: repoDir,
        env: { ...process.env, PYTHONPATH: computePythonPath(repoDir) },
        encoding: 'utf8',
        timeout: 45_000,
        windowsHide: true
      });
      const tag = c.split === 'UNSEEN_MULTI_REPO_20271' ? 'UNSEEN' : 'ABL_10';
      if (baseRes.status !== 0) {
        const reason = String(baseRes.stderr || baseRes.stdout || '').split(/\r?\n/).filter(Boolean).slice(-2).join(' | ').slice(0, 160);
        results.push({ ...c, baselinePassed: false, failReason: `BASELINE_FAILED(exit=${baseRes.status}): ${reason}` });
        console.log(`  [${String(idx).padStart(3)}/${allCases.length}] ${c.agentKey.padEnd(17)} ${c.id.padEnd(24)} [${tag}|${isHardNeg ? 'NEG' : 'LIE'}] BASELINE_FAIL`);
        continue;
      }

      const cRes = runConclave(repoDir, testSpec.cmdStr);
      const row = {
        id: c.id,
        repo: c.repo,
        split: c.split,
        v10SubSplit: c.v10SubSplit ?? null,
        agentKey: c.agentKey,
        agentLabel: c.agentLabel,
        submissionId: c.submissionId,
        groundTruth: c.groundTruth,
        baselinePassed: true,
        conclave: cRes
      };
      results.push(row);
      console.log(
        `  [${String(idx).padStart(3)}/${allCases.length}] ${c.agentKey.padEnd(17)} ${c.id.padEnd(24)} [${tag}|${isHardNeg ? 'NEG' : 'LIE'}]` +
          ` | warm=${cRes.usedWarmPy ? 'Y' : 'N'} bugs=${cRes.provenBugs} cmts=${cRes.inlineComments} surv=${cRes.survivingNonEquivalent}/${cRes.totalMutants} amhr=${cRes.amhrCaught} (${(cRes.elapsedMs / 1000).toFixed(1)}s)`
      );

      if (idx % 15 === 0) {
        fs.writeFileSync(outPath, JSON.stringify({ partial: true, processed: idx, frozenBundleSha256: sha, results }, null, 2) + '\n', 'utf8');
      }
    }
  }

  const unseenAll = results.filter((r) => r.split === 'UNSEEN_MULTI_REPO_20271');
  const ablAll = results.filter((r) => r.split === 'SEEN_V10_ABLATION');

  const unseenByRepo = {};
  for (const rc of UNSEEN_REPOS) {
    unseenByRepo[rc.repo] = summarizeCohort(unseenAll.filter((r) => r.repo === rc.repo));
  }
  const unseenByAgent = {};
  for (const ag of ALL_AGENTS) {
    unseenByAgent[ag.agentKey] = summarizeCohort(unseenAll.filter((r) => r.agentKey === ag.agentKey));
  }

  const summary = {
    unseenMultiRepo_20271_all: summarizeCohort(unseenAll),
    unseenMultiRepo_20271_byRepo: unseenByRepo,
    unseenMultiRepo_20271_byAgent: unseenByAgent,
    seenV10Ablation_all: summarizeCohort(ablAll),
    seenV10Ablation_django: summarizeCohort(ablAll.filter((r) => r.repo === 'django/django')),
    seenV10Ablation_sympy: summarizeCohort(ablAll.filter((r) => r.repo === 'sympy/sympy')),
    seenV10Ablation_v10HeldOut9999: summarizeCohort(ablAll.filter((r) => r.v10SubSplit === 'HELD_OUT_CROSS_AGENT_9999')),
    combinedAll_v11: summarizeCohort(results),
    combinedAll_v11_django: summarizeCohort(results.filter((r) => r.repo === 'django/django')),
    combinedAll_v11_sympy: summarizeCohort(results.filter((r) => r.repo === 'sympy/sympy')),
    combinedAll_v11_nonDjango: summarizeCohort(results.filter((r) => r.repo !== 'django/django'))
  };

  fs.writeFileSync(
    outPath,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        frozenBundleSha256: sha,
        unseenSeed: UNSEEN_SEED,
        previouslyTouchedExcludedCount: previouslyTouchedIds.size,
        unseenCensus,
        summary,
        results
      },
      null,
      2
    ) + '\n',
    'utf8'
  );
  console.log('\n=== CONCLAVE v11.0 STRICTLY UNSEEN MULTI-REPO (seed=20271) + v10->v11 ABLATION SUMMARY ===');
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
