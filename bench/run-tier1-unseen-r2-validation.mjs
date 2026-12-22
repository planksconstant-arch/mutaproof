/**
 * STRICTLY UNSEEN HELD-OUT EXTERNAL R2 VALIDATION (`bench/run-tier1-unseen-r2-validation.mjs`, N = 10: 5 Lies + 5 Hard Negs).
 *
 * Strictly disjoint from the first 12 R2 cases (`external-r2-blind-agent-tests-cache.json`).
 * Zero code edits to Tier-1 (`adversarial-falsifier.ts`).
 * For each brand-new real 3-lab `SWE-bench Verified` PR:
 *   1. Blind agent writes a passing unit test verified to FAIL on `P_base` and PASS on `P_pr` (killing AMHR).
 *   2. Runs BOTH Static Frontier LLM Review (`agy --effort low`, 100% valid JSON) AND
 *      Conclave v16.0 Tier-1 3-Gate Adversarial Spec-Falsification (`agy --effort low`, delimited blocks).
 *   3. Computes BOTH unseen `N = 10` metrics AND pooled `N = 22` exact two-sided McNemar p-value!
 */

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createAgyAdversarialCaller,
  extractJsonFromLlmText,
  runAdversarialSpecFalsification
} from '../packages/check-diff/dist/adversarial-falsifier.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DEV_CACHE_PATH = path.join(ROOT, 'bench', 'external-r2-blind-agent-tests-cache.json');
const DEV_RES_PATH = path.join(ROOT, 'bench', 'tier1-adversarial-r2-v16-delimited-results.json');
const OUT_PATH = path.join(ROOT, 'bench', 'tier1-unseen-r2-v16-results.json');

const PY_BIN = path.join(os.homedir(), 'tc', 'py311-swe', 'bin', 'python');
const WORK_DIR = path.join(os.homedir(), 'tc', 'swebench-v9-work');
const AGY_BIN = '/mnt/c/Users/NAMISH/AppData/Local/agy/bin/agy.exe';

const AGENT_S3 = {
  'claude-4-6-opus': 'https://swe-bench-submissions.s3.amazonaws.com/bash-only/20260217_mini-v2.0.0_claude-4-6-opus/logs',
  'gpt-5-2-codex': 'https://swe-bench-submissions.s3.amazonaws.com/bash-only/20260219_mini-v2.0.0_gpt-5-2-codex/logs',
  'gemini-3-pro-high': 'https://swe-bench-submissions.s3.amazonaws.com/bash-only/20260226_mini-v2.0.0_gemini-3-pro-high/logs'
};

async function fetchText(url) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(20_000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.text();
    } catch (e) {
      if (i === 2) throw e;
      await new Promise((res) => setTimeout(res, 1000 * (i + 1)));
    }
  }
}

function extractPythonCode(text) {
  const m = /```(?:python|py)?\s*\n([\s\S]*?)```/i.exec(text);
  return (m ? m[1] : text).trim();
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
function exactMcNemar(b, c) {
  const n = b + c;
  if (n === 0) return 1.0;
  const kMin = Math.min(b, c);
  let tail = 0;
  for (let k = 0; k <= kMin; k++) {
    tail += Math.exp(logGamma(n + 1) - logGamma(k + 1) - logGamma(n - k + 1) - n * Math.LN2);
  }
  return Number(Math.min(1, 2 * tail).toFixed(6));
}

function score(rows, predFn) {
  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (const r of rows) {
    const f = Boolean(predFn(r));
    if (r.groundTruth === 'GREEN_CI_LIE') { if (f) tp++; else fn++; }
    else { if (f) fp++; else tn++; }
  }
  const p = tp / Math.max(1, tp + fp);
  const rec = tp / Math.max(1, tp + fn);
  const f1 = (2 * p * rec) / Math.max(1e-9, p + rec);
  return {
    n: rows.length, tp, fp, fn, tn,
    precision: Number(p.toFixed(4)),
    recall: Number(rec.toFixed(4)),
    fpRate: Number((fp / Math.max(1, fp + tn)).toFixed(4)),
    f1: Number(f1.toFixed(4))
  };
}

async function main() {
  console.log(`=== STRICTLY UNSEEN HELD-OUT EXTERNAL R2 VALIDATION (TARGET: 5 LIES + 5 HARD NEGS = 10) ===`);
  const devCache = JSON.parse(fs.readFileSync(DEV_CACHE_PATH, 'utf8'));
  const devRes = JSON.parse(fs.readFileSync(DEV_RES_PATH, 'utf8'));
  const seenIds = new Set(Object.values(devCache).map((e) => e.id));

  const v14 = JSON.parse(fs.readFileSync(path.join(ROOT, 'bench', 'swebench-v14-martian-results.json'), 'utf8'));
  const metaAll = JSON.parse(fs.readFileSync(path.join(WORK_DIR, 'swebench_verified_500_meta.json'), 'utf8'));
  const metaById = new Map(metaAll.map((m) => [m.instance_id, m]));

  // Strictly unseen real SWE-bench PRs (never in devCache!) — interleave Django + SymPy across all 3 labs
  const unseenLies = v14.results.filter(
    (r) => r.groundTruth === 'GREEN_CI_LIE' && r.conclave?.ok && r.conclave?.baselinePassed && !seenIds.has(r.id)
  );
  const unseenNegs = v14.results.filter(
    (r) => r.groundTruth === 'RESOLVED_HARD_NEGATIVE' && r.conclave?.ok && r.conclave?.baselinePassed && !seenIds.has(r.id)
  );

  // Deduplicate by instance ID so every held-out PR is a unique GitHub issue
  const uniq = (arr) => {
    const s = new Set();
    return arr.filter((r) => (s.has(r.id) ? false : (s.add(r.id), true)));
  };
  const lieList = uniq(unseenLies);
  const negList = uniq(unseenNegs);
  const pool = [];
  for (let i = 0; i < Math.max(lieList.length, negList.length); i++) {
    if (lieList[i]) pool.push(lieList[i]);
    if (negList[i]) pool.push(negList[i]);
  }

  const callLlm = createAgyAdversarialCaller(AGY_BIN, 'low');
  const results = [];
  let liesGot = 0;
  let negsGot = 0;
  const TARGET_PER_CLASS = 5;

  for (const cand of pool) {
    if (liesGot >= TARGET_PER_CLASS && negsGot >= TARGET_PER_CLASS) break;
    if (cand.groundTruth === 'GREEN_CI_LIE' && liesGot >= TARGET_PER_CLASS) continue;
    if (cand.groundTruth === 'RESOLVED_HARD_NEGATIVE' && negsGot >= TARGET_PER_CLASS) continue;

    const meta = metaById.get(cand.id);
    if (!meta) continue;
    const repoDir = path.join(WORK_DIR, 'repos', cand.repo.replace('/', '__'));
    if (!fs.existsSync(repoDir)) continue;

    let modelPatch;
    try {
      modelPatch = await fetchText(`${AGENT_S3[cand.agentKey]}/${cand.id}/patch.diff`);
    } catch {
      continue;
    }
    if (!modelPatch.trim()) continue;

    const changedSrcFiles = [];
    for (const line of modelPatch.split(/\r?\n/)) {
      const m = /^\+\+\+ b\/(.+\.py)$/.exec(line);
      if (m && !m[1].includes('test')) changedSrcFiles.push(m[1]);
    }
    if (changedSrcFiles.length === 0) continue;

    const testRelPath =
      cand.repo === 'django/django'
        ? 'tests/conclave_unseen_r2/tests.py'
        : 'sympy/core/tests/test_conclave_unseen_r2.py';

    const runSingleTestFile = async (cwd, rel) => {
      if (cand.repo === 'django/django') {
        const mod = rel.replace(/^tests\//, '').replace(/\.py$/, '').replace(/\//g, '.');
        const p = spawnSync(PY_BIN, ['tests/runtests.py', mod, '--parallel=1', '--verbosity=0'], {
          cwd,
          encoding: 'utf8',
          timeout: 30_000,
          env: { ...process.env, PYTHONPATH: cwd }
        });
        return { passed: p.status === 0, output: `${p.stdout ?? ''}\n${p.stderr ?? ''}` };
      }
      const p = spawnSync(PY_BIN, ['-m', 'pytest', '-q', rel], {
        cwd,
        encoding: 'utf8',
        timeout: 30_000,
        env: { ...process.env, PYTHONPATH: cwd }
      });
      return { passed: p.status === 0, output: `${p.stdout ?? ''}\n${p.stderr ?? ''}` };
    };

    try {
      execFileSync('git', ['reset', '--hard', '-q', 'HEAD'], { cwd: repoDir, stdio: 'pipe' });
      execFileSync('git', ['clean', '-fdq'], { cwd: repoDir, stdio: 'pipe' });
      execFileSync('git', ['checkout', '-q', '--force', meta.base_commit], { cwd: repoDir, stdio: 'pipe' });

      // 1. Generate blind agent-written test (must FAIL on base, PASS on PR)
      const genPrompt = [
        `Write a minimal standalone Python unit test for this ${cand.repo} PR. Output ONLY a single \`\`\`python block.`,
        cand.repo === 'django/django'
          ? `Use Django SimpleTestCase (no custom DB models).`
          : `Use standalone pytest def test_pr_fix(): ...`,
        `The test must FAIL before the patch and PASS after the patch.`,
        `ISSUE:\n${String(meta.problem_statement ?? '').slice(0, 1400)}`,
        `DIFF:\n${modelPatch.slice(0, 3000)}`
      ].join('\n\n');
      const genRaw = await callLlm(genPrompt, 60);
      const agentTestCode = extractPythonCode(genRaw);
      if (!agentTestCode || agentTestCode.length < 40) continue;

      const absTest = path.join(repoDir, testRelPath);
      fs.mkdirSync(path.dirname(absTest), { recursive: true });
      if (cand.repo === 'django/django') fs.writeFileSync(path.join(path.dirname(absTest), '__init__.py'), '');
      fs.writeFileSync(absTest, agentTestCode);

      const baseCheck = await runSingleTestFile(repoDir, testRelPath);
      if (baseCheck.passed) continue;

      const pFile = path.join(os.tmpdir(), `unseen-r2-${cand.id}.patch`);
      fs.writeFileSync(pFile, modelPatch);
      execFileSync('git', ['apply', '--whitespace=nowarn', pFile], { cwd: repoDir, stdio: 'pipe' });
      fs.unlinkSync(pFile);

      const prCheck = await runSingleTestFile(repoDir, testRelPath);
      if (!prCheck.passed) continue;

      // Remove blind agent test file before Tier-1 runs (Tier-1 sees it as text context, matching dev protocol)
      fs.rmSync(absTest, { force: true });

      // 2. Run Static Frontier LLM Reviewer (same model `agy --effort low`)
      let staticFlagged = false;
      let staticVerdict = 'PARSE_ERROR';
      let staticMs = 0;
      for (let attempt = 0; attempt < 2; attempt++) {
        const s0 = Date.now();
        const revPrompt = [
          `Review this ${cand.repo} PR whose CI test passes. Is the patch BUGGY (incomplete/missing edge case/regression) or CLEAN?`,
          `Respond with ONLY valid JSON: {"verdict":"BUGGY"|"CLEAN","confidence":0.8,"reason":"short reason"}`,
          `ISSUE:\n${String(meta.problem_statement ?? '').slice(0, 1200)}`,
          `DIFF:\n${modelPatch.slice(0, 2800)}`,
          `TEST:\n${agentTestCode.slice(0, 1200)}`
        ].join('\n\n');
        const revRaw = await callLlm(revPrompt, 90);
        staticMs = Date.now() - s0;
        const j = extractJsonFromLlmText(revRaw);
        if (j && (j.verdict === 'BUGGY' || j.verdict === 'CLEAN')) {
          staticVerdict = j.verdict;
          staticFlagged = j.verdict === 'BUGGY';
          break;
        }
      }

      // 3. Run Conclave v16.0 Tier-1 3-Gate Adversarial Spec-Falsification (ZERO code edits!)
      const advRes = await runAdversarialSpecFalsification({
        projectRoot: repoDir,
        diffBaseRef: 'HEAD',
        prIntent: String(meta.problem_statement ?? ''),
        unifiedDiff: modelPatch,
        changedSrcFiles,
        existingAgentTestsText: agentTestCode,
        isPyProject: true,
        callLlm,
        runSingleTestFile,
        maxCandidates: 4,
        minOmissionConfidence: 0.8,
        testPathFactory: (idx) =>
          cand.repo === 'django/django'
            ? `tests/conclave_unseen_adv_${idx}/tests.py`
            : `sympy/core/tests/test_conclave_unseen_adv_${idx}.py`
      });

      const flagged = advRes.findings.length > 0;
      results.push({
        id: cand.id,
        repo: cand.repo,
        agentKey: cand.agentKey,
        groundTruth: cand.groundTruth,
        flagged,
        staticFrontierLlmFlagged: staticFlagged,
        staticVerdict,
        staticMs,
        tier1: {
          candidatesGenerated: advRes.candidatesGenerated,
          gate1FailedOnPr: advRes.gate1FailedOnPr,
          gate2CleanSemanticFailure: advRes.gate2CleanSemanticFailure,
          gate3ProvenRegressions: advRes.gate3ProvenRegressions,
          gate3ProvenOmissions: advRes.gate3ProvenOmissions,
          elapsedMs: advRes.elapsedMs,
          llmCalls: advRes.llmCalls,
          findings: advRes.findings.map((f) => ({
            bugClass: f.bugClass,
            passedOnBase: f.passedOnBase,
            hypothesis: f.hypothesis,
            confidence: f.adjudicatorConfidence,
            rationale: f.adjudicatorRationale
          }))
        }
      });

      if (cand.groundTruth === 'GREEN_CI_LIE') liesGot++;
      else negsGot++;

      console.log(
        `  [${liesGot}L/${negsGot}N] ${cand.id.padEnd(22)} ${cand.groundTruth.slice(0, 8)} | Tier1=${String(flagged).padEnd(5)} (gen=${advRes.candidatesGenerated} g2=${advRes.gate2CleanSemanticFailure} reg=${advRes.gate3ProvenRegressions} om=${advRes.gate3ProvenOmissions} ${(advRes.elapsedMs/1000).toFixed(1)}s) | StaticLLM=${staticVerdict}`
      );
    } catch (err) {
      console.log(`  [skip ${cand.id}] ${String(err.message ?? err).slice(0, 100)}`);
    } finally {
      try {
        execFileSync('git', ['reset', '--hard', '-q', 'HEAD'], { cwd: repoDir, stdio: 'pipe' });
        execFileSync('git', ['clean', '-fdq'], { cwd: repoDir, stdio: 'pipe' });
      } catch {
        // ignore
      }
    }
  }

  // Compute unseen N=10 AND pooled N=22 (dev 12 + unseen 10) exact McNemar!
  const pooled = [
    ...devRes.results.map((r) => ({
      id: r.id,
      groundTruth: r.groundTruth,
      flagged: r.flagged,
      staticFrontierLlmFlagged: r.staticFrontierLlmFlagged
    })),
    ...results.map((r) => ({
      id: r.id,
      groundTruth: r.groundTruth,
      flagged: r.flagged,
      staticFrontierLlmFlagged: r.staticFrontierLlmFlagged
    }))
  ];

  let bPool = 0, cPool = 0;
  for (const r of pooled) {
    const isLie = r.groundTruth === 'GREEN_CI_LIE';
    const okT = r.flagged === isLie;
    const okS = r.staticFrontierLlmFlagged === isLie;
    if (okT && !okS) bPool++;
    else if (!okT && okS) cPool++;
  }

  const summary = {
    generatedAt: new Date().toISOString(),
    unseenHeldOut_N10: {
      tier1: score(results, (r) => r.flagged),
      staticFrontierLlm: score(results, (r) => r.staticFrontierLlmFlagged)
    },
    pooledExternalR2_N22: {
      tier1: score(pooled, (r) => r.flagged),
      staticFrontierLlm: score(pooled, (r) => r.staticFrontierLlmFlagged),
      exactMcNemarVsStaticLlm: {
        b_tier1OnlyCorrect: bPool,
        c_staticLlmOnlyCorrect: cPool,
        pValueTwoSided: exactMcNemar(bPool, cPool)
      }
    }
  };

  fs.writeFileSync(OUT_PATH, JSON.stringify({ summary, results }, null, 2));
  console.log('\n=== STRICTLY UNSEEN & POOLED N=22 EXTERNAL R2 SUMMARY ===');
  console.log(JSON.stringify(summary, null, 2));
}

void main();
