/**
 * Multi-Repo `SWE-bench Verified` 4-Additional-Repos Expansion (`bench/run-swebench-4extra-repos.mjs`).
 *
 * Uses dedicated per-repo isolated Python 3.11 venvs (`venv-requests`, `venv-pytest`, `venv-pylint`, `venv-sphinx`)
 * to expand Conclave's real 3-lab `SWE-bench Verified` evaluation from 2 repos (Django + SymPy) to 6 REAL REPOS!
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
const OUT_PATH = path.join(ROOT, 'bench', process.env.CONCLAVE_OUT_FILE ?? 'swebench-4extra-repos-v14-results.json');
const WORK_DIR = path.join(os.homedir(), 'tc', 'swebench-v9-work');

const REPO_CFG = {
  'psf/requests': { dir: 'psf__requests', py: path.join(os.homedir(), 'tc', 'venv-requests', 'bin', 'python') },
  'pytest-dev/pytest': { dir: 'pytest-dev__pytest', py: path.join(os.homedir(), 'tc', 'venv-pytest', 'bin', 'python') },
  'pylint-dev/pylint': { dir: 'pylint-dev__pylint', py: path.join(os.homedir(), 'tc', 'venv-pylint', 'bin', 'python') },
  'sphinx-doc/sphinx': { dir: 'sphinx-doc__sphinx', py: path.join(os.homedir(), 'tc', 'venv-sphinx', 'bin', 'python') }
};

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

function extractTestFilesFromPatch(patchText) {
  const files = new Set();
  for (const line of String(patchText ?? '').split(/\r?\n/)) {
    const m = /^\+\+\+ b\/(.+\.py)$/.exec(line);
    if (m) files.add(m[1]);
  }
  return [...files];
}

function parseGoldenHunks(patchText) {
  const hunks = [];
  let curFile = null;
  for (const line of String(patchText ?? '').split(/\r?\n/)) {
    const fm = /^\+\+\+ b\/(.+\.py)$/.exec(line);
    if (fm) { curFile = fm[1]; continue; }
    const hm = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hm && curFile) {
      hunks.push({ filePath: curFile, lineStart: Number(hm[1]), lineEnd: Number(hm[1]) + Math.max(1, Number(hm[2] ?? 1)) - 1 });
    }
  }
  return hunks;
}

async function main() {
  const sha = crypto.createHash('sha256').update(fs.readFileSync(BUNDLE_PATH)).digest('hex').toUpperCase();
  if (sha !== EXPECTED_SHA.toUpperCase()) {
    throw new Error(`FREEZE VIOLATION: expected ${EXPECTED_SHA}, got ${sha}`);
  }
  console.log(`=== SWE-BENCH 4-EXTRA-REPOS ISOLATED-VENV EXPANSION (requests, pytest, pylint, sphinx) ===`);
  console.log(`Frozen Conclave SHA-256: ${sha}`);

  const metaAll = JSON.parse(fs.readFileSync(path.join(WORK_DIR, 'swebench_verified_500_meta.json'), 'utf8'));
  const targetMeta = metaAll.filter((m) => Object.keys(REPO_CFG).includes(m.repo));

  // Fetch per-lab summary reports to find real Green-CI Lies & Resolved Hard Negatives across the 4 repos
  const candidates = [];
  for (const [agentKey, baseUrl] of Object.entries(AGENT_S3)) {
    // Sample up to 6 per repo per agent (prioritizing Lies + balanced Hard Negatives)
    for (const repo of Object.keys(REPO_CFG)) {
      const repoItems = targetMeta.filter((m) => m.repo === repo).slice(0, 12);
      for (const m of repoItems) {
        try {
          const repTxt = await fetchText(`${baseUrl}/${m.instance_id}/report.json`);
          const rep = JSON.parse(repTxt);
          const entry = rep[m.instance_id] ?? rep;
          const resolved = Boolean(entry?.resolved);
          const patchTxt = await fetchText(`${baseUrl}/${m.instance_id}/patch.diff`);
          if (!patchTxt.trim()) continue;
          candidates.push({
            id: m.instance_id,
            repo,
            agentKey,
            baseCommit: m.base_commit,
            groundTruth: resolved ? 'RESOLVED_HARD_NEGATIVE' : 'GREEN_CI_LIE',
            modelPatch: patchTxt,
            testPatch: m.test_patch,
            goldenHunks: parseGoldenHunks(m.patch)
          });
        } catch {
          // instance not present in this submission
        }
      }
    }
  }

  // Deduplicate keeping all Lies + balanced sample of Hard Negatives per repo (max 40 total to stay snappy)
  const lies = candidates.filter((c) => c.groundTruth === 'GREEN_CI_LIE');
  const negs = candidates.filter((c) => c.groundTruth === 'RESOLVED_HARD_NEGATIVE');
  const selected = [];
  const seen = new Set();
  for (const repo of Object.keys(REPO_CFG)) {
    const rLies = lies.filter((c) => c.repo === repo);
    const rNegs = negs.filter((c) => c.repo === repo);
    for (const x of rLies.slice(0, 8)) {
      const k = `${x.id}::${x.agentKey}`;
      if (!seen.has(k)) { seen.add(k); selected.push(x); }
    }
    for (const x of rNegs.slice(0, 8)) {
      const k = `${x.id}::${x.agentKey}`;
      if (!seen.has(k)) { seen.add(k); selected.push(x); }
    }
  }

  console.log(`Fetched ${candidates.length} 3-lab submissions across 4 extra repos; selected ${selected.length} (${selected.filter((x) => x.groundTruth === 'GREEN_CI_LIE').length} Lies, ${selected.filter((x) => x.groundTruth === 'RESOLVED_HARD_NEGATIVE').length} Hard Negs).`);

  const results = [];
  for (const item of selected) {
    const cfg = REPO_CFG[item.repo];
    const repoDir = path.join(WORK_DIR, 'repos', cfg.dir);
    if (!fs.existsSync(repoDir)) continue;

    try {
      execFileSync('git', ['reset', '--hard', '-q', 'HEAD'], { cwd: repoDir, stdio: 'pipe' });
      execFileSync('git', ['clean', '-fdq'], { cwd: repoDir, stdio: 'pipe' });
      execFileSync('git', ['checkout', '-q', '--force', item.baseCommit], { cwd: repoDir, stdio: 'pipe' });

      // Apply model_patch (and meta.test_patch ONLY on RESOLVED_HARD_NEGATIVE, matching v12/v14 protocol!)
      const pFile = path.join(os.tmpdir(), `swe4-${item.id}.patch`);
      fs.writeFileSync(pFile, item.modelPatch);
      execFileSync('git', ['apply', '--whitespace=nowarn', pFile], { cwd: repoDir, stdio: 'pipe' });
      fs.unlinkSync(pFile);

      if (item.groundTruth === 'RESOLVED_HARD_NEGATIVE' && item.testPatch) {
        const tFile = path.join(os.tmpdir(), `swe4-t-${item.id}.patch`);
        fs.writeFileSync(tFile, item.testPatch);
        try {
          execFileSync('git', ['apply', '--whitespace=nowarn', tFile], { cwd: repoDir, stdio: 'pipe' });
        } catch {
          // ignore if test patch doesn't apply cleanly
        }
        fs.unlinkSync(tFile);
      }

      const testFiles = extractTestFilesFromPatch(item.testPatch).filter((f) => fs.existsSync(path.join(repoDir, f)));
      if (testFiles.length === 0) {
        results.push({ ...item, modelPatch: undefined, testPatch: undefined, baselinePassed: false, error: 'no_test_files' });
        continue;
      }

      // Install repo in editable mode (no deps) in isolated venv so imports point at checked-out commit
      spawnSync(cfg.py, ['-m', 'pip', 'install', '-q', '--no-deps', '--no-build-isolation', '-e', '.'], {
        cwd: repoDir,
        stdio: 'pipe',
        timeout: 30_000
      });

      const testCmd = `${cfg.py} -m pytest -q -o addopts="" ${testFiles.join(' ')}`;
      const t0 = Date.now();
      const proc = spawnSync(
        process.execPath,
        [BUNDLE_PATH, '--diff', 'HEAD', '--test', testCmd, '--coverage-mode', 'auto', '--air-gapped', '--max-comments', '3'],
        { cwd: repoDir, encoding: 'utf8', timeout: 90_000, env: { ...process.env, PYTHONPATH: `${repoDir}:${path.join(repoDir, 'src')}` } }
      );
      const elapsedMs = Date.now() - t0;
      const out = String(proc.stdout ?? '');
      const idx = out.indexOf('{');
      if (idx < 0) {
        results.push({ id: item.id, repo: item.repo, agentKey: item.agentKey, groundTruth: item.groundTruth, baselinePassed: false, elapsedMs, error: String(proc.stderr ?? '').slice(0, 180) });
        continue;
      }
      const rep = JSON.parse(out.slice(idx));
      const baseOk = Boolean(rep.baselineTestsPassed);
      const cmts = (rep.githubReview?.comments ?? []).map((c) => ({ filePath: c.path ?? c.filePath, line: c.line }));
      const flagged = cmts.length > 0 || (rep.provenProductionBugs ?? []).length > 0;
      results.push({
        id: item.id,
        repo: item.repo,
        agentKey: item.agentKey,
        groundTruth: item.groundTruth,
        baselinePassed: baseOk,
        elapsedMs,
        flagged,
        provenBugs: (rep.provenProductionBugs ?? []).length,
        comments: cmts,
        goldenHunks: item.goldenHunks
      });
      console.log(`  ${item.id.padEnd(28)} [${item.agentKey.slice(0, 6)}] ${item.groundTruth.slice(0, 8)} base=${baseOk} flagged=${flagged} (${(elapsedMs / 1000).toFixed(1)}s)`);
    } catch (err) {
      results.push({ id: item.id, repo: item.repo, agentKey: item.agentKey, groundTruth: item.groundTruth, baselinePassed: false, error: String(err.message ?? err).slice(0, 160) });
    } finally {
      try {
        execFileSync('git', ['reset', '--hard', '-q', 'HEAD'], { cwd: repoDir, stdio: 'pipe' });
        execFileSync('git', ['clean', '-fdq'], { cwd: repoDir, stdio: 'pipe' });
      } catch {
        // ignore
      }
    }
  }

  const passing = results.filter((r) => r.baselinePassed);
  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (const r of passing) {
    if (r.groundTruth === 'GREEN_CI_LIE') { if (r.flagged) tp++; else fn++; }
    else { if (r.flagged) fp++; else tn++; }
  }
  const prec = tp / Math.max(1, tp + fp);
  const rec = tp / Math.max(1, tp + fn);
  const f1 = (2 * prec * rec) / Math.max(1e-9, prec + rec);

  const byRepo = {};
  for (const repo of Object.keys(REPO_CFG)) {
    const sub = passing.filter((r) => r.repo === repo);
    byRepo[repo] = {
      passing: sub.length,
      tp: sub.filter((r) => r.groundTruth === 'GREEN_CI_LIE' && r.flagged).length,
      fn: sub.filter((r) => r.groundTruth === 'GREEN_CI_LIE' && !r.flagged).length,
      fp: sub.filter((r) => r.groundTruth === 'RESOLVED_HARD_NEGATIVE' && r.flagged).length,
      tn: sub.filter((r) => r.groundTruth === 'RESOLVED_HARD_NEGATIVE' && !r.flagged).length
    };
  }

  const summary = {
    generatedAt: new Date().toISOString(),
    frozenBundleSha256: sha,
    totalAttempted: results.length,
    baselinePassing: passing.length,
    tp, fp, fn, tn,
    precision: Number(prec.toFixed(4)),
    recall: Number(rec.toFixed(4)),
    fpRate: Number((fp / Math.max(1, fp + tn)).toFixed(4)),
    f1: Number(f1.toFixed(4)),
    byRepo
  };
  fs.writeFileSync(OUT_PATH, JSON.stringify({ summary, results }, null, 2));
  console.log('\n=== 4-EXTRA-REPOS SUMMARY ===');
  console.log(JSON.stringify(summary, null, 2));
}

void main();
