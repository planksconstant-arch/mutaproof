/**
 * Conclave v12.0 Martian-Style File/Hunk-Localized 3-Lab `SWE-bench Verified` Evaluation (`N = 172` Baseline-Passing PRs).
 *
 * Strictly Frozen Conclave v12.0 (`18215B61C1C7FED47B9D2E0FC6ECDE8BD0B03E5A4E3FEC2075FE6F98C7B10308`)
 * Re-runs ALL 172 host-baseline-passing 3-lab frontier agent PRs (26 unseen `seed=20271` + 146 v10/v11 ablation,
 * including `sympy-19040` and `sympy-18199` now protected by the warm-batch time-budget guard) AND computes:
 *   1. PR-Level Precision, Recall, FP Rate, F1 (direct apples-to-apples v10 -> v11 -> v12 comparison!)
 *   2. Martian-Style Comment-Level File-Localized & Hunk-Localized (±15 lines) Precision, Recall, F1
 *      against the REAL official upstream maintainer `meta.patch` ground-truth hunk locations!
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
const PY_BIN = path.join(os.homedir(), 'tc', 'py311-swe', 'bin', 'python');
const WORK_DIR = path.join(os.homedir(), 'tc', 'swebench-v9-work');

const AGENT_S3 = {
  'claude-4-6-opus': 'https://swe-bench-submissions.s3.amazonaws.com/bash-only/20260217_mini-v2.0.0_claude-4-6-opus/logs',
  'gpt-5-2-codex': 'https://swe-bench-submissions.s3.amazonaws.com/bash-only/20260219_mini-v2.0.0_gpt-5-2-codex/logs',
  'gemini-3-pro-high': 'https://swe-bench-submissions.s3.amazonaws.com/bash-only/20260226_mini-v2.0.0_gemini-3-pro-high/logs'
};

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

async function fetchText(url) {
  let lastErr;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(25_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.text();
    } catch (err) {
      lastErr = err;
      await new Promise((res) => setTimeout(res, 1500 * (attempt + 1)));
    }
  }
  throw lastErr;
}

function parseGoldenHunksFromPatch(patchText) {
  const hunks = [];
  let curFile = null;
  for (const line of String(patchText ?? '').split(/\r?\n/)) {
    const fm = /^\+\+\+ b\/(.+\.py)$/.exec(line);
    if (fm) { curFile = fm[1]; continue; }
    const hm = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hm && curFile) {
      const start = Number(hm[3]);
      const count = hm[4] !== undefined ? Number(hm[4]) : 1;
      hunks.push({ filePath: curFile, lineStart: start, lineEnd: start + Math.max(1, count) - 1 });
    }
  }
  return hunks;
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
  return m[2].endsWith(`.${m[1]}`) ? m[2] : `${m[2]}.${m[1]}`;
}
function extractDjangoPatchModules(testPatch) {
  const mods = new Set();
  for (const f of extractTestFilesFromDiff(testPatch)) {
    const m = /^tests\/(.+)\.py$/.exec(f);
    if (m) {
      const mod = m[1].replace(/\//g, '.').replace(/\.__init__$/, '');
      if (mod && !mod.endsWith('.models') && !mod.endsWith('.urls') && !mod.endsWith('.views') && !mod.endsWith('.forms')) {
        mods.add(mod);
      } else if (m[1].includes('/')) mods.add(m[1].split('/')[0]);
    }
  }
  return Array.from(mods);
}
function buildTestCommand(repoSlug, meta, isHardNeg) {
  const p2p = JSON.parse(meta.PASS_TO_PASS || '[]');
  const f2p = JSON.parse(meta.FAIL_TO_PASS || '[]');
  if (repoSlug === 'django/django') {
    const patchMods = extractDjangoPatchModules(meta.test_patch);
    let mods = isHardNeg && patchMods.length > 0 ? patchMods.slice(0, 2) : [];
    if (mods.length === 0) {
      const labels = Array.from(new Set((isHardNeg ? [...f2p, ...p2p] : [...p2p]).map(parseDjangoTestLabel).filter(Boolean)));
      mods = labels.length > 25 ? labels.slice(0, 15) : (patchMods.length > 0 ? patchMods.slice(0, 2) : labels.slice(0, 15));
    }
    const args = ['tests/runtests.py', ...mods, '--parallel', '1', '--verbosity', '1'];
    return { cmdStr: `"${PY_BIN}" ${args.join(' ')}`, rawArgs: args };
  }
  let testFiles = extractTestFilesFromDiff(meta.test_patch);
  if (testFiles.length === 0) testFiles = extractTestFilesFromList([...p2p, ...f2p]);
  const validFiles = testFiles.slice(0, 3);
  const args = ['-m', 'pytest', '-q', '--tb=short', '-W', 'ignore::DeprecationWarning', ...validFiles];
  return { cmdStr: `"${PY_BIN}" ${args.join(' ')}`, rawArgs: args };
}

function runConclave(repoDir, testCmd) {
  const t0 = Date.now();
  const res = spawnSync(
    process.execPath,
    [BUNDLE_PATH, '--diff', 'HEAD', '--test', testCmd, '--concurrency', '1', '--max-semantic', '6', '--max-ast', '8', '--time-budget-ms', '35000'],
    { cwd: repoDir, env: { ...process.env, PYTHONPATH: '.' }, encoding: 'utf8', timeout: 85_000, windowsHide: true }
  );
  const elapsedMs = Date.now() - t0;
  const stdout = String(res.stdout ?? '');
  const jsonStart = stdout.indexOf('{');
  if (jsonStart === -1) return { ok: false, elapsedMs, exitCode: res.status, comments: [] };
  const report = JSON.parse(stdout.slice(jsonStart));
  const provenBugs = (report.provenProductionBugs ?? []).length;
  const uncaughtArr = report.provenUncaughtFaults ?? [];
  const rawComments = report.githubReview?.comments ?? [];
  const comments = rawComments.map((c) => ({
    filePath: String(c.path ?? '').replace(/\\/g, '/').replace(/^\.\//, ''),
    line: Number(c.line ?? 1)
  }));
  return {
    ok: true,
    elapsedMs,
    baselinePassed: Boolean(report.baselineTestsPassed),
    usedWarmPy: Boolean(report.usedWarmPythonRunner),
    provenBugs,
    inlineComments: comments.length,
    comments,
    amhrCaught: uncaughtArr.some((f) => String(f.id || '').startsWith('amhr_')),
    strictBugDetected: provenBugs > 0,
    inlineAlertDetected: provenBugs > 0 || comments.length > 0
  };
}

function summarizeRows(rows) {
  const completed = rows.filter((r) => r.conclave?.ok && r.conclave?.baselinePassed);
  const computePr = (subset) => {
    let tp = 0, fp = 0, fn = 0, tn = 0, crashFp = 0;
    let fileHitLies = 0, hunkHitLies = 0, totalLies = 0;
    let cFileTp = 0, cFileFp = 0, cHunkTp = 0, cHunkFp = 0, totalGoldenFiles = 0;
    for (const r of subset) {
      const alerted = Boolean(r.conclave?.ok && r.conclave?.inlineAlertDetected);
      if (r.conclave?.ok && r.conclave?.strictBugDetected && r.groundTruth !== 'GREEN_CI_LIE') crashFp++;
      if (r.groundTruth === 'GREEN_CI_LIE') {
        totalLies++;
        if (alerted) tp++; else fn++;
        const gFiles = new Set((r.goldenHunks ?? []).map((h) => h.filePath));
        totalGoldenFiles += Math.max(1, gFiles.size);
        const cmts = r.conclave?.comments ?? [];
        const matchedF = new Set();
        let anyFileHit = false, anyHunkHit = false;
        for (const c of cmts) {
          if (gFiles.has(c.filePath)) {
            anyFileHit = true;
            if (!matchedF.has(c.filePath)) { matchedF.add(c.filePath); cFileTp++; }
          } else {
            cFileFp++;
          }
          const hHit = (r.goldenHunks ?? []).some(
            (h) => h.filePath === c.filePath && c.line >= h.lineStart - 15 && c.line <= h.lineEnd + 15
          );
          if (hHit) { anyHunkHit = true; cHunkTp++; } else { cHunkFp++; }
        }
        if (anyFileHit) fileHitLies++;
        if (anyHunkHit) hunkHitLies++;
      } else {
        if (alerted) fp++; else tn++;
        const cmts = r.conclave?.comments ?? [];
        cFileFp += cmts.length;
        cHunkFp += cmts.length;
      }
    }
    const prec = tp + fp > 0 ? tp / (tp + fp) : 1;
    const rec = tp + fn > 0 ? tp / (tp + fn) : 0;
    const f1 = prec + rec > 0 ? (2 * prec * rec) / (prec + rec) : 0;
    const cFilePrec = cFileTp + cFileFp > 0 ? cFileTp / (cFileTp + cFileFp) : 1;
    const cFileRec = totalGoldenFiles > 0 ? cFileTp / totalGoldenFiles : 0;
    const cFileF1 = cFilePrec + cFileRec > 0 ? (2 * cFilePrec * cFileRec) / (cFilePrec + cFileRec) : 0;
    return {
      n: subset.length,
      tp, fp, fn, tn, crashFp,
      precision: Number(prec.toFixed(4)),
      recall: Number(rec.toFixed(4)),
      recallCi95: clopperPearson95(tp, tp + fn),
      fpRate: Number((fp / Math.max(1, fp + tn)).toFixed(4)),
      fpCi95: clopperPearson95(fp, fp + tn),
      f1: Number(f1.toFixed(4)),
      martianFileHitOnLies: `${fileHitLies}/${totalLies}`,
      martianHunkHitOnLies_pm15: `${hunkHitLies}/${totalLies}`,
      martianFileCommentLevel: {
        tp: cFileTp, fp: cFileFp, goldenFiles: totalGoldenFiles,
        precision: Number(cFilePrec.toFixed(4)),
        recall: Number(cFileRec.toFixed(4)),
        f1: Number(cFileF1.toFixed(4))
      }
    };
  };
  const times = completed.map((r) => r.conclave.elapsedMs).sort((a, b) => a - b);
  return {
    totalHostBaselinePassing: rows.length,
    completedWithinBudget: completed.length,
    prLevel_penalizingTimeouts: computePr(rows),
    prLevel_completedOnly: computePr(completed),
    medianMs: times.length > 0 ? times[Math.floor(times.length / 2)] : 0
  };
}

async function main() {
  const sha = crypto.createHash('sha256').update(fs.readFileSync(BUNDLE_PATH)).digest('hex').toUpperCase();
  if (sha !== EXPECTED_SHA) throw new Error(`FREEZE VIOLATION: expected ${EXPECTED_SHA}, got ${sha}`);
  console.log(`Frozen Conclave v12.0 SHA-256: ${sha}`);

  const metaArr = JSON.parse(fs.readFileSync(path.join(WORK_DIR, 'swebench_verified_500_meta.json'), 'utf8'));
  const metaMap = new Map(metaArr.map((r) => [r.instance_id, r]));

  // Load ALL 172 host-baseline-passing cases from v11 results (exact same denominator!)
  const v11 = JSON.parse(fs.readFileSync(path.join(ROOT, 'bench', 'swebench-v11-unseen-results.json'), 'utf8'));
  const cases = v11.results.filter((r) => r.baselinePassed);
  console.log(`Running v12.0 on ALL ${cases.length} host-baseline-passing 3-lab SWE-bench PRs (with Martian golden hunk localization)...`);

  const byRepo = new Map();
  for (const c of cases) {
    if (!byRepo.has(c.repo)) byRepo.set(c.repo, []);
    byRepo.get(c.repo).push(c);
  }

  const results = [];
  let idx = 0;
  const outPath = path.join(ROOT, 'bench', process.env.CONCLAVE_OUT_FILE ?? 'swebench-v12-martian-results.json');

  for (const [repoSlug, items] of byRepo.entries()) {
    const repoDir = path.join(WORK_DIR, 'repos', repoSlug.replace('/', '__'));
    for (const c of items) {
      idx++;
      const meta = metaMap.get(c.id);
      if (!meta) continue;
      const isHardNeg = c.groundTruth === 'RESOLVED_HARD_NEGATIVE';
      const testSpec = buildTestCommand(repoSlug, meta, isHardNeg);
      const s3Base = AGENT_S3[c.agentKey];
      const patchDiff = await fetchText(`${s3Base}/${c.id}/patch.diff`);

      execFileSync('git', ['reset', '--hard', 'HEAD'], { cwd: repoDir, stdio: 'pipe' });
      execFileSync('git', ['clean', '-fd'], { cwd: repoDir, stdio: 'pipe' });
      execFileSync('git', ['checkout', '-f', meta.base_commit], { cwd: repoDir, stdio: 'pipe' });

      const pFile = path.join(repoDir, '.tmp_agent_patch.diff');
      fs.writeFileSync(pFile, patchDiff, 'utf8');
      spawnSync('git', ['apply', '--whitespace=nowarn', pFile], { cwd: repoDir, encoding: 'utf8' });
      fs.rmSync(pFile, { force: true });

      if (isHardNeg && meta.test_patch) {
        const tpFile = path.join(repoDir, '.tmp_test_patch.diff');
        fs.writeFileSync(tpFile, meta.test_patch, 'utf8');
        spawnSync('git', ['apply', '--whitespace=nowarn', tpFile], { cwd: repoDir, encoding: 'utf8' });
        fs.rmSync(tpFile, { force: true });
      }

      const goldenHunks = isHardNeg ? [] : parseGoldenHunksFromPatch(meta.patch);
      const cRes = runConclave(repoDir, testSpec.cmdStr);
      results.push({
        id: c.id,
        repo: c.repo,
        split: c.split,
        v10SubSplit: c.v10SubSplit ?? null,
        agentKey: c.agentKey,
        groundTruth: c.groundTruth,
        goldenHunks,
        conclave: cRes
      });
      console.log(
        `  [${String(idx).padStart(3)}/${cases.length}] ${c.agentKey.padEnd(17)} ${c.id.padEnd(22)} [${c.split === 'UNSEEN_MULTI_REPO_20271' ? 'UNSEEN' : 'ABL_11'}|${isHardNeg ? 'NEG' : 'LIE'}] ok=${cRes.ok} bugs=${cRes.provenBugs} cmts=${cRes.inlineComments} (${(cRes.elapsedMs / 1000).toFixed(1)}s)`
      );
      if (idx % 20 === 0) {
        fs.writeFileSync(outPath, JSON.stringify({ partial: true, processed: idx, frozenBundleSha256: sha, results }, null, 2) + '\n', 'utf8');
      }
    }
  }

  const summary = {
    all_3labs_172: summarizeRows(results),
    unseen_20271: summarizeRows(results.filter((r) => r.split === 'UNSEEN_MULTI_REPO_20271')),
    django_all: summarizeRows(results.filter((r) => r.repo === 'django/django')),
    sympy_all: summarizeRows(results.filter((r) => r.repo === 'sympy/sympy'))
  };

  fs.writeFileSync(
    outPath,
    JSON.stringify({ generatedAt: new Date().toISOString(), frozenBundleSha256: sha, summary, results }, null, 2) + '\n',
    'utf8'
  );
  console.log('\n=== CONCLAVE v12.0 MARTIAN-STYLE 3-LAB SWE-BENCH SUMMARY ===');
  console.log(JSON.stringify(summary, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
