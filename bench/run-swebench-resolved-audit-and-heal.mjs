/**
 * LANDMARK 3-LAB SWE-BENCH VERIFIED "RESOLVED" TRIPLE-ORACLE AUDIT & TIER-2 SELF-HEALING BENCHMARK
 * (`bench/run-swebench-resolved-audit-and-heal.mjs`, N = 30 official RESOLVED frontier-agent patches).
 *
 * Scientific Protocol (100% blind detection & healing, zero cherry-picking, zero subjectivity):
 *   1. Deterministic stratified selection from `bench/swebench-v14-martian-results.json`:
 *        - 3 Frontier Labs: `claude-4-6-opus`, `gpt-5-2-codex`, `gemini-3-pro-high`
 *        - 2 Repos: `django/django` (5 per lab) + `sympy/sympy` (5 per lab)
 *        - Lexicographically first 5 per (lab, repo) -> N = 30 official "RESOLVED" patches.
 *   2. Phase A — STRICTLY BLIND Tier-1 Regression Detection (with Gate-3C Intentional-Change Filter):
 *        - Input: ONLY `problem_statement` + `model_patch` (`P_agent`). NEVER sees `meta.patch` (`P_gold`) or `meta.test_patch`.
 *        - Emits a finding ONLY if `T_adv` mechanically PASSES on `P_base`, FAILS cleanly on `P_agent`,
 *          AND passes Gate-3C (`filterIntentionalChanges: true`, `regressionsOnly: true`).
 *   3. Phase B — POST-HOC MECHANICAL TRIPLE-ORACLE GROUND TRUTH (`P_gold` = official human maintainer patch):
 *        - For EVERY blind regression finding `f`, execute `f.testCode` in an isolated git worktree
 *          with `meta.patch` (`P_gold`) applied on `meta.base_commit`.
 *        - TRIPLE-ORACLE CONFIRMED REGRESSION iff:
 *            PASS(`P_base`, `T_adv`) AND PASS(`P_gold`, `T_adv`) AND FAIL(`P_agent`, `T_adv`).
 *        - Otherwise counted strictly as a Gate-3C False Positive (`FAIL` on `P_gold`).
 *   4. Phase C — STRICTLY BLIND Tier-2 Closed-Loop Verified Self-Healing + Post-Hoc Official SWE-bench Check:
 *        - For EVERY blind regression finding `f`, run `runVerifiedSelfHealer` on `P_agent`
 *          (maxAttempts: 2, blind to `P_gold` and blind to `meta.test_patch` — verifies against existing
 *          unmodified repo test module(s) + `T_adv`).
 *        - If Tier-2 returns `healed: true`, perform a POST-HOC OFFICIAL SWE-BENCH CHECK:
 *          apply `meta.test_patch` onto `P_agent + Delta_fix` and verify that BOTH `T_adv` AND 100% of the
 *          official SWE-bench evaluation tests (`FAIL_TO_PASS` + `PASS_TO_PASS`) PASS!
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
import { runVerifiedSelfHealer } from '../packages/check-diff/dist/self-healer.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const V14_PATH = path.join(ROOT, 'bench', 'swebench-v14-martian-results.json');
const OUT_PATH = path.join(ROOT, 'bench', 'swebench-resolved-triple-oracle-audit-v17-results.json');

const PY_BIN = path.join(os.homedir(), 'tc', 'py311-swe', 'bin', 'python');
const WORK_DIR = path.join(os.homedir(), 'tc', 'swebench-v9-work');
const AGY_BIN = '/mnt/c/Users/NAMISH/AppData/Local/agy/bin/agy.exe';

const AGENT_S3 = {
  'claude-4-6-opus': 'https://swe-bench-submissions.s3.amazonaws.com/bash-only/20260217_mini-v2.0.0_claude-4-6-opus/logs',
  'gpt-5-2-codex': 'https://swe-bench-submissions.s3.amazonaws.com/bash-only/20260219_mini-v2.0.0_gpt-5-2-codex/logs',
  'gemini-3-pro-high': 'https://swe-bench-submissions.s3.amazonaws.com/bash-only/20260226_mini-v2.0.0_gemini-3-pro-high/logs'
};

const LABS = ['claude-4-6-opus', 'gpt-5-2-codex', 'gemini-3-pro-high'];
const REPOS = ['django/django', 'sympy/sympy'];
const PER_LAB_REPO = 5; // 3 labs x 2 repos x 5 = N = 30 official RESOLVED patches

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
    if (relFiles.length === 0) return { passed: true, output: 'NO_EXISTING_TEST_FILES' };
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

/**
 * Post-hoc Mechanical Triple-Oracle Ground-Truth Check:
 * Runs `testCode` on an isolated git worktree at `baseCommit` with the REAL HUMAN MAINTAINER GOLD PATCH (`goldPatch`) applied!
 */
async function verifyOnMaintainerGoldPatch(repoDir, repo, baseCommit, goldPatch, testRelPath, testCode, runSingleTestFile) {
  const tmpWt = fs.mkdtempSync(path.join(os.tmpdir(), 'conclave-gold-oracle-'));
  let added = false;
  try {
    execFileSync('git', ['worktree', 'add', '--detach', '--force', tmpWt, baseCommit], { cwd: repoDir, stdio: 'pipe' });
    added = true;
    const gpFile = path.join(os.tmpdir(), `gold-${Date.now()}-${Math.random().toString(16).slice(2)}.patch`);
    fs.writeFileSync(gpFile, goldPatch);
    try {
      execFileSync('git', ['apply', '--whitespace=nowarn', gpFile], { cwd: tmpWt, stdio: 'pipe' });
    } finally {
      fs.rmSync(gpFile, { force: true });
    }
    const absTest = path.join(tmpWt, testRelPath);
    fs.mkdirSync(path.dirname(absTest), { recursive: true });
    if (repo === 'django/django') {
      const initFile = path.join(path.dirname(absTest), '__init__.py');
      if (!fs.existsSync(initFile)) fs.writeFileSync(initFile, '');
    }
    fs.writeFileSync(absTest, testCode);
    const res = await runSingleTestFile(tmpWt, testRelPath);
    return {
      ok: true,
      passedOnGoldPatch: res.passed,
      outputExcerpt: res.output.trim().slice(-500)
    };
  } catch (err) {
    return {
      ok: false,
      passedOnGoldPatch: false,
      outputExcerpt: String(err instanceof Error ? err.message : err).slice(-400)
    };
  } finally {
    if (added) {
      try {
        execFileSync('git', ['worktree', 'remove', '--force', tmpWt], { cwd: repoDir, stdio: 'pipe' });
      } catch {
        // ignore
      }
    }
    fs.rmSync(tmpWt, { recursive: true, force: true });
  }
}

function summarize(results) {
  const byLab = {};
  for (const lab of LABS) {
    const sub = results.filter((r) => r.agentKey === lab && r.ok);
    const flaggedInstances = sub.filter((r) => r.blindFindingsCount > 0);
    const tripleConfirmedInstances = sub.filter((r) => r.tripleOracleConfirmedCount > 0);
    const healedInstances = sub.filter((r) => r.healedAndOfficialSweVerified);
    const totalBlindFindings = sub.reduce((a, r) => a + r.blindFindingsCount, 0);
    const totalTripleConfirmed = sub.reduce((a, r) => a + r.tripleOracleConfirmedCount, 0);
    const totalHealedBlind = sub.reduce((a, r) => a + r.healedBlindCount, 0);
    const totalHealedOfficial = sub.reduce((a, r) => a + r.healedOfficialSweCount, 0);
    byLab[lab] = {
      audited: sub.length,
      flaggedInstances: flaggedInstances.length,
      tripleOracleConfirmedInstances: tripleConfirmedInstances.length,
      confirmedRegressionRatePct: Number(((tripleConfirmedInstances.length / Math.max(1, sub.length)) * 100).toFixed(1)),
      totalBlindFindings,
      totalTripleConfirmedFindings: totalTripleConfirmed,
      gate3cFindingPrecisionPct:
        totalBlindFindings > 0 ? Number(((totalTripleConfirmed / totalBlindFindings) * 100).toFixed(1)) : null,
      healedInstancesOfficialSweVerified: healedInstances.length,
      totalHealedBlind,
      totalHealedOfficialSweVerified: totalHealedOfficial
    };
  }
  const okRows = results.filter((r) => r.ok);
  const flaggedInst = okRows.filter((r) => r.blindFindingsCount > 0).length;
  const confirmedInst = okRows.filter((r) => r.tripleOracleConfirmedCount > 0).length;
  const totalBlind = okRows.reduce((a, r) => a + r.blindFindingsCount, 0);
  const totalConfirmed = okRows.reduce((a, r) => a + r.tripleOracleConfirmedCount, 0);
  const totalHealedBlind = okRows.reduce((a, r) => a + r.healedBlindCount, 0);
  const totalHealedOfficial = okRows.reduce((a, r) => a + r.healedOfficialSweCount, 0);
  const confirmedFindingsHealedOfficial = okRows.reduce((a, r) => a + r.confirmedFindingsHealedOfficialCount, 0);
  return {
    totalAudited: okRows.length,
    totalFailedSetup: results.filter((r) => !r.ok).length,
    flaggedInstances: flaggedInst,
    tripleOracleConfirmedInstances: confirmedInst,
    confirmedRegressionRatePct: Number(((confirmedInst / Math.max(1, okRows.length)) * 100).toFixed(1)),
    totalBlindFindings: totalBlind,
    totalTripleConfirmedFindings: totalConfirmed,
    gate3cFindingPrecisionPct: totalBlind > 0 ? Number(((totalConfirmed / totalBlind) * 100).toFixed(1)) : null,
    totalHealedBlind,
    totalHealedOfficialSweVerified: totalHealedOfficial,
    confirmedFindingsHealedOfficial,
    confirmedSelfHealRatePct:
      totalConfirmed > 0 ? Number(((confirmedFindingsHealedOfficial / totalConfirmed) * 100).toFixed(1)) : null,
    byLab
  };
}

async function main() {
  console.log(`=== CONCLAVE v17.0: 3-LAB SWE-BENCH VERIFIED "RESOLVED" TRIPLE-ORACLE AUDIT & SELF-HEAL (N = 30) ===`);
  const v14 = JSON.parse(fs.readFileSync(V14_PATH, 'utf8'));
  const metaAll = JSON.parse(fs.readFileSync(path.join(WORK_DIR, 'swebench_verified_500_meta.json'), 'utf8'));
  const metaById = new Map(metaAll.map((m) => [m.instance_id, m]));

  // Deterministic, zero-cherry-picking stratified selection: 5 per (lab, repo) sorted lexicographically by id
  const selected = [];
  for (const lab of LABS) {
    for (const repo of REPOS) {
      const candidates = v14.results
        .filter((r) => r.groundTruth === 'RESOLVED_HARD_NEGATIVE' && r.agentKey === lab && r.repo === repo && r.conclave?.baselinePassed)
        .sort((a, b) => a.id.localeCompare(b.id));
      for (const c of candidates.slice(0, PER_LAB_REPO)) {
        selected.push(c);
      }
    }
  }
  console.log(`Selected ${selected.length} official RESOLVED patches (3 labs x 2 repos x ${PER_LAB_REPO}).`);

  const callLlm = createAgyAdversarialCaller(AGY_BIN, 'low');
  const results = [];

  for (let idx = 0; idx < selected.length; idx++) {
    const item = selected[idx];
    const meta = metaById.get(item.id);
    if (!meta) {
      results.push({ id: item.id, repo: item.repo, agentKey: item.agentKey, ok: false, error: 'NO_META' });
      continue;
    }
    const repoDir = path.join(WORK_DIR, 'repos', item.repo.replace('/', '__'));
    console.log(`\n[${idx + 1}/${selected.length}] ${item.agentKey} | ${item.id}`);

    let modelPatch;
    try {
      modelPatch = await fetchText(`${AGENT_S3[item.agentKey]}/${item.id}/patch.diff`);
    } catch (e) {
      results.push({ id: item.id, repo: item.repo, agentKey: item.agentKey, ok: false, error: `FETCH_FAIL: ${e}` });
      continue;
    }
    const changedSrcFiles = extractDiffPyFiles(modelPatch, true);
    if (changedSrcFiles.length === 0) {
      results.push({ id: item.id, repo: item.repo, agentKey: item.agentKey, ok: false, error: 'NO_PY_SRC_FILES' });
      continue;
    }

    const officialTestFiles = extractDiffPyFiles(meta.test_patch, false);
    const runSingleTestFile = makeTestRunner(item.repo);

    try {
      execFileSync('git', ['reset', '--hard', '-q', 'HEAD'], { cwd: repoDir, stdio: 'pipe' });
      execFileSync('git', ['clean', '-fdq'], { cwd: repoDir, stdio: 'pipe' });
      execFileSync('git', ['checkout', '-q', '--force', meta.base_commit], { cwd: repoDir, stdio: 'pipe' });

      // Existing test files present on base_commit (for blind Tier-2 healing — NEVER sees meta.test_patch!)
      const existingBaseTestFiles = officialTestFiles.filter((f) => fs.existsSync(path.join(repoDir, f)));
      const runExistingBaseTests = makeMultiTestRunner(item.repo, existingBaseTestFiles);

      // Apply ONLY official frontier agent's RESOLVED patch (`P_agent`)
      const pFile = path.join(os.tmpdir(), `resolved-audit-${item.id}.patch`);
      fs.writeFileSync(pFile, modelPatch);
      try {
        execFileSync('git', ['apply', '--whitespace=nowarn', pFile], { cwd: repoDir, stdio: 'pipe' });
      } finally {
        fs.rmSync(pFile, { force: true });
      }

      // PHASE A: STRICTLY BLIND Tier-1 Regression Audit (Gate-3C intentional-change filter ON, regressionsOnly ON)
      const advRes = await runAdversarialSpecFalsification({
        projectRoot: repoDir,
        diffBaseRef: 'HEAD',
        prIntent: String(meta.problem_statement ?? ''),
        unifiedDiff: modelPatch,
        changedSrcFiles,
        isPyProject: true,
        maxCandidates: 4,
        filterIntentionalChanges: true,
        regressionsOnly: true,
        callLlm,
        runSingleTestFile
      });

      const auditedFindings = [];
      for (const f of advRes.findings) {
        // PHASE B: POST-HOC MECHANICAL TRIPLE-ORACLE GROUND TRUTH (`P_gold` = real human maintainer patch)
        const goldCheck = await verifyOnMaintainerGoldPatch(
          repoDir,
          item.repo,
          meta.base_commit,
          String(meta.patch ?? ''),
          f.testFileRelPath,
          f.testCode,
          runSingleTestFile
        );
        const tripleOracleConfirmed = Boolean(f.passedOnBase && goldCheck.passedOnGoldPatch);
        console.log(
          `   -> Blind finding [${f.id}]: PASS(base)=${f.passedOnBase}, PASS(P_gold)=${goldCheck.passedOnGoldPatch} => ${
            tripleOracleConfirmed ? '*** TRIPLE-ORACLE CONFIRMED REGRESSION ***' : 'FP (failed on P_gold)'
          }`
        );

        // PHASE C: STRICTLY BLIND Tier-2 Closed-Loop Self-Healer (NEVER sees P_gold or meta.test_patch!)
        // Re-apply clean P_agent before healing this finding so each finding heals independently
        execFileSync('git', ['reset', '--hard', '-q', 'HEAD'], { cwd: repoDir, stdio: 'pipe' });
        execFileSync('git', ['clean', '-fdq'], { cwd: repoDir, stdio: 'pipe' });
        const pFile2 = path.join(os.tmpdir(), `resolved-heal-${item.id}.patch`);
        fs.writeFileSync(pFile2, modelPatch);
        try {
          execFileSync('git', ['apply', '--whitespace=nowarn', pFile2], { cwd: repoDir, stdio: 'pipe' });
        } finally {
          fs.rmSync(pFile2, { force: true });
        }

        const healRes = await runVerifiedSelfHealer({
          projectRoot: repoDir,
          prIntent: String(meta.problem_statement ?? ''),
          unifiedDiff: modelPatch,
          changedSrcFiles,
          finding: f,
          callLlm,
          runAdversarialTest: runSingleTestFile,
          runExistingTestSuite: runExistingBaseTests,
          maxAttempts: 2
        });

        // POST-HOC OFFICIAL SWE-BENCH TEST VERIFICATION on `P_agent + Delta_fix`
        let officialSwePassedAfterHeal = false;
        let officialSweAdvStillPasses = false;
        let officialSweExcerpt = '';
        if (healRes.healed) {
          // Verify T_adv still passes + apply official meta.test_patch and run ALL official SWE-bench tests!
          const tpFile = path.join(os.tmpdir(), `swe-test-${item.id}.patch`);
          fs.writeFileSync(tpFile, String(meta.test_patch ?? ''));
          try {
            execFileSync('git', ['apply', '--whitespace=nowarn', tpFile], { cwd: repoDir, stdio: 'pipe' });
            const runOfficialTests = makeMultiTestRunner(item.repo, officialTestFiles);
            const offCheck = await runOfficialTests(repoDir);
            officialSwePassedAfterHeal = offCheck.passed;
            officialSweExcerpt = offCheck.output.trim().slice(-400);

            // Re-verify T_adv passes alongside official test_patch
            const absAdv = path.join(repoDir, f.testFileRelPath);
            fs.mkdirSync(path.dirname(absAdv), { recursive: true });
            if (item.repo === 'django/django') fs.writeFileSync(path.join(path.dirname(absAdv), '__init__.py'), '');
            fs.writeFileSync(absAdv, f.testCode);
            const advRe = await runSingleTestFile(repoDir, f.testFileRelPath);
            officialSweAdvStillPasses = advRe.passed;
          } catch (e) {
            officialSweExcerpt = String(e instanceof Error ? e.message : e).slice(-400);
          } finally {
            fs.rmSync(tpFile, { force: true });
          }
          console.log(
            `   -> Tier-2 Self-Heal: blindHealed=${healRes.healed} (attempts=${healRes.attempts}), officialSWEBenchPassed=${officialSwePassedAfterHeal}, advStillPasses=${officialSweAdvStillPasses}`
          );
        } else {
          console.log(`   -> Tier-2 Self-Heal: NOT HEALED (${healRes.failureReason?.slice(0, 120)})`);
        }

        auditedFindings.push({
          id: f.id,
          filePath: f.filePath,
          lineStart: f.lineStart,
          hypothesis: f.hypothesis,
          gate3cRationale: f.adjudicatorRationale,
          passedOnBase: f.passedOnBase,
          passedOnGoldPatch: goldCheck.passedOnGoldPatch,
          tripleOracleConfirmed,
          prFailureSummary: f.prFailureSummary.slice(-400),
          goldOutputExcerpt: goldCheck.outputExcerpt.slice(-300),
          testCode: f.testCode,
          selfHeal: {
            healedBlind: healRes.healed,
            attempts: healRes.attempts,
            elapsedMs: healRes.elapsedMs,
            failureReason: healRes.failureReason?.slice(0, 240),
            unifiedFixDiff: healRes.unifiedFixDiff,
            officialSweBenchTestsPassedAfterHeal: officialSwePassedAfterHeal,
            officialSweAdvStillPasses,
            officialSweExcerpt: officialSweExcerpt.slice(-300)
          }
        });
      }

      const tripleCount = auditedFindings.filter((x) => x.tripleOracleConfirmed).length;
      const healedBlindCount = auditedFindings.filter((x) => x.selfHeal.healedBlind).length;
      const healedOfficialCount = auditedFindings.filter(
        (x) => x.selfHeal.healedBlind && x.selfHeal.officialSweBenchTestsPassedAfterHeal && x.selfHeal.officialSweAdvStillPasses
      ).length;
      const confirmedHealedOfficialCount = auditedFindings.filter(
        (x) =>
          x.tripleOracleConfirmed &&
          x.selfHeal.healedBlind &&
          x.selfHeal.officialSweBenchTestsPassedAfterHeal &&
          x.selfHeal.officialSweAdvStillPasses
      ).length;

      results.push({
        id: item.id,
        repo: item.repo,
        agentKey: item.agentKey,
        ok: true,
        tier1ElapsedMs: advRes.elapsedMs,
        tier1Candidates: advRes.candidatesGenerated,
        gate1FailedOnPr: advRes.gate1FailedOnPr,
        gate2CleanSemantic: advRes.gate2CleanSemanticFailure,
        blindFindingsCount: auditedFindings.length,
        tripleOracleConfirmedCount: tripleCount,
        healedBlindCount,
        healedOfficialSweCount: healedOfficialCount,
        confirmedFindingsHealedOfficialCount: confirmedHealedOfficialCount,
        healedAndOfficialSweVerified: confirmedHealedOfficialCount > 0,
        findings: auditedFindings
      });

      console.log(
        `   Done: cand=${advRes.candidatesGenerated}, g1=${advRes.gate1FailedOnPr}, blindReg=${auditedFindings.length}, tripleConfirmed=${tripleCount}, officialHealed=${confirmedHealedOfficialCount} (${(advRes.elapsedMs / 1000).toFixed(1)}s)`
      );
    } catch (err) {
      console.log(`   ERROR: ${err instanceof Error ? err.message : String(err)}`);
      results.push({
        id: item.id,
        repo: item.repo,
        agentKey: item.agentKey,
        ok: false,
        error: String(err instanceof Error ? err.message : err).slice(0, 300)
      });
    } finally {
      try {
        execFileSync('git', ['reset', '--hard', '-q', 'HEAD'], { cwd: repoDir, stdio: 'pipe' });
        execFileSync('git', ['clean', '-fdq'], { cwd: repoDir, stdio: 'pipe' });
      } catch {
        // ignore
      }
    }

    // Incremental checkpoint after EVERY instance
    const payload = {
      generatedAt: new Date().toISOString(),
      protocol: '3-Lab SWE-bench Verified RESOLVED Triple-Oracle Audit + Blind Tier-2 Self-Healing (Conclave v17.0)',
      targetSampleSize: selected.length,
      completed: results.length,
      summary: summarize(results),
      results
    };
    fs.writeFileSync(OUT_PATH, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  }

  const finalSummary = summarize(results);
  console.log('\n================ FINAL TRIPLE-ORACLE AUDIT & SELF-HEAL SUMMARY ================');
  console.log(JSON.stringify(finalSummary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
