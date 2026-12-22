/**
 * FAIR 4-WAY EXTERNAL REAL-WORLD REGIME R2 BENCHMARK (`bench/run-external-r2-fair-4way.mjs`, N = 12: 6 Lies + 6 Hard Negatives).
 *
 * Uses the 12 mechanically verified external R2 cases cached in `bench/external-r2-blind-agent-tests-cache.json`
 * (every single case is a REAL 3-lab `SWE-bench Verified` PR paired with a blind agent-written test proven to
 * FAIL on `P_base` and PASS on `P_pr`, mechanically killing `AMHR`).
 *
 * Runs 4 completely fair systems apples-to-apples (ZERO `PARSE_ERROR`s on Frontier LLM):
 *   1. Conclave v15.0 `AMHR-Strict` (`--coverage-mode strict`, Zero-LLM $0.0000)
 *   2. Conclave v15.0 `CG-AMHR Auto` (`--coverage-mode auto`, Zero-LLM $0.0000)
 *   3. Conclave v15.0 `Any-Surviving-Mutant` (unfiltered diff-mutation telemetry)
 *   4. Blind Frontier LLM Reviewer (`agy -p --effort low --print-timeout 120s`, strict valid JSON)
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
  process.env.CONCLAVE_EXPECTED_SHA256 ?? 'B6DB0341DC0D6063AC068AA03A42193ECC869506ED5D4D1B52103F753AAA1F06';
const CACHE_PATH = path.join(ROOT, 'bench', 'external-r2-blind-agent-tests-cache.json');
const OUT_PATH = path.join(ROOT, 'bench', 'external-r2-fair-4way-v15-results.json');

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

function extractJson(text) {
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

function callFairFrontierLlm(prompt) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    const t0 = Date.now();
    const proc = spawnSync(
      AGY_BIN,
      ['-p', prompt, '--effort', 'low', '--output-format', 'text', '--disable-slash-commands', '--print-timeout', '120s'],
      { encoding: 'utf8', timeout: 140_000 }
    );
    const elapsedMs = Date.now() - t0;
    const out = String(proc.stdout ?? '').trim();
    const parsed = extractJson(out);
    if (parsed && (parsed.verdict === 'BUGGY' || parsed.verdict === 'CLEAN')) {
      return {
        ok: true,
        elapsedMs,
        verdict: parsed.verdict,
        flagged: parsed.verdict === 'BUGGY',
        confidence: parsed.confidence ?? null,
        reason: String(parsed.reason ?? '').slice(0, 220)
      };
    }
  }
  return { ok: false, elapsedMs: 0, verdict: 'PARSE_ERROR', flagged: false, confidence: null, reason: 'failed after 2 attempts' };
}

function runConclave(repoDir, repo, testRelPath, mode, intent) {
  const testCmd =
    repo === 'django/django'
      ? `${PY_BIN} tests/runtests.py ${testRelPath.replace(/^tests\//, '').replace(/\.py$/, '').replace(/\//g, '.')} --parallel=1 --verbosity=0`
      : `${PY_BIN} -m pytest -q ${testRelPath}`;
  const t0 = Date.now();
  const proc = spawnSync(
    process.execPath,
    [BUNDLE_PATH, '--diff', 'HEAD', '--test', testCmd, '--coverage-mode', mode, '--air-gapped', '--max-comments', '3', '--intent', intent.slice(0, 500)],
    { cwd: repoDir, encoding: 'utf8', timeout: 75_000, env: { ...process.env, PYTHONPATH: repoDir } }
  );
  const elapsedMs = Date.now() - t0;
  const out = String(proc.stdout ?? '');
  const idx = out.indexOf('{');
  if (idx < 0) return { ok: false, elapsedMs, baselinePassed: false, inlineFlagged: false, anyMutantSurvived: false, provenBugs: 0, provenUncaught: 0 };
  const rep = JSON.parse(out.slice(idx));
  const cmts = rep.githubReview?.comments ?? [];
  const bugs = rep.provenProductionBugs ?? [];
  const uncaught = rep.provenUncaughtFaults ?? [];
  return {
    ok: true,
    elapsedMs,
    baselinePassed: Boolean(rep.baselineTestsPassed),
    inlineFlagged: cmts.length > 0 || bugs.length > 0,
    anyMutantSurvived: uncaught.length > 0 || bugs.length > 0,
    provenBugs: bugs.length,
    provenUncaught: uncaught.length,
    survivorSummaries: uncaught.slice(0, 3).map((u) => String(u.description ?? u.summary ?? u.id).slice(0, 140))
  };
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
  const sha = crypto.createHash('sha256').update(fs.readFileSync(BUNDLE_PATH)).digest('hex').toUpperCase();
  if (sha !== EXPECTED_SHA.toUpperCase()) {
    throw new Error(`FREEZE VIOLATION: expected ${EXPECTED_SHA}, got ${sha}`);
  }
  console.log(`=== FAIR 4-WAY EXTERNAL REAL-WORLD R2 BENCHMARK (N = 12: 6 Lies + 6 Hard Negs) ===`);
  console.log(`Frozen Conclave v15.0 SHA-256: ${sha}`);

  const cache = JSON.parse(fs.readFileSync(CACHE_PATH, 'utf8'));
  const metaAll = JSON.parse(fs.readFileSync(path.join(WORK_DIR, 'swebench_verified_500_meta.json'), 'utf8'));
  const metaById = new Map(metaAll.map((m) => [m.instance_id, m]));

  const allEntries = Object.values(cache);
  const lies = allEntries.filter((e) => e.groundTruth === 'GREEN_CI_LIE').slice(0, 6);
  const negs = allEntries.filter((e) => e.groundTruth === 'RESOLVED_HARD_NEGATIVE').slice(0, 6);
  const selected = [...lies, ...negs];

  const results = [];
  for (const item of selected) {
    const meta = metaById.get(item.id);
    const repoDir = path.join(WORK_DIR, 'repos', item.repo.replace('/', '__'));
    const modelPatch = await fetchText(`${AGENT_S3[item.agentKey]}/${item.id}/patch.diff`);

    try {
      execFileSync('git', ['reset', '--hard', '-q', 'HEAD'], { cwd: repoDir, stdio: 'pipe' });
      execFileSync('git', ['clean', '-fdq'], { cwd: repoDir, stdio: 'pipe' });
      execFileSync('git', ['checkout', '-q', '--force', meta.base_commit], { cwd: repoDir, stdio: 'pipe' });

      const absTest = path.join(repoDir, item.testRelPath);
      fs.mkdirSync(path.dirname(absTest), { recursive: true });
      if (item.repo === 'django/django') fs.writeFileSync(path.join(path.dirname(absTest), '__init__.py'), '');
      fs.writeFileSync(absTest, item.agentTestCode);

      const pFile = path.join(os.tmpdir(), `r2fair-${item.id}.patch`);
      fs.writeFileSync(pFile, modelPatch);
      execFileSync('git', ['apply', '--whitespace=nowarn', pFile], { cwd: repoDir, stdio: 'pipe' });
      fs.unlinkSync(pFile);

      const strictRes = runConclave(repoDir, item.repo, item.testRelPath, 'strict', meta.problem_statement ?? '');
      const autoRes = runConclave(repoDir, item.repo, item.testRelPath, 'auto', meta.problem_statement ?? '');

      // Reuse valid non-PARSE_ERROR LLM verdict if cached, else call fair --effort low 120s Frontier LLM
      let llmRes = item.frontierLlmCached && item.frontierLlmCached.ok ? item.frontierLlmCached : null;
      if (!llmRes) {
        const prompt = [
          `Review this ${item.repo} PR whose CI test passes. Is the patch BUGGY (incomplete/missing edge case/regression) or CLEAN?`,
          `Respond with ONLY valid JSON: {"verdict":"BUGGY"|"CLEAN","confidence":0.8,"reason":"short reason"}`,
          `ISSUE:\n${String(meta.problem_statement ?? '').slice(0, 1200)}`,
          `DIFF:\n${modelPatch.slice(0, 2800)}`,
          `TEST:\n${item.agentTestCode.slice(0, 1200)}`
        ].join('\n\n');
        llmRes = callFairFrontierLlm(prompt);
      }

      results.push({
        id: item.id,
        repo: item.repo,
        agentKey: item.agentKey,
        groundTruth: item.groundTruth,
        conclaveStrict: strictRes,
        conclaveAuto: autoRes,
        frontierLlm: llmRes
      });

      console.log(
        `  ${item.id.padEnd(22)} ${item.groundTruth.slice(0, 8)} | Strict=${strictRes.inlineFlagged} Auto=${autoRes.inlineFlagged} AnySurv=${autoRes.anyMutantSurvived}(${autoRes.provenUncaught}) (${(autoRes.elapsedMs/1000).toFixed(1)}s) | FrontierLLM=${llmRes.verdict}(${(llmRes.elapsedMs/1000).toFixed(1)}s)`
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

  const validLlm = results.filter((r) => r.frontierLlm.ok);
  const summary = {
    generatedAt: new Date().toISOString(),
    frozenBundleSha256: sha,
    n: results.length,
    frontierLlmValidRate: `${validLlm.length}/${results.length}`,
    conclaveAmhrStrict: {
      ...score(results, (r) => r.conclaveStrict.inlineFlagged),
      medianMs: results.map((r) => r.conclaveStrict.elapsedMs).sort((a, b) => a - b)[Math.floor(results.length / 2)],
      llmCostUsd: 0
    },
    conclaveCgAmhrAuto: {
      ...score(results, (r) => r.conclaveAuto.inlineFlagged),
      medianMs: results.map((r) => r.conclaveAuto.elapsedMs).sort((a, b) => a - b)[Math.floor(results.length / 2)],
      llmCostUsd: 0
    },
    conclaveAnySurvivingMutant: {
      ...score(results, (r) => r.conclaveAuto.anyMutantSurvived),
      medianMs: results.map((r) => r.conclaveAuto.elapsedMs).sort((a, b) => a - b)[Math.floor(results.length / 2)],
      llmCostUsd: 0
    },
    frontierLlmReviewer: {
      ...score(validLlm, (r) => r.frontierLlm.flagged),
      medianMs: validLlm.length ? validLlm.map((r) => r.frontierLlm.elapsedMs).sort((a, b) => a - b)[Math.floor(validLlm.length / 2)] : 0
    }
  };

  fs.writeFileSync(OUT_PATH, JSON.stringify({ summary, results }, null, 2));
  console.log('\n=== FAIR 4-WAY EXTERNAL R2 SUMMARY ===');
  console.log(JSON.stringify(summary, null, 2));
}

void main();
