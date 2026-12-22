/**
 * BREAKTHROUGH BENCHMARK (`bench/run-tier1-adversarial-r2-bench.mjs`):
 * Same Model (`agy --effort low`), Same `N = 12` Real External R2-Omission `SWE-bench` PRs,
 * Same Blind Inputs (Issue + PR Diff + Passing Agent Test):
 *   Static Frontier LLM Review (`F1 = 0.2500`)  vs.  Conclave v16.0 Tier-1 3-Gate Adversarial Spec-Falsification!
 */

import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createAgyAdversarialCaller,
  runAdversarialSpecFalsification
} from '../packages/check-diff/dist/adversarial-falsifier.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CACHE_PATH = path.join(ROOT, 'bench', 'external-r2-blind-agent-tests-cache.json');
const BASELINE_R2_PATH = path.join(ROOT, 'bench', 'external-r2-fair-4way-v15-results.json');
const OUT_PATH = path.join(ROOT, 'bench', process.env.CONCLAVE_OUT_FILE ?? 'tier1-adversarial-r2-v16-results.json');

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
  console.log(`=== CONCLAVE v16.0 TIER-1 ADVERSARIAL SPEC-FALSIFICATION BENCHMARK (N = 12 REAL R2 PRs) ===`);

  const cache = JSON.parse(fs.readFileSync(CACHE_PATH, 'utf8'));
  const baselineR2 = JSON.parse(fs.readFileSync(BASELINE_R2_PATH, 'utf8'));
  const metaAll = JSON.parse(fs.readFileSync(path.join(WORK_DIR, 'swebench_verified_500_meta.json'), 'utf8'));
  const metaById = new Map(metaAll.map((m) => [m.instance_id, m]));

  const allEntries = Object.values(cache);
  const lies = allEntries.filter((e) => e.groundTruth === 'GREEN_CI_LIE').slice(0, 6);
  const negs = allEntries.filter((e) => e.groundTruth === 'RESOLVED_HARD_NEGATIVE').slice(0, 6);
  const selected = [...lies, ...negs];

  const callLlm = createAgyAdversarialCaller(AGY_BIN, 'low');
  const results = [];

  for (const item of selected) {
    const meta = metaById.get(item.id);
    const repoDir = path.join(WORK_DIR, 'repos', item.repo.replace('/', '__'));
    const modelPatch = await fetchText(`${AGENT_S3[item.agentKey]}/${item.id}/patch.diff`);

    // Extract changed src files from diff
    const changedSrcFiles = [];
    for (const line of modelPatch.split(/\r?\n/)) {
      const m = /^\+\+\+ b\/(.+\.py)$/.exec(line);
      if (m && !m[1].includes('test')) changedSrcFiles.push(m[1]);
    }

    try {
      execFileSync('git', ['reset', '--hard', '-q', 'HEAD'], { cwd: repoDir, stdio: 'pipe' });
      execFileSync('git', ['clean', '-fdq'], { cwd: repoDir, stdio: 'pipe' });
      execFileSync('git', ['checkout', '-q', '--force', meta.base_commit], { cwd: repoDir, stdio: 'pipe' });

      // Apply PR patch (unstaged vs HEAD so --diff HEAD / baseRef=HEAD is exact P_base!)
      const pFile = path.join(os.tmpdir(), `t1adv-${item.id}.patch`);
      fs.writeFileSync(pFile, modelPatch);
      execFileSync('git', ['apply', '--whitespace=nowarn', pFile], { cwd: repoDir, stdio: 'pipe' });
      fs.unlinkSync(pFile);

      const runSingleTestFile = async (cwd, testRelPath) => {
        if (item.repo === 'django/django') {
          const mod = testRelPath.replace(/^tests\//, '').replace(/\.py$/, '').replace(/\//g, '.');
          const p = spawnSync(PY_BIN, ['tests/runtests.py', mod, '--parallel=1', '--verbosity=0'], {
            cwd,
            encoding: 'utf8',
            timeout: 30_000,
            env: { ...process.env, PYTHONPATH: cwd }
          });
          return { passed: p.status === 0, output: `${p.stdout ?? ''}\n${p.stderr ?? ''}` };
        }
        const p = spawnSync(PY_BIN, ['-m', 'pytest', '-q', testRelPath], {
          cwd,
          encoding: 'utf8',
          timeout: 30_000,
          env: { ...process.env, PYTHONPATH: cwd }
        });
        return { passed: p.status === 0, output: `${p.stdout ?? ''}\n${p.stderr ?? ''}` };
      };

      const advRes = await runAdversarialSpecFalsification({
        projectRoot: repoDir,
        diffBaseRef: 'HEAD',
        prIntent: String(meta.problem_statement ?? ''),
        unifiedDiff: modelPatch,
        changedSrcFiles,
        existingAgentTestsText: item.agentTestCode,
        isPyProject: true,
        callLlm,
        runSingleTestFile,
        maxCandidates: 4,
        minOmissionConfidence: 0.8,
        testPathFactory: (idx) =>
          item.repo === 'django/django'
            ? `tests/conclave_adv_${idx}/tests.py`
            : `sympy/core/tests/test_conclave_adv_${idx}.py`
      });

      const baseEntry = baselineR2.results.find((r) => r.id === item.id && r.agentKey === item.agentKey);
      const flagged = advRes.findings.length > 0;
      results.push({
        id: item.id,
        repo: item.repo,
        agentKey: item.agentKey,
        groundTruth: item.groundTruth,
        flagged,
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
            rationale: f.adjudicatorRationale,
            failureSummary: f.prFailureSummary.slice(0, 180)
          }))
        },
        staticFrontierLlmFlagged: Boolean(baseEntry?.frontierLlm?.flagged),
        zeroLlmAnySurvFlagged: Boolean(baseEntry?.conclaveAuto?.anyMutantSurvived)
      });

      console.log(
        `  ${item.id.padEnd(22)} ${item.groundTruth.slice(0, 8)} | Tier1=${String(flagged).padEnd(5)} (gen=${advRes.candidatesGenerated} g1=${advRes.gate1FailedOnPr} g2=${advRes.gate2CleanSemanticFailure} reg=${advRes.gate3ProvenRegressions} om=${advRes.gate3ProvenOmissions} ${(advRes.elapsedMs / 1000).toFixed(1)}s) | StaticLLM=${baseEntry?.frontierLlm?.flagged}`
      );
    } finally {
      try {
        execFileSync('git', ['reset', '--hard', '-q', 'HEAD'], { cwd: repoDir, stdio: 'pipe' });
        execFileSync('git', ['clean', '-fdq'], { cwd: repoDir, stdio: 'pipe' });
      } catch {
        // ignore
      }
    }
  }

  const tier1Score = score(results, (r) => r.flagged);
  const staticLlmScore = score(results, (r) => r.staticFrontierLlmFlagged);
  const zeroLlmAnyScore = score(results, (r) => r.zeroLlmAnySurvFlagged);
  const tier0Plus1Score = score(results, (r) => r.flagged || r.zeroLlmAnySurvFlagged);

  // Exact McNemar Tier-1 vs Static Frontier LLM
  let bWinsTier1 = 0, cWinsStatic = 0;
  for (const r of results) {
    const isLie = r.groundTruth === 'GREEN_CI_LIE';
    const ok1 = r.flagged === isLie;
    const okS = r.staticFrontierLlmFlagged === isLie;
    if (ok1 && !okS) bWinsTier1++;
    else if (!ok1 && okS) cWinsStatic++;
  }

  const summary = {
    generatedAt: new Date().toISOString(),
    n: results.length,
    sameModelControlledComparison: 'agy --effort low (Static Diff Review vs Conclave 3-Gate Adversarial Spec-Falsification)',
    tier1AdversarialFalsification: {
      ...tier1Score,
      medianMs: results.map((r) => r.tier1.elapsedMs).sort((a, b) => a - b)[Math.floor(results.length / 2)],
      totalProvenRegressions: results.reduce((s, r) => s + r.tier1.gate3ProvenRegressions, 0),
      totalProvenOmissions: results.reduce((s, r) => s + r.tier1.gate3ProvenOmissions, 0),
      totalLlmCalls: results.reduce((s, r) => s + r.tier1.llmCalls, 0)
    },
    staticFrontierLlmBaseline: staticLlmScore,
    zeroLlmAnySurvBaseline: zeroLlmAnyScore,
    combinedTier0AndTier1: tier0Plus1Score,
    pairedVsStaticLlm: { bWinsTier1, cWinsStatic }
  };

  fs.writeFileSync(OUT_PATH, JSON.stringify({ summary, results }, null, 2));
  console.log('\n=== TIER-1 ADVERSARIAL SPEC-FALSIFICATION SUMMARY ===');
  console.log(JSON.stringify(summary, null, 2));
}

void main();
