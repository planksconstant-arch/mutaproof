/**
 * Conclave v10.0 Cross-Agent Strictly Held-Out (`seed = 9999`) + v9.0->v10.0 Ablation Evaluation.
 *
 * Strictly Frozen Bundle:
 *   `packages/check-diff/dist/conclave-diff.cjs`
 *   SHA-256: `7CFF29F29E8863C1F1B3DAE9F502789216AD5CF151D73B23B68833B644DC86D4`
 *
 * Evaluates across ALL THREE major frontier labs on official `SWE-bench Verified` submissions:
 *   1. `HELD_OUT_CROSS_AGENT_9999` (STRICTLY DISJOINT — ZERO instance-ID overlap with ANY v8/v9 case!):
 *        - OpenAI `GPT-5.2 Codex` (`20260219_mini-v2.0.0_gpt-5-2-codex`): up to 20 Pure Green-CI Lies + 20 Resolved Hard Negs
 *        - Google `Gemini 3 Pro High` (`20260226_mini-v2.0.0_gemini-3-pro-high`): up to 20 Pure Green-CI Lies + 20 Resolved Hard Negs
 *   2. `SEEN_V9_OPUS_ABLATION` (explicitly labeled seen ablation — NEVER mixed into held-out metrics):
 *        - Anthropic `Claude 4.6 Opus` (`20260217_mini-v2.0.0_claude-4-6-opus`): exact 88 passing cases from v9.0
 *          to measure the exact Default Full Conclave v9.0 -> v10.0 Precision-First AMHR-Dominance delta.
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
const EXPECTED_V10_FROZEN_SHA256 = '7CFF29F29E8863C1F1B3DAE9F502789216AD5CF151D73B23B68833B644DC86D4';

const PY_BIN =
  process.platform === 'win32'
    ? path.join(os.tmpdir(), 'conclave-py310-swe', 'Scripts', 'python.exe')
    : path.join(os.homedir(), 'tc', 'py311-swe', 'bin', 'python');

const WORK_DIR =
  process.platform === 'win32'
    ? path.join(os.tmpdir(), 'conclave-swebench-v10-work')
    : path.join(os.homedir(), 'tc', 'swebench-v9-work');

const HELD_OUT_SEED = 9999;

const CROSS_AGENTS = [
  {
    agentKey: 'gpt-5-2-codex',
    agentLabel: 'OpenAI GPT-5.2 Codex',
    submissionId: '20260219_mini-v2.0.0_gpt-5-2-codex',
    s3Base: 'https://swe-bench-submissions.s3.amazonaws.com/bash-only/20260219_mini-v2.0.0_gpt-5-2-codex/logs',
    posQuota: { 'django/django': 15, 'sympy/sympy': 5 },
    negQuota: { 'django/django': 15, 'sympy/sympy': 5 }
  },
  {
    agentKey: 'gemini-3-pro-high',
    agentLabel: 'Google Gemini 3 Pro High',
    submissionId: '20260226_mini-v2.0.0_gemini-3-pro-high',
    s3Base: 'https://swe-bench-submissions.s3.amazonaws.com/bash-only/20260226_mini-v2.0.0_gemini-3-pro-high/logs',
    posQuota: { 'django/django': 15, 'sympy/sympy': 5 },
    negQuota: { 'django/django': 15, 'sympy/sympy': 5 }
  }
];

const OPUS_S3_BASE = 'https://swe-bench-submissions.s3.amazonaws.com/bash-only/20260217_mini-v2.0.0_claude-4-6-opus/logs';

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

function runConclave(repoDir, testCmd) {
  const t0 = Date.now();
  const args = [
    BUNDLE_PATH,
    '--diff', 'HEAD',
    '--test', testCmd,
    '--concurrency', '1',
    '--max-semantic', '5',
    '--max-ast', '8',
    '--time-budget-ms', '35000'
  ];
  const env = { ...process.env, PYTHONPATH: '.' };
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

async function selectCrossAgentCandidates(agentCfg, untouchedByRepo) {
  const selected = [];
  const census = {};
  for (const repo of ['django/django', 'sympy/sympy']) {
    const posQuota = agentCfg.posQuota[repo] || 0;
    const negQuota = agentCfg.negQuota[repo] || 0;
    const shuffled = deterministicShuffle(untouchedByRepo[repo], HELD_OUT_SEED + (agentCfg.agentKey === 'gpt-5-2-codex' ? 101 : 202));
    const pureLies = [];
    const hardNegs = [];
    let inspected = 0;

    // Fetch report.json in parallel batches of 12
    for (let i = 0; i < shuffled.length && (pureLies.length < posQuota || hardNegs.length < negQuota); i += 12) {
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
        const ts = entry.tests_status;
        if (entry.resolved === true) {
          if (hardNegs.length < negQuota) hardNegs.push(id);
        } else if ((ts?.PASS_TO_PASS?.failure ?? []).length === 0 && (ts?.FAIL_TO_PASS?.failure ?? []).length > 0) {
          if (pureLies.length < posQuota) pureLies.push(id);
        }
      }
    }
    census[repo] = {
      untouchedPool: untouchedByRepo[repo].length,
      inspected,
      selectedLies: pureLies.length,
      selectedHardNegs: hardNegs.length
    };
    for (const id of pureLies) {
      selected.push({
        id,
        repo,
        split: 'HELD_OUT_CROSS_AGENT_9999',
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
        split: 'HELD_OUT_CROSS_AGENT_9999',
        agentKey: agentCfg.agentKey,
        agentLabel: agentCfg.agentLabel,
        submissionId: agentCfg.submissionId,
        s3Base: agentCfg.s3Base,
        groundTruth: 'RESOLVED_HARD_NEGATIVE'
      });
    }
  }
  return { selected, census };
}

async function main() {
  const sha = computeSha();
  if (sha !== EXPECTED_V10_FROZEN_SHA256) {
    throw new Error(`FREEZE VIOLATION: expected ${EXPECTED_V10_FROZEN_SHA256}, got ${sha}`);
  }
  fs.mkdirSync(WORK_DIR, { recursive: true });
  console.log(`Frozen Conclave v10.0 SHA-256: ${sha}`);

  const outPath = path.join(ROOT, 'bench', 'swebench-v10-cross-agent-results.json');
  const RETRY_FETCH_ONLY = process.argv.includes('--retry-fetch-failures');

  let existingData = null;
  let crossAgentCensus = {};
  let previouslyTouchedIds = new Set();
  let results = [];
  let allCases = [];

  if (RETRY_FETCH_ONLY && fs.existsSync(outPath)) {
    existingData = JSON.parse(fs.readFileSync(outPath, 'utf8'));
    crossAgentCensus = existingData.crossAgentCensus ?? {};
    const prevResults = existingData.results ?? [];
    for (const r of prevResults) {
      if (String(r.failReason || '').startsWith('PATCH_FETCH_FAILED')) {
        const s3Base =
          r.s3Base ||
          (r.agentKey === 'gpt-5-2-codex'
            ? CROSS_AGENTS[0].s3Base
            : r.agentKey === 'gemini-3-pro-high'
              ? CROSS_AGENTS[1].s3Base
              : OPUS_S3_BASE);
        allCases.push({ ...r, s3Base });
      } else {
        results.push(r);
      }
    }
    console.log(`Retrying ${allCases.length} transient PATCH_FETCH_FAILED cases (keeping ${results.length} completed rows untouched)`);
  } else {
    // 1. Collect EVERY previously touched ID across v8 and v9 so HELD_OUT_CROSS_AGENT_9999 has ZERO ID overlap!
    const seenV9OpusCandidates = [];

    for (const prevFile of ['swebench-opus-46-v8-results.json', 'swebench-multi-repo-3way-v8-results.json']) {
      const fp = path.join(ROOT, 'bench', prevFile);
      if (!fs.existsSync(fp)) continue;
      const prev = JSON.parse(fs.readFileSync(fp, 'utf8'));
      for (const r of prev.results ?? []) {
        const id = r.id || r.instance_id;
        if (id) previouslyTouchedIds.add(id);
      }
    }

    const v9Path = path.join(ROOT, 'bench', 'swebench-v9-large-eval-results.json');
    const v9Data = JSON.parse(fs.readFileSync(v9Path, 'utf8'));
    for (const r of v9Data.results ?? []) {
      if (r.id) previouslyTouchedIds.add(r.id);
      if (r.baselinePassed && r.zeroLlm?.ok && r.zeroLlm?.baselinePassed) {
        seenV9OpusCandidates.push({
          id: r.id,
          repo: r.repo,
          split: 'SEEN_V9_OPUS_ABLATION',
          v9SubSplit: r.split,
          agentKey: 'claude-4-6-opus',
          agentLabel: 'Anthropic Claude 4.6 Opus',
          submissionId: '20260217_mini-v2.0.0_claude-4-6-opus',
          s3Base: OPUS_S3_BASE,
          groundTruth: r.groundTruth
        });
      }
    }

    const metaMapInit = await loadAllSweBenchVerifiedMeta();
    const untouchedByRepo = { 'django/django': [], 'sympy/sympy': [] };
    for (const [id, meta] of metaMapInit.entries()) {
      if ((meta.repo === 'django/django' || meta.repo === 'sympy/sympy') && !previouslyTouchedIds.has(id)) {
        untouchedByRepo[meta.repo].push(id);
      }
    }
    console.log(
      `Previously touched IDs excluded: ${previouslyTouchedIds.size} | Untouched pool: django=${untouchedByRepo['django/django'].length}, sympy=${untouchedByRepo['sympy/sympy'].length}`
    );

    const crossAgentCandidates = [];
    for (const cfg of CROSS_AGENTS) {
      const { selected, census } = await selectCrossAgentCandidates(cfg, untouchedByRepo);
      crossAgentCensus[cfg.agentKey] = census;
      crossAgentCandidates.push(...selected);
    }
    console.log('Cross-Agent Held-Out (seed=9999) Census:', JSON.stringify(crossAgentCensus));

    allCases = [...crossAgentCandidates, ...seenV9OpusCandidates];
    console.log(
      `Total scheduled cases: ${allCases.length} (${crossAgentCandidates.length} STRICTLY HELD-OUT CROSS-AGENT seed=9999 + ${seenV9OpusCandidates.length} SEEN_V9_OPUS_ABLATION)`
    );
  }

  const metaMap = await loadAllSweBenchVerifiedMeta();

  // Group by repo to minimize git thrashing
  const byRepo = new Map();
  for (const c of allCases) {
    if (!byRepo.has(c.repo)) byRepo.set(c.repo, []);
    byRepo.get(c.repo).push(c);
  }

  let idx = 0;

  for (const [repoSlug, items] of byRepo.entries()) {
    const repoDir = ensureRepoClone(repoSlug);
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
        env: { ...process.env, PYTHONPATH: '.' },
        encoding: 'utf8',
        timeout: 45_000,
        windowsHide: true
      });
      if (baseRes.status !== 0) {
        const reason = String(baseRes.stderr || baseRes.stdout || '').split(/\r?\n/).filter(Boolean).slice(-2).join(' | ').slice(0, 160);
        results.push({ ...c, baselinePassed: false, failReason: `BASELINE_FAILED(exit=${baseRes.status}): ${reason}` });
        console.log(`  [${String(idx).padStart(3)}/${allCases.length}] ${c.agentKey.padEnd(17)} ${c.id.padEnd(22)} [${c.split === 'HELD_OUT_CROSS_AGENT_9999' ? 'HO9999' : 'ABL_V9'}|${isHardNeg ? 'NEG' : 'LIE'}] BASELINE_FAIL`);
        continue;
      }

      const cRes = runConclave(repoDir, testSpec.cmdStr);
      const row = {
        id: c.id,
        repo: c.repo,
        split: c.split,
        v9SubSplit: c.v9SubSplit ?? null,
        agentKey: c.agentKey,
        agentLabel: c.agentLabel,
        submissionId: c.submissionId,
        groundTruth: c.groundTruth,
        baselinePassed: true,
        conclave: cRes
      };
      results.push(row);
      console.log(
        `  [${String(idx).padStart(3)}/${allCases.length}] ${c.agentKey.padEnd(17)} ${c.id.padEnd(22)} [${c.split === 'HELD_OUT_CROSS_AGENT_9999' ? 'HO9999' : 'ABL_V9'}|${isHardNeg ? 'NEG' : 'LIE'}]` +
          ` | base=${cRes.baselinePassed} bugs=${cRes.provenBugs} cmts=${cRes.inlineComments} surv=${cRes.survivingNonEquivalent} amhr=${cRes.amhrCaught} bDis=${cRes.branchDisableCaught} (${(cRes.elapsedMs / 1000).toFixed(1)}s)`
      );

      if (idx % 15 === 0) {
        fs.writeFileSync(outPath, JSON.stringify({ partial: true, processed: idx, frozenBundleSha256: sha, results }, null, 2) + '\n', 'utf8');
      }
    }
  }

  const hoAll = results.filter((r) => r.split === 'HELD_OUT_CROSS_AGENT_9999');
  const ablAll = results.filter((r) => r.split === 'SEEN_V9_OPUS_ABLATION');
  const ablV9Ho2027 = ablAll.filter((r) => r.v9SubSplit === 'HELD_OUT_2027');

  const summary = {
    heldOutCrossAgent_9999_all: summarizeCohort(hoAll),
    heldOutCrossAgent_9999_django: summarizeCohort(hoAll.filter((r) => r.repo === 'django/django')),
    heldOutCrossAgent_9999_sympy: summarizeCohort(hoAll.filter((r) => r.repo === 'sympy/sympy')),
    heldOutCrossAgent_byAgent: {
      'gpt-5-2-codex_all': summarizeCohort(hoAll.filter((r) => r.agentKey === 'gpt-5-2-codex')),
      'gpt-5-2-codex_django': summarizeCohort(hoAll.filter((r) => r.agentKey === 'gpt-5-2-codex' && r.repo === 'django/django')),
      'gemini-3-pro-high_all': summarizeCohort(hoAll.filter((r) => r.agentKey === 'gemini-3-pro-high')),
      'gemini-3-pro-high_django': summarizeCohort(hoAll.filter((r) => r.agentKey === 'gemini-3-pro-high' && r.repo === 'django/django'))
    },
    seenV9OpusAblation_all: summarizeCohort(ablAll),
    seenV9OpusAblation_django: summarizeCohort(ablAll.filter((r) => r.repo === 'django/django')),
    seenV9OpusAblation_v9HeldOut2027: summarizeCohort(ablV9Ho2027),
    seenV9OpusAblation_v9HeldOut2027_django: summarizeCohort(ablV9Ho2027.filter((r) => r.repo === 'django/django')),
    combinedThreeLabs_all: summarizeCohort(results),
    combinedThreeLabs_django: summarizeCohort(results.filter((r) => r.repo === 'django/django')),
    combinedThreeLabs_sympy: summarizeCohort(results.filter((r) => r.repo === 'sympy/sympy'))
  };

  fs.writeFileSync(
    outPath,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        frozenBundleSha256: sha,
        heldOutSeed: HELD_OUT_SEED,
        previouslyTouchedExcludedCount: existingData?.previouslyTouchedExcludedCount ?? previouslyTouchedIds.size,
        crossAgentCensus,
        summary,
        results
      },
      null,
      2
    ) + '\n',
    'utf8'
  );
  console.log('\n=== CONCLAVE v10.0 CROSS-AGENT HELD-OUT (seed=9999) + v9.0->v10.0 ABLATION SUMMARY ===');
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
