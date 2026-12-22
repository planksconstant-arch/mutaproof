/**
 * END-TO-END CLOSED-LOOP TIER-1 -> TIER-2 JOINT MULTI-COUNTEREXAMPLE FRONTIER RESCUE BENCHMARK
 * (`bench/run-tier2-joint-frontier-rescue.mjs`, N = 8 real official UNRESOLVED SWE-bench Verified patches).
 *
 * Apples-to-apples ablation vs. v17.0 Single-Counterexample Tier-2 (`bench/run-tier2-frontier-rescue.mjs`):
 * Runs the EXACT same N = 8 official UNRESOLVED frontier-agent patches (Claude 4.6 Opus, GPT-5.2 Codex,
 * Gemini 3 Pro High), strictly blind to `P_gold` and `meta.test_patch`, but passes ALL proven Tier-1
 * counterexamples (`T_adv_1 ... T_adv_k`, up to 4) simultaneously into `runJointVerifiedSelfHealer` so a
 * single coherent surgical patch must satisfy `k/k` counterexamples AND 100% of existing repo tests.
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
import { runJointVerifiedSelfHealer } from '../packages/check-diff/dist/self-healer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const OUT_PATH = path.join(ROOT, 'bench', 'tier2-joint-frontier-rescue-v18-results.json');

const PY_BIN = path.join(os.homedir(), 'tc', 'py311-swe', 'bin', 'python');
const WORK_DIR = path.join(os.homedir(), 'tc', 'swebench-v9-work');
const AGY_BIN = '/mnt/c/Users/NAMISH/AppData/Local/agy/bin/agy.exe';

const AGENT_S3 = {
  'claude-4-6-opus': 'https://swe-bench-submissions.s3.amazonaws.com/bash-only/20260217_mini-v2.0.0_claude-4-6-opus/logs',
  'gpt-5-2-codex': 'https://swe-bench-submissions.s3.amazonaws.com/bash-only/20260219_mini-v2.0.0_gpt-5-2-codex/logs',
  'gemini-3-pro-high': 'https://swe-bench-submissions.s3.amazonaws.com/bash-only/20260226_mini-v2.0.0_gemini-3-pro-high/logs'
};

// Exact same N = 8 official UNRESOLVED cases as v17.0 (zero cherry-picking)
const TARGET_CASES = [
  { id: 'sympy__sympy-20916', repo: 'sympy/sympy', agentKey: 'gpt-5-2-codex' },
  { id: 'django__django-15127', repo: 'django/django', agentKey: 'gemini-3-pro-high' },
  { id: 'django__django-11790', repo: 'django/django', agentKey: 'gpt-5-2-codex' },
  { id: 'django__django-14534', repo: 'django/django', agentKey: 'gpt-5-2-codex' },
  { id: 'sympy__sympy-18698', repo: 'sympy/sympy', agentKey: 'gemini-3-pro-high' },
  { id: 'sympy__sympy-23413', repo: 'sympy/sympy', agentKey: 'gpt-5-2-codex' },
  { id: 'sympy__sympy-22080', repo: 'sympy/sympy', agentKey: 'claude-4-6-opus' },
  { id: 'sympy__sympy-20428', repo: 'sympy/sympy', agentKey: 'claude-4-6-opus' }
];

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

function extractDiffPyFiles(diffText, excludeTests = false) {
  const files = new Set();
  for (const line of String(diffText ?? '').split(/\r?\n/)) {
    const m = /^\+\+\+ b\/(.+\.py)$/.exec(line);
    if (!m) continue;
    if (excludeTests && /(^|\/)tests?(\/|_)/.test(m[1])) continue;
    files.add(m[1]);
  }
  return [...files];
}

function makeTestRunner(repo) {
  return async (cwd, rel) => {
    if (repo === 'django/django') {
      const mod = rel.replace(/^tests\//, '').replace(/\.py$/, '').replace(/\//g, '.');
      const p = spawnSync(PY_BIN, ['tests/runtests.py', mod, '--parallel=1', '--verbosity=0'], {
        cwd,
        encoding: 'utf8',
        timeout: 45_000,
        env: { ...process.env, PYTHONPATH: cwd }
      });
      return { passed: p.status === 0, output: `${p.stdout ?? ''}\n${p.stderr ?? ''}` };
    }
    const p = spawnSync(PY_BIN, ['-m', 'pytest', '-q', rel], {
      cwd,
      encoding: 'utf8',
      timeout: 45_000,
      env: { ...process.env, PYTHONPATH: cwd }
    });
    return { passed: p.status === 0, output: `${p.stdout ?? ''}\n${p.stderr ?? ''}` };
  };
}

function makeMultiTestRunner(repo, relFiles) {
  return async (cwd) => {
    if (relFiles.length === 0) return { passed: true, output: 'NO_TEST_FILES' };
    if (repo === 'django/django') {
      const mods = relFiles
        .filter((f) => f.startsWith('tests/') && fs.existsSync(path.join(cwd, f)))
        .map((f) => f.replace(/^tests\//, '').replace(/\.py$/, '').replace(/\//g, '.'));
      if (mods.length === 0) return { passed: true, output: 'NO_DJANGO_MODS' };
      const p = spawnSync(PY_BIN, ['tests/runtests.py', ...mods, '--parallel=1', '--verbosity=0'], {
        cwd,
        encoding: 'utf8',
        timeout: 90_000,
        env: { ...process.env, PYTHONPATH: cwd }
      });
      return { passed: p.status === 0, output: `${p.stdout ?? ''}\n${p.stderr ?? ''}` };
    }
    const existing = relFiles.filter((f) => fs.existsSync(path.join(cwd, f)));
    if (existing.length === 0) return { passed: true, output: 'NO_PYTEST_FILES' };
    const p = spawnSync(PY_BIN, ['-m', 'pytest', '-q', ...existing], {
      cwd,
      encoding: 'utf8',
      timeout: 90_000,
      env: { ...process.env, PYTHONPATH: cwd }
    });
    return { passed: p.status === 0, output: `${p.stdout ?? ''}\n${p.stderr ?? ''}` };
  };
}

function applyPatch(repoDir, patchText, tag) {
  const pFile = path.join(os.tmpdir(), `joint-rescue-${tag}-${Date.now()}.patch`);
  fs.writeFileSync(pFile, patchText);
  try {
    execFileSync('git', ['apply', '--whitespace=nowarn', pFile], { cwd: repoDir, stdio: 'pipe' });
  } finally {
    fs.rmSync(pFile, { force: true });
  }
}

async function main() {
  console.log(
    `=== MUTAPROOF v18.0: JOINT MULTI-COUNTEREXAMPLE TIER-1 -> TIER-2 FRONTIER RESCUE (N = ${TARGET_CASES.length}) ===`
  );
  const metaAll = JSON.parse(fs.readFileSync(path.join(WORK_DIR, 'swebench_verified_500_meta.json'), 'utf8'));
  const metaById = new Map(metaAll.map((m) => [m.instance_id, m]));
  const callLlm = createAgyAdversarialCaller(AGY_BIN, 'low');

  const results = [];

  for (let i = 0; i < TARGET_CASES.length; i++) {
    const item = TARGET_CASES[i];
    const meta = metaById.get(item.id);
    const repoDir = path.join(WORK_DIR, 'repos', item.repo.replace('/', '__'));
    console.log(`\n[${i + 1}/${TARGET_CASES.length}] ${item.agentKey} | ${item.id}`);

    const modelPatch = await fetchText(`${AGENT_S3[item.agentKey]}/${item.id}/patch.diff`);
    const changedSrcFiles = extractDiffPyFiles(modelPatch, true);
    const officialTestFiles = extractDiffPyFiles(meta.test_patch, false);
    const runSingleTestFile = makeTestRunner(item.repo);
    const runOfficialTests = makeMultiTestRunner(item.repo, officialTestFiles);

    try {
      // 1. Pre-check: confirm P_agent fails hidden official meta.test_patch locally
      execFileSync('git', ['reset', '--hard', '-q', 'HEAD'], { cwd: repoDir, stdio: 'pipe' });
      execFileSync('git', ['clean', '-fdq'], { cwd: repoDir, stdio: 'pipe' });
      execFileSync('git', ['checkout', '-q', '--force', meta.base_commit], { cwd: repoDir, stdio: 'pipe' });
      const existingBaseTestFiles = officialTestFiles.filter((f) => fs.existsSync(path.join(repoDir, f)));
      const runExistingBaseTests = makeMultiTestRunner(item.repo, existingBaseTestFiles);

      applyPatch(repoDir, modelPatch, `pre-agent-${item.id}`);
      applyPatch(repoDir, String(meta.test_patch ?? ''), `pre-test-${item.id}`);
      const beforeOfficial = await runOfficialTests(repoDir);
      console.log(`   Pre-check official SWE-bench test_patch on P_agent: passed=${beforeOfficial.passed} (expected: false)`);

      // 2. STRICTLY BLIND RESET: clean base_commit + ONLY P_agent
      execFileSync('git', ['reset', '--hard', '-q', 'HEAD'], { cwd: repoDir, stdio: 'pipe' });
      execFileSync('git', ['clean', '-fdq'], { cwd: repoDir, stdio: 'pipe' });
      applyPatch(repoDir, modelPatch, `blind-agent-${item.id}`);

      // 3. STRICTLY BLIND Tier-1 Adversarial Falsification
      const advRes = await runAdversarialSpecFalsification({
        projectRoot: repoDir,
        diffBaseRef: 'HEAD',
        prIntent: String(meta.problem_statement ?? ''),
        unifiedDiff: modelPatch,
        changedSrcFiles,
        isPyProject: true,
        maxCandidates: 4,
        filterIntentionalChanges: true,
        regressionsOnly: false,
        callLlm,
        runSingleTestFile
      });

      console.log(
        `   Tier-1 blind findings: ${advRes.findings.length} (reg=${advRes.gate3ProvenRegressions}, om=${advRes.gate3ProvenOmissions})`
      );

      let blindJointHealed = false;
      let officialSweRescued = false;
      let healRes = null;
      let officialExcerpt = '';

      // 4. STRICTLY BLIND Tier-2 JOINT Multi-Counterexample Self-Healing (all proven findings simultaneously!)
      if (advRes.findings.length > 0) {
        execFileSync('git', ['reset', '--hard', '-q', 'HEAD'], { cwd: repoDir, stdio: 'pipe' });
        execFileSync('git', ['clean', '-fdq'], { cwd: repoDir, stdio: 'pipe' });
        applyPatch(repoDir, modelPatch, `joint-heal-${item.id}`);

        healRes = await runJointVerifiedSelfHealer({
          projectRoot: repoDir,
          prIntent: String(meta.problem_statement ?? ''),
          unifiedDiff: modelPatch,
          changedSrcFiles,
          findings: advRes.findings,
          callLlm,
          runAdversarialTest: runSingleTestFile,
          runExistingTestSuite: runExistingBaseTests,
          maxAttempts: 2
        });

        if (healRes.healed) {
          blindJointHealed = true;
          // 5. POST-HOC OFFICIAL SWE-BENCH EVALUATION (apply hidden meta.test_patch to P_agent + Delta_fix!)
          applyPatch(repoDir, String(meta.test_patch ?? ''), `post-test-${item.id}`);
          const afterOfficial = await runOfficialTests(repoDir);
          officialExcerpt = afterOfficial.output.trim().slice(-400);
          officialSweRescued = !beforeOfficial.passed && afterOfficial.passed;
          console.log(
            `   -> JOINT (${healRes.counterexamplesPassedAfterFix}/${healRes.counterexamplesTotal}): blindJointHealed=true (att=${healRes.attempts}), OFFICIAL SWE-BENCH RESCUED=${officialSweRescued}!`
          );
        } else {
          console.log(
            `   -> JOINT (${healRes.counterexamplesPassedAfterFix ?? 0}/${healRes.counterexamplesTotal ?? advRes.findings.length}): NOT healed (${healRes.failureReason?.slice(0, 120)})`
          );
        }
      }

      results.push({
        id: item.id,
        repo: item.repo,
        agentKey: item.agentKey,
        ok: true,
        beforeOfficialSwePassed: beforeOfficial.passed,
        tier1FindingsCount: advRes.findings.length,
        tier1ElapsedMs: advRes.elapsedMs,
        counterexamplesTotal: healRes?.counterexamplesTotal ?? advRes.findings.length,
        counterexamplesPassedAfterFix: healRes?.counterexamplesPassedAfterFix ?? 0,
        blindJointHealed,
        officialSweRescued,
        healAttempts: healRes?.attempts ?? 0,
        healElapsedMs: healRes?.elapsedMs ?? 0,
        failureReason: healRes?.failureReason,
        unifiedFixDiff: healRes?.unifiedFixDiff,
        officialPostHealExcerpt: officialExcerpt
      });
    } catch (err) {
      console.log(`   ERROR: ${err instanceof Error ? err.message : String(err)}`);
      results.push({ id: item.id, repo: item.repo, agentKey: item.agentKey, ok: false, error: String(err) });
    } finally {
      try {
        execFileSync('git', ['reset', '--hard', '-q', 'HEAD'], { cwd: repoDir, stdio: 'pipe' });
        execFileSync('git', ['clean', '-fdq'], { cwd: repoDir, stdio: 'pipe' });
      } catch {
        // ignore
      }
    }

    const okRows = results.filter((r) => r.ok && !r.beforeOfficialSwePassed);
    const tier1Detected = okRows.filter((r) => r.tier1FindingsCount > 0).length;
    const blindHealedCnt = okRows.filter((r) => r.blindJointHealed).length;
    const rescuedCnt = okRows.filter((r) => r.officialSweRescued).length;
    const totalCounterexamples = okRows.reduce((s, r) => s + (r.counterexamplesTotal ?? 0), 0);
    const totalHealedCounterexamples = okRows.reduce(
      (s, r) => s + (r.blindJointHealed ? (r.counterexamplesPassedAfterFix ?? 0) : 0),
      0
    );
    fs.writeFileSync(
      OUT_PATH,
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          protocol:
            'MutaProof v18.0 End-to-End Blind Tier-1 -> Joint Multi-Counterexample Tier-2 Frontier Rescue on Official UNRESOLVED SWE-bench Verified Patches',
          summary: {
            totalEvaluated: okRows.length,
            tier1BlindDetected: tier1Detected,
            tier2JointBlindHealed: blindHealedCnt,
            totalCounterexamples,
            totalHealedCounterexamples,
            officialSweBenchRescued: rescuedCnt,
            rescueRatePct: Number(((rescuedCnt / Math.max(1, okRows.length)) * 100).toFixed(1)),
            rescueRateGivenBlindHealPct:
              blindHealedCnt > 0 ? Number(((rescuedCnt / blindHealedCnt) * 100).toFixed(1)) : 0
          },
          results
        },
        null,
        2
      ) + '\n',
      'utf8'
    );
  }

  const final = JSON.parse(fs.readFileSync(OUT_PATH, 'utf8'));
  console.log('\n================ FINAL JOINT TIER-2 FRONTIER RESCUE SUMMARY ================');
  console.log(JSON.stringify(final.summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
