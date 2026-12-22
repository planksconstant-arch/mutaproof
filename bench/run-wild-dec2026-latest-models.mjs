/**
 * MUTAPROOF v1.0.0 — FRESH DEC 2026 LIVE LATEST-MODEL PR AUDIT (`bench/run-wild-dec2026-latest-models.mjs`).
 *
 * Audits brand-new late-2026 merged production PRs co-authored by frontier coding agents
 * (Claude Opus 5.5 / Opus 5 / Opus 4.7 / Sonnet 5.5 / Claude Code) on `honojs/hono` (TS/Vitest)
 * and `modelcontextprotocol/python-sdk` (Python/pytest/anyio/blockbuster):
 *   1. Runs Tier-0 deterministic verification ($0.0000) via frozen `packages/check-diff/dist/conclave-diff.cjs`.
 *   2. Runs Tier-1 Adversarial Spec-Falsification (`--regressions-only`, Gate-3C) powered by `Gemini Neon (High)`
 *      on a fresh slice of passing late-2026 code PRs to measure live precision / regressions.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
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
const BUNDLE_PATH = path.join(ROOT, 'packages', 'check-diff', 'dist', 'conclave-diff.cjs');
const OUT_PATH = path.join(ROOT, 'bench', 'wild-dec2026-latest-models-results.json');

const WILD_DIR = path.join(os.homedir(), 'tc', 'wild-ai-prs');
const HONO_DIR = path.join(WILD_DIR, 'hono');
const MCP_DIR = path.join(WILD_DIR, 'mcp-python-sdk');
const MCP_PY = path.join(os.homedir(), 'tc', 'venv-mcp', 'bin', 'python');
const AGY_BIN = '/mnt/c/Users/NAMISH/AppData/Local/agy/bin/agy.exe';
const MODEL_NAME = process.env.MUTAPROOF_BENCH_MODEL ?? 'Gemini Neon (Medium)';
const NODE_BIN_DIR = path.dirname(process.execPath);
const CHILD_ENV = { ...process.env, PATH: `${NODE_BIN_DIR}:${process.env.PATH ?? ''}` };

function discoverRecentAiCodeCommits(repoDir, lang, maxCount = 6) {
  try {
    execFileSync('git', ['fetch', '-q', 'origin', 'main'], { cwd: repoDir, stdio: 'pipe' });
  } catch {
    // use existing local fetch
  }
  const raw = execFileSync(
    'git',
    [
      'log',
      'origin/main',
      '-n',
      '120',
      '--regexp-ignore-case',
      '--grep=Co-Authored-By:',
      '--format=%H%x1f%ad%x1f%s%x1f%B%x1e',
      '--date=short'
    ],
    { cwd: repoDir, encoding: 'utf8' }
  );
  const picked = [];
  for (const rec of raw.split('\x1e')) {
    if (!rec.trim() || picked.length >= maxCount) continue;
    const [rawSha, date, subject, body] = rec.split('\x1f');
    const sha = (rawSha ?? '').trim();
    if (!sha || !subject) continue;
    const coMatch = /Co-Authored-By:\s*([^\n]+)/i.exec(body ?? '');
    const coAuthor = coMatch ? coMatch[1].trim() : 'unknown';
    if (!/claude|opus|sonnet|codex|gemini/i.test(coAuthor)) continue;

    const changed = execFileSync('git', ['diff-tree', '--no-commit-id', '--name-only', '-r', sha], {
      cwd: repoDir,
      encoding: 'utf8'
    })
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean);

    const testFiles = changed.filter((f) =>
      lang === 'ts' ? /\.(test|spec)\.(ts|tsx|js|mjs)$/.test(f) : /(^|\/)test_.*\.py$|_test\.py$/.test(f)
    );
    const srcFiles = changed.filter((f) =>
      lang === 'ts'
        ? /^src\/.*\.tsx?$/.test(f) && !/\.(test|spec)\./.test(f)
        : /^src\/.*\.py$/.test(f) && !testFiles.includes(f)
    );
    if (srcFiles.length === 0 || testFiles.length === 0 || srcFiles.length > 5) continue;

    picked.push({
      sha: sha.slice(0, 10),
      date,
      subject: subject.trim(),
      coAuthor,
      srcFiles,
      testFiles
    });
  }
  return picked;
}

async function main() {
  const bundleSha = crypto.createHash('sha256').update(fs.readFileSync(BUNDLE_PATH)).digest('hex').toUpperCase();
  console.log(`=== MUTAPROOF v1.0.0: FRESH DEC 2026 LATEST-MODEL PR AUDIT (Tier-0 + ${MODEL_NAME} Tier-1) ===`);
  console.log(`Bundle SHA-256: ${bundleSha}`);

  const honoCommits = discoverRecentAiCodeCommits(HONO_DIR, 'ts', 5);
  const mcpCommits = discoverRecentAiCodeCommits(MCP_DIR, 'py', 5);
  const allTargets = [
    ...honoCommits.map((c) => ({ ...c, repo: 'honojs/hono', repoDir: HONO_DIR, lang: 'ts' })),
    ...mcpCommits.map((c) => ({ ...c, repo: 'modelcontextprotocol/python-sdk', repoDir: MCP_DIR, lang: 'py' }))
  ];
  console.log(`Discovered ${honoCommits.length} Hono + ${mcpCommits.length} MCP Python SDK fresh AI-authored code PRs.`);

  const callLlm = createAgyAdversarialCaller(AGY_BIN, 'high', MODEL_NAME);
  const results = [];

  for (let i = 0; i < allTargets.length; i++) {
    const t = allTargets[i];
    console.log(`\n[${i + 1}/${allTargets.length}] ${t.repo}@${t.sha} (${t.date}) | ${t.coAuthor} | ${t.subject}`);
    const origHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: t.repoDir, encoding: 'utf8' }).trim();
    try {
      execFileSync('git', ['reset', '--hard', '-q', 'HEAD'], { cwd: t.repoDir, stdio: 'pipe' });
      execFileSync('git', ['clean', '-fdq'], { cwd: t.repoDir, stdio: 'pipe' });
      execFileSync('git', ['checkout', '-q', '--force', t.sha], { cwd: t.repoDir, stdio: 'pipe' });

      const testCmd =
        t.lang === 'ts'
          ? `./node_modules/.bin/vp test --run ${t.testFiles.join(' ')}`
          : `${MCP_PY} -m pytest -q -o filterwarnings=ignore ${t.testFiles.join(' ')}`;

      // 1. Tier-0 Deterministic Check ($0.0000)
      const t0Start = Date.now();
      const proc = spawnSync(
        process.execPath,
        [BUNDLE_PATH, '--diff', 'HEAD~1', '--test', testCmd, '--no-anim', '--concurrency', '1', ...t.srcFiles],
        { cwd: t.repoDir, encoding: 'utf8', timeout: 120_000, env: CHILD_ENV }
      );
      const t0Ms = Date.now() - t0Start;
      const stdout = (proc.stdout ?? '').trim();
      let rep = null;
      const idx = stdout.indexOf('{');
      if (idx >= 0) {
        try {
          rep = JSON.parse(stdout.slice(idx, stdout.lastIndexOf('}') + 1));
        } catch {
          rep = null;
        }
      }
      const baselinePassed = Boolean(rep?.baselineTestsPassed);
      const tier0Bugs = (rep?.provenProductionBugs ?? []).length;
      const tier0Comments = (rep?.githubReview?.comments ?? []).length;

      // 2. Tier-1 Gemini Neon (High) Adversarial Regression Check (on baseline-passing Python/TS PRs, up to 3 per repo)
      let tier1Ran = false;
      let tier1Findings = [];
      let tier1Ms = 0;
      if (baselinePassed && tier0Bugs === 0 && results.filter((r) => r.repo === t.repo && r.tier1Ran).length < 3) {
        tier1Ran = true;
        const diffText = execFileSync('git', ['diff', 'HEAD~1', '--', ...t.srcFiles], {
          cwd: t.repoDir,
          encoding: 'utf8'
        });
        const runSingleTestFile = async (cwd, rel) => {
          const p =
            t.lang === 'ts'
              ? spawnSync('./node_modules/.bin/vp', ['test', '--run', rel], {
                  cwd,
                  encoding: 'utf8',
                  timeout: 45_000,
                  env: CHILD_ENV
                })
              : spawnSync(MCP_PY, ['-m', 'pytest', '-q', '-o', 'filterwarnings=ignore', rel], {
                  cwd,
                  encoding: 'utf8',
                  timeout: 45_000,
                  env: CHILD_ENV
                });
          return { passed: p.status === 0, output: `${p.stdout ?? ''}\n${p.stderr ?? ''}` };
        };
        const adv = await runAdversarialSpecFalsification({
          projectRoot: t.repoDir,
          diffBaseRef: 'HEAD~1',
          prIntent: t.subject,
          unifiedDiff: diffText,
          changedSrcFiles: t.srcFiles,
          isPyProject: t.lang === 'py',
          maxCandidates: 3,
          filterIntentionalChanges: true,
          regressionsOnly: true,
          callLlm,
          runSingleTestFile
        });
        tier1Ms = adv.elapsedMs;
        tier1Findings = adv.findings.map((f) => ({
          id: f.id,
          bugClass: f.bugClass,
          hypothesis: f.hypothesis,
          rationale: f.adjudicatorRationale
        }));
      }

      console.log(
        `   Tier-0: baseline=${baselinePassed}, bugs=${tier0Bugs}, comments=${tier0Comments} (${(t0Ms / 1000).toFixed(1)}s) | Tier-1 (${MODEL_NAME}): ran=${tier1Ran}, findings=${tier1Findings.length}`
      );

      results.push({
        repo: t.repo,
        lang: t.lang,
        sha: t.sha,
        date: t.date,
        coAuthor: t.coAuthor,
        subject: t.subject,
        srcFiles: t.srcFiles,
        testFiles: t.testFiles,
        baselinePassed,
        tier0Bugs,
        tier0Comments,
        tier0Ms: t0Ms,
        tier1Ran,
        tier1EngineModel: tier1Ran ? MODEL_NAME : null,
        tier1FindingsCount: tier1Findings.length,
        tier1Findings,
        tier1Ms
      });
    } catch (err) {
      console.log(`   ERROR: ${err instanceof Error ? err.message : String(err)}`);
      results.push({ repo: t.repo, sha: t.sha, date: t.date, coAuthor: t.coAuthor, subject: t.subject, error: String(err) });
    } finally {
      try {
        execFileSync('git', ['reset', '--hard', '-q', 'HEAD'], { cwd: t.repoDir, stdio: 'pipe' });
        execFileSync('git', ['clean', '-fdq'], { cwd: t.repoDir, stdio: 'pipe' });
        execFileSync('git', ['checkout', '-q', '--force', origHead], { cwd: t.repoDir, stdio: 'pipe' });
      } catch {
        // ignore
      }
    }

    const passing = results.filter((r) => r.baselinePassed);
    const t1Ran = results.filter((r) => r.tier1Ran);
    fs.writeFileSync(
      OUT_PATH,
      JSON.stringify(
        {
          generatedAt: new Date().toISOString(),
          bundleSha256: bundleSha,
          tier1EngineModel: MODEL_NAME,
          summary: {
            totalEvaluated: results.length,
            baselinePassing: passing.length,
            tier0CrashBugs: passing.filter((r) => (r.tier0Bugs ?? 0) > 0).length,
            tier0Flagged: passing.filter((r) => (r.tier0Comments ?? 0) > 0).length,
            tier1Evaluated: t1Ran.length,
            tier1Flagged: t1Ran.filter((r) => (r.tier1FindingsCount ?? 0) > 0).length
          },
          results
        },
        null,
        2
      ) + '\n',
      'utf8'
    );
  }

  console.log('\n=== FINAL DEC 2026 LATEST-MODEL AUDIT SUMMARY ===');
  console.log(JSON.stringify(JSON.parse(fs.readFileSync(OUT_PATH, 'utf8')).summary, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
