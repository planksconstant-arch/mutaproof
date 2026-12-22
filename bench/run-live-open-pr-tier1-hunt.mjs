/**
 * Live Unmerged Open-PR Tier-1 Adversarial Bug Hunt (`bench/run-live-open-pr-tier1-hunt.mjs`).
 *
 * Fetches REAL, currently OPEN, UNMERGED PRs from `honojs/hono` (TypeScript/Vitest 5) and
 * `modelcontextprotocol/python-sdk` (Python/pytest) and runs Conclave v16.0 Tier-1 3-Gate
 * Adversarial Spec-Falsification locally — looking for 100% mechanically proven PR-introduced
 * regressions (`PASS on base`, `FAIL on PR`) or verified omission bugs BEFORE merge!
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
const OUT_PATH = path.join(ROOT, 'bench', 'live-open-pr-tier1-hunt-v16-results.json');
const WILD_DIR = path.join(os.homedir(), 'tc', 'wild-ai-prs');
const HONO_DIR = path.join(WILD_DIR, 'hono');
const MCP_DIR = path.join(WILD_DIR, 'mcp-python-sdk');
const MCP_PY = path.join(os.homedir(), 'tc', 'venv-mcp', 'bin', 'python');
const AGY_BIN = '/mnt/c/Users/NAMISH/AppData/Local/agy/bin/agy.exe';

const TARGET_PRS = [
  { repo: 'honojs/hono', repoDir: HONO_DIR, lang: 'ts', pr: 5525 },
  { repo: 'honojs/hono', repoDir: HONO_DIR, lang: 'ts', pr: 5509 },
  { repo: 'honojs/hono', repoDir: HONO_DIR, lang: 'ts', pr: 5454 },
  { repo: 'honojs/hono', repoDir: HONO_DIR, lang: 'ts', pr: 5438 },
  { repo: 'honojs/hono', repoDir: HONO_DIR, lang: 'ts', pr: 5404 },
  { repo: 'honojs/hono', repoDir: HONO_DIR, lang: 'ts', pr: 5354 },
  { repo: 'modelcontextprotocol/python-sdk', repoDir: MCP_DIR, lang: 'py', pr: 4173 },
  { repo: 'modelcontextprotocol/python-sdk', repoDir: MCP_DIR, lang: 'py', pr: 4125 },
  { repo: 'modelcontextprotocol/python-sdk', repoDir: MCP_DIR, lang: 'py', pr: 3761 },
  { repo: 'modelcontextprotocol/python-sdk', repoDir: MCP_DIR, lang: 'py', pr: 3697 }
];

async function fetchJson(url) {
  const r = await fetch(url, { headers: { 'user-agent': 'conclave-v16-hunter' }, signal: AbortSignal.timeout(20_000) });
  if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
  return await r.json();
}

async function fetchText(url) {
  const r = await fetch(url, {
    headers: { 'user-agent': 'conclave-v16-hunter', accept: 'application/vnd.github.v3.diff' },
    signal: AbortSignal.timeout(20_000)
  });
  if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
  return await r.text();
}

async function main() {
  console.log(`=== LIVE UNMERGED OPEN-PR TIER-1 ADVERSARIAL BUG HUNT (N = ${TARGET_PRS.length}) ===`);
  const callLlm = createAgyAdversarialCaller(AGY_BIN, 'low');
  const results = [];

  for (const item of TARGET_PRS) {
    const origHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: item.repoDir, encoding: 'utf8' }).trim();
    try {
      const prMeta = await fetchJson(`https://api.github.com/repos/${item.repo}/pulls/${item.pr}`);
      const diffText = await fetchText(`https://api.github.com/repos/${item.repo}/pulls/${item.pr}`);
      const prIntent = `${prMeta.title}\n\n${prMeta.body ?? ''}`.trim();

      // Fetch PR head & base cleanly
      execFileSync('git', ['reset', '--hard', '-q', 'HEAD'], { cwd: item.repoDir, stdio: 'pipe' });
      execFileSync('git', ['clean', '-fdq'], { cwd: item.repoDir, stdio: 'pipe' });
      execFileSync('git', ['fetch', '-q', 'origin', `pull/${item.pr}/head:pr-${item.pr}`], {
        cwd: item.repoDir,
        stdio: 'pipe'
      });

      const prHeadSha = execFileSync('git', ['rev-parse', `pr-${item.pr}`], { cwd: item.repoDir, encoding: 'utf8' }).trim();
      let baseRef = 'HEAD';
      try {
        baseRef = execFileSync('git', ['merge-base', 'HEAD', prHeadSha], { cwd: item.repoDir, encoding: 'utf8' }).trim();
      } catch {
        baseRef = `${prHeadSha}~1`;
      }

      execFileSync('git', ['checkout', '-q', '--force', prHeadSha], { cwd: item.repoDir, stdio: 'pipe' });

      const changed = execFileSync('git', ['diff', '--name-only', baseRef, prHeadSha], { cwd: item.repoDir, encoding: 'utf8' })
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean);
      const srcFiles = changed.filter((f) =>
        item.lang === 'ts' ? /^src\/.*\.tsx?$/.test(f) && !/\.(test|spec)\./.test(f) : /^src\/.*\.py$/.test(f)
      );
      if (srcFiles.length === 0) {
        console.log(`  [${item.repo}#${item.pr}] skipped (0 src files)`);
        continue;
      }

      const runSingleTestFile = async (cwd, testRelPath) => {
        if (item.lang === 'ts') {
          const p = spawnSync('./node_modules/.bin/vp', ['test', '--run', testRelPath], {
            cwd,
            encoding: 'utf8',
            timeout: 30_000
          });
          return { passed: p.status === 0, output: `${p.stdout ?? ''}\n${p.stderr ?? ''}` };
        }
        const p = spawnSync(MCP_PY, ['-m', 'pytest', '-q', '-o', 'filterwarnings=ignore', testRelPath], {
          cwd,
          encoding: 'utf8',
          timeout: 30_000,
          env: { ...process.env, PYTHONPATH: `${cwd}/src:${cwd}` }
        });
        return { passed: p.status === 0, output: `${p.stdout ?? ''}\n${p.stderr ?? ''}` };
      };

      const advRes = await runAdversarialSpecFalsification({
        projectRoot: item.repoDir,
        diffBaseRef: baseRef,
        prIntent,
        unifiedDiff: diffText,
        changedSrcFiles: srcFiles,
        isPyProject: item.lang === 'py',
        callLlm,
        runSingleTestFile,
        maxCandidates: 4,
        minOmissionConfidence: 0.85,
        testPathFactory: (idx) =>
          item.lang === 'ts' ? `src/__conclave_adv_${idx}.test.ts` : `tests/test_conclave_adv_${idx}.py`
      });

      results.push({
        repo: item.repo,
        pr: item.pr,
        url: prMeta.html_url,
        title: prMeta.title,
        srcFiles,
        candidatesGenerated: advRes.candidatesGenerated,
        gate1FailedOnPr: advRes.gate1FailedOnPr,
        gate2CleanSemanticFailure: advRes.gate2CleanSemanticFailure,
        gate3ProvenRegressions: advRes.gate3ProvenRegressions,
        gate3ProvenOmissions: advRes.gate3ProvenOmissions,
        elapsedMs: advRes.elapsedMs,
        findings: advRes.findings
      });

      console.log(
        `  [${item.repo}#${item.pr}] gen=${advRes.candidatesGenerated} g1=${advRes.gate1FailedOnPr} g2=${advRes.gate2CleanSemanticFailure} REG=${advRes.gate3ProvenRegressions} OM=${advRes.gate3ProvenOmissions} (${(advRes.elapsedMs / 1000).toFixed(1)}s) ${prMeta.title.slice(0, 50)}`
      );
    } catch (err) {
      console.log(`  [${item.repo}#${item.pr}] ERR: ${String(err.message ?? err).slice(0, 140)}`);
    } finally {
      try {
        execFileSync('git', ['reset', '--hard', '-q', 'HEAD'], { cwd: item.repoDir, stdio: 'pipe' });
        execFileSync('git', ['clean', '-fdq'], { cwd: item.repoDir, stdio: 'pipe' });
        execFileSync('git', ['checkout', '-q', '--force', origHead], { cwd: item.repoDir, stdio: 'pipe' });
        execFileSync('git', ['branch', '-D', `pr-${item.pr}`], { cwd: item.repoDir, stdio: 'pipe' });
      } catch {
        // ignore
      }
    }
  }

  fs.writeFileSync(OUT_PATH, JSON.stringify({ generatedAt: new Date().toISOString(), results }, null, 2));
  console.log(`\nSaved live open-PR hunt report -> ${OUT_PATH}`);
}

void main();
