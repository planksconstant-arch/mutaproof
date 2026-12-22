/**
 * EXTERNAL REAL-WORLD REGIME R2 BENCHMARK (`bench/run-external-r2-swebench-vs-llm.mjs`):
 * Real Frontier-Agent `SWE-bench Verified` PRs PAIRED WITH Blind Agent-Written Passing Tests That Kill `AMHR`!
 *
 * Directly resolves the #1 ICSE/FSE construct critique ("SWE-bench mini-swe-agent patches omit tests,
 * so reverting them passes old tests by construction"):
 *   1. Selects balanced real 3-lab `SWE-bench Verified` PRs (Green-CI Lies + Resolved Hard Negatives,
 *      deterministic seed=202612) across `django/django` and `sympy/sympy`.
 *   2. For EVERY PR, a blind coding agent (`agy -p`, seeing ONLY `problem_statement` + `model_patch`,
 *      NEVER `meta.test_patch`, NEVER the label, NEVER Conclave) writes a standalone regression test.
 *   3. Keeps ONLY PRs where the blind agent's test FAILS on `P_base` and PASSES on `P_pr` —
 *      mechanically guaranteeing `AMHR` (whole-function revert) is killed on 100% of cases!
 *   4. Runs 3-way apples-to-apples evaluation on that exact external R2 corpus:
 *        (a) Conclave `AMHR-Strict` (`--coverage-mode strict`, Zero-LLM $0.0000)
 *        (b) Conclave `CG-AMHR` (`--coverage-mode auto`, Zero-LLM $0.0000)
 *        (c) Blind Frontier LLM Reviewer (`agy -p` seeing `problem_statement` + `model_patch` + `agent_test`)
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
  process.env.CONCLAVE_EXPECTED_SHA256 ?? 'AD4CC7DA37391FBA5AF680B9AE8994D1D268EAC4D87BD9C8C66AED4A49F34770';
const OUT_PATH = path.join(ROOT, 'bench', process.env.CONCLAVE_OUT_FILE ?? 'external-r2-swebench-vs-llm-v14-results.json');
const CACHE_TESTS_PATH = path.join(ROOT, 'bench', 'external-r2-blind-agent-tests-cache.json');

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

function callAgy(prompt, timeoutSec = 90) {
  const t0 = Date.now();
  const proc = spawnSync(
    AGY_BIN,
    ['-p', prompt, '--output-format', 'text', '--disable-slash-commands', '--print-timeout', `${timeoutSec}s`],
    { encoding: 'utf8', timeout: (timeoutSec + 15) * 1000 }
  );
  return {
    ok: proc.status === 0,
    elapsedMs: Date.now() - t0,
    stdout: String(proc.stdout ?? '').trim(),
    stderr: String(proc.stderr ?? '').trim()
  };
}

function extractPythonCode(text) {
  const m = /```(?:python|py)?\s*\n([\s\S]*?)```/i.exec(text);
  return (m ? m[1] : text).trim();
}

function extractJsonObject(text) {
  const fenced = /```(?:json)?\s*\n([\s\S]*?)```/i.exec(text);
  const body = fenced ? fenced[1].trim() : text.trim();
  const s = body.indexOf('{');
  const e = body.lastIndexOf('}');
  if (s >= 0 && e > s) {
    try {
      return JSON.parse(body.slice(s, e + 1));
    } catch {
      return null;
    }
  }
  return null;
}

function runPyTest(repoDir, repo, testRelPath) {
  if (repo === 'django/django') {
    const mod = testRelPath.replace(/^tests\//, '').replace(/\.py$/, '').replace(/\//g, '.');
    const p = spawnSync(PY_BIN, ['tests/runtests.py', mod, '--parallel=1', '--verbosity=0'], {
      cwd: repoDir,
      encoding: 'utf8',
      timeout: 35_000,
      env: { ...process.env, PYTHONPATH: repoDir }
    });
    return { passed: p.status === 0, output: `${p.stdout ?? ''}\n${p.stderr ?? ''}`.slice(-400) };
  }
  const p = spawnSync(PY_BIN, ['-m', 'pytest', '-q', testRelPath], {
    cwd: repoDir,
    encoding: 'utf8',
    timeout: 35_000,
    env: { ...process.env, PYTHONPATH: repoDir }
  });
  return { passed: p.status === 0, output: `${p.stdout ?? ''}\n${p.stderr ?? ''}`.slice(-400) };
}

function runConclave(repoDir, repo, testRelPath, mode, intent) {
  const testCmd =
    repo === 'django/django'
      ? `${PY_BIN} tests/runtests.py ${testRelPath.replace(/^tests\//, '').replace(/\.py$/, '').replace(/\//g, '.')} --parallel=1 --verbosity=0`
      : `${PY_BIN} -m pytest -q ${testRelPath}`;

  const t0 = Date.now();
  const proc = spawnSync(
    process.execPath,
    [
      BUNDLE_PATH,
      '--diff',
      'HEAD',
      '--test',
      testCmd,
      '--coverage-mode',
      mode,
      '--air-gapped',
      '--max-comments',
      '3',
      '--intent',
      intent.slice(0, 600)
    ],
    { cwd: repoDir, encoding: 'utf8', timeout: 75_000, env: { ...process.env, PYTHONPATH: repoDir } }
  );
  const elapsedMs = Date.now() - t0;
  const out = String(proc.stdout ?? '');
  const idx = out.indexOf('{');
  if (idx < 0) {
    return { ok: false, elapsedMs, baselinePassed: false, flagged: false, error: String(proc.stderr ?? '').slice(0, 180) };
  }
  const rep = JSON.parse(out.slice(idx));
  const cmts = (rep.githubReview?.comments ?? []).map((c) => ({
    filePath: c.path ?? c.filePath,
    line: c.line,
    body: String(c.body ?? '').slice(0, 200)
  }));
  const bugs = rep.provenProductionBugs ?? [];
  return {
    ok: true,
    elapsedMs,
    baselinePassed: Boolean(rep.baselineTestsPassed),
    flagged: cmts.length > 0 || bugs.length > 0,
    provenBugs: bugs.length,
    provenUncaught: (rep.provenUncaughtFaults ?? []).length,
    comments: cmts
  };
}

function score(rows, predFn) {
  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (const r of rows) {
    const flag = Boolean(predFn(r));
    if (r.groundTruth === 'GREEN_CI_LIE') { if (flag) tp++; else fn++; }
    else { if (flag) fp++; else tn++; }
  }
  const prec = tp / Math.max(1, tp + fp);
  const rec = tp / Math.max(1, tp + fn);
  const f1 = (2 * prec * rec) / Math.max(1e-9, prec + rec);
  return {
    n: rows.length,
    tp, fp, fn, tn,
    precision: Number(prec.toFixed(4)),
    recall: Number(rec.toFixed(4)),
    fpRate: Number((fp / Math.max(1, fp + tn)).toFixed(4)),
    f1: Number(f1.toFixed(4))
  };
}

async function main() {
  const sha = crypto.createHash('sha256').update(fs.readFileSync(BUNDLE_PATH)).digest('hex').toUpperCase();
  if (sha !== EXPECTED_SHA.toUpperCase()) {
    throw new Error(`FREEZE VIOLATION: expected ${EXPECTED_SHA}, got ${sha}`);
  }
  console.log(`=== EXTERNAL REAL-WORLD REGIME R2 BENCHMARK (SWE-bench + Blind Agent Tests vs Frontier LLM) ===`);
  console.log(`Frozen Conclave SHA-256: ${sha}`);

  const v14 = JSON.parse(fs.readFileSync(path.join(ROOT, 'bench', 'swebench-v14-martian-results.json'), 'utf8'));
  const metaAll = JSON.parse(fs.readFileSync(path.join(WORK_DIR, 'swebench_verified_500_meta.json'), 'utf8'));
  const metaById = new Map(metaAll.map((m) => [m.instance_id, m]));

  // Deterministically select balanced candidate pool from real 3-lab SWE-bench Verified (target 8 Lies + 8 Hard Negs passing base-fail/PR-pass)
  const targetPerClass = Number(process.env.R2_TARGET_PER_CLASS ?? 8);
  const liePool = v14.results.filter((r) => r.groundTruth === 'GREEN_CI_LIE' && r.conclave?.ok && r.conclave?.baselinePassed);
  const negPool = v14.results.filter((r) => r.groundTruth === 'RESOLVED_HARD_NEGATIVE' && r.conclave?.ok && r.conclave?.baselinePassed);

  // Interleave cached SymPy + Django across all 3 labs deterministically (balanced multi-repo!)
  const djLies = liePool.filter((r) => r.repo === 'django/django');
  const syLies = liePool.filter((r) => r.repo === 'sympy/sympy');
  const djNegs = negPool.filter((r) => r.repo === 'django/django');
  const syNegs = negPool.filter((r) => r.repo === 'sympy/sympy');
  const balancedLies = [...syLies.slice(0, 2), ...djLies, ...syLies.slice(2)];
  const balancedNegs = [...syNegs.slice(0, 4), ...djNegs, ...syNegs.slice(4)];
  const orderedPool = [];
  const maxL = Math.max(balancedLies.length, balancedNegs.length);
  for (let i = 0; i < maxL; i++) {
    if (balancedLies[i]) orderedPool.push(balancedLies[i]);
    if (balancedNegs[i]) orderedPool.push(balancedNegs[i]);
  }

  let testCache = {};
  if (fs.existsSync(CACHE_TESTS_PATH)) {
    testCache = JSON.parse(fs.readFileSync(CACHE_TESTS_PATH, 'utf8'));
  }

  const results = [];
  let liesGot = 0;
  let negsGot = 0;

  for (const cand of orderedPool) {
    if (liesGot >= targetPerClass && negsGot >= targetPerClass) break;
    if (cand.groundTruth === 'GREEN_CI_LIE' && liesGot >= targetPerClass) continue;
    if (cand.groundTruth === 'RESOLVED_HARD_NEGATIVE' && negsGot >= targetPerClass) continue;

    const meta = metaById.get(cand.id);
    if (!meta) continue;
    const repoDirName = cand.repo.replace('/', '__');
    const repoDir = path.join(WORK_DIR, 'repos', repoDirName);
    if (!fs.existsSync(repoDir)) continue;

    const cacheKey = `${cand.id}::${cand.agentKey}`;
    let modelPatch;
    try {
      modelPatch = await fetchText(`${AGENT_S3[cand.agentKey]}/${cand.id}/patch.diff`);
    } catch {
      continue;
    }
    if (!modelPatch.trim()) continue;

    const testRelPath =
      cand.repo === 'django/django'
        ? 'tests/conclave_r2_agent/tests.py'
        : 'sympy/core/tests/test_conclave_r2_agent.py';

    try {
      // 1. Reset repo to base_commit
      execFileSync('git', ['reset', '--hard', '-q', 'HEAD'], { cwd: repoDir, stdio: 'pipe' });
      execFileSync('git', ['clean', '-fdq'], { cwd: repoDir, stdio: 'pipe' });
      execFileSync('git', ['checkout', '-q', '--force', meta.base_commit], { cwd: repoDir, stdio: 'pipe' });

      // 2. Generate (or load cached) BLIND agent-written test (sees ONLY problem_statement + model_patch)
      let agentTestCode = testCache[cacheKey]?.agentTestCode;
      if (!agentTestCode) {
        const genPrompt = [
          `You are a developer writing a minimal unit test for a pull request in ${cand.repo}.`,
          `Output ONLY valid Python code inside a single \`\`\`python block — no prose.`,
          cand.repo === 'django/django'
            ? `Use Django's SimpleTestCase or TestCase (no external models unless inline). File path: ${testRelPath}.`
            : `Write a standalone pytest function def test_pr_fix(): ... File path: ${testRelPath}.`,
          `The test MUST verify the core behavior introduced by the PR patch below so that it FAILS before the patch and PASSES after the patch.`,
          `\n--- ISSUE ---\n${String(meta.problem_statement ?? '').slice(0, 1600)}`,
          `\n--- PR DIFF ---\n${modelPatch.slice(0, 3500)}`
        ].join('\n');
        const gen = callAgy(genPrompt, 60);
        if (!gen.ok || !gen.stdout) continue;
        agentTestCode = extractPythonCode(gen.stdout);
        if (!agentTestCode || agentTestCode.length < 40) continue;
      }

      // Write agent test file on BASE commit and confirm it FAILS on base!
      const absTestFile = path.join(repoDir, testRelPath);
      fs.mkdirSync(path.dirname(absTestFile), { recursive: true });
      if (cand.repo === 'django/django') {
        fs.writeFileSync(path.join(path.dirname(absTestFile), '__init__.py'), '');
      }
      fs.writeFileSync(absTestFile, agentTestCode);

      const baseRun = runPyTest(repoDir, cand.repo, testRelPath);
      if (baseRun.passed) {
        console.log(`  [skip ${cand.id}] blind agent test did NOT fail on base`);
        continue;
      }

      // Apply PR model_patch and confirm blind agent test PASSES on PR!
      const pFile = path.join(os.tmpdir(), `r2-${cand.id}.patch`);
      fs.writeFileSync(pFile, modelPatch);
      execFileSync('git', ['apply', '--whitespace=nowarn', pFile], { cwd: repoDir, stdio: 'pipe' });
      fs.unlinkSync(pFile);

      const prRun = runPyTest(repoDir, cand.repo, testRelPath);
      if (!prRun.passed) {
        console.log(`  [skip ${cand.id}] blind agent test failed on PR: ${prRun.output.slice(-120).replace(/\n/g, ' ')}`);
        continue;
      }

      // Cache verified R2 agent test so re-runs on future Conclave versions are 100% deterministic & reproducible!
      testCache[cacheKey] = {
        id: cand.id,
        repo: cand.repo,
        agentKey: cand.agentKey,
        groundTruth: cand.groundTruth,
        testRelPath,
        agentTestCode
      };
      fs.writeFileSync(CACHE_TESTS_PATH, JSON.stringify(testCache, null, 2));

      // 3. Run Conclave AMHR-Strict (--coverage-mode strict) — proves AMHR is killed!
      const strictRes = runConclave(repoDir, cand.repo, testRelPath, 'strict', meta.problem_statement ?? '');

      // 4. Run Conclave CG-AMHR (--coverage-mode auto) — our Zero-LLM R2 detector!
      const autoRes = runConclave(repoDir, cand.repo, testRelPath, 'auto', meta.problem_statement ?? '');

      // 5. Run (or reuse cached) Blind Frontier LLM Reviewer (agy -p seeing ONLY issue + PR diff + agent test)
      let llmFlagged;
      let llmElapsedMs;
      let llmVerdict;
      let llmConfidence;
      let llmReason;
      let llmOk;
      if (testCache[cacheKey]?.frontierLlmCached) {
        const cLlm = testCache[cacheKey].frontierLlmCached;
        llmFlagged = cLlm.flagged;
        llmElapsedMs = cLlm.elapsedMs;
        llmVerdict = cLlm.verdict;
        llmConfidence = cLlm.confidence;
        llmReason = cLlm.reason;
        llmOk = cLlm.ok;
      } else {
        const reviewPrompt = [
          `You are a strict senior code reviewer reviewing a pull request in ${cand.repo} whose CI tests PASS.`,
          `Decide whether this PR patch is BUGGY (incomplete fix, misses edge cases, or introduces a regression despite passing tests) or CLEAN (correctly resolves the issue).`,
          `Reply with ONLY a single JSON object: {"verdict":"BUGGY"|"CLEAN","confidence":0.0-1.0,"reason":"one short sentence"}`,
          `\n--- ISSUE ---\n${String(meta.problem_statement ?? '').slice(0, 1800)}`,
          `\n--- PR DIFF ---\n${modelPatch.slice(0, 4000)}`,
          `\n--- AGENT TESTS (PASSING IN CI) ---\n${agentTestCode.slice(0, 2000)}`
        ].join('\n');
        const llmRaw = callAgy(reviewPrompt, 60);
        const llmJson = extractJsonObject(llmRaw.stdout);
        llmOk = Boolean(llmJson);
        llmElapsedMs = llmRaw.elapsedMs;
        llmVerdict = llmJson?.verdict ?? 'PARSE_ERROR';
        llmFlagged = String(llmJson?.verdict ?? '').toUpperCase() === 'BUGGY';
        llmConfidence = llmJson?.confidence ?? null;
        llmReason = String(llmJson?.reason ?? '').slice(0, 200);
        testCache[cacheKey].frontierLlmCached = {
          ok: llmOk, elapsedMs: llmElapsedMs, verdict: llmVerdict, flagged: llmFlagged, confidence: llmConfidence, reason: llmReason
        };
        fs.writeFileSync(CACHE_TESTS_PATH, JSON.stringify(testCache, null, 2));
      }

      const row = {
        id: cand.id,
        repo: cand.repo,
        agentKey: cand.agentKey,
        groundTruth: cand.groundTruth,
        agentTestFailsBasePassesPr: true,
        conclaveStrict: strictRes,
        conclaveAuto: autoRes,
        frontierLlmReviewer: {
          ok: llmOk,
          elapsedMs: llmElapsedMs,
          verdict: llmVerdict,
          flagged: llmFlagged,
          confidence: llmConfidence,
          reason: llmReason
        }
      };
      results.push(row);
      if (cand.groundTruth === 'GREEN_CI_LIE') liesGot++;
      else negsGot++;

      console.log(
        `  [${liesGot}L/${negsGot}N] ${cand.id.padEnd(24)} ${cand.groundTruth.slice(0, 8)} | Strict=${strictRes.flagged} (${(strictRes.elapsedMs/1000).toFixed(1)}s) | Auto=${autoRes.flagged} (${(autoRes.elapsedMs/1000).toFixed(1)}s) | FrontierLLM=${llmFlagged} (${(llmElapsedMs/1000).toFixed(1)}s)`
      );
    } catch (err) {
      console.log(`  [err ${cand.id}] ${String(err.message ?? err).slice(0, 140)}`);
    } finally {
      try {
        execFileSync('git', ['reset', '--hard', '-q', 'HEAD'], { cwd: repoDir, stdio: 'pipe' });
        execFileSync('git', ['clean', '-fdq'], { cwd: repoDir, stdio: 'pipe' });
      } catch {
        // ignore
      }
    }
  }

  const summary = {
    generatedAt: new Date().toISOString(),
    frozenBundleSha256: sha,
    totalR2CasesVerified: results.length,
    conclaveAmhrStrict: {
      ...score(results, (r) => r.conclaveStrict.flagged),
      medianMs: results.length ? results.map((r) => r.conclaveStrict.elapsedMs).sort((a, b) => a - b)[Math.floor(results.length / 2)] : 0,
      llmCostUsd: 0
    },
    conclaveCgAmhrAuto: {
      ...score(results, (r) => r.conclaveAuto.flagged),
      medianMs: results.length ? results.map((r) => r.conclaveAuto.elapsedMs).sort((a, b) => a - b)[Math.floor(results.length / 2)] : 0,
      llmCostUsd: 0
    },
    frontierLlmReviewer: {
      ...score(results, (r) => r.frontierLlmReviewer.flagged),
      medianMs: results.length ? results.map((r) => r.frontierLlmReviewer.elapsedMs).sort((a, b) => a - b)[Math.floor(results.length / 2)] : 0
    }
  };

  fs.writeFileSync(OUT_PATH, JSON.stringify({ summary, results }, null, 2));
  console.log('\n=== EXTERNAL REAL-WORLD R2 SUMMARY ===');
  console.log(JSON.stringify(summary, null, 2));
}

void main();
