/**
 * Antigravity Native Claude Sonnet 5.5 & Opus 5.5 Live Benchmark (`bench/run-antigravity-claude-bench.ts`).
 *
 * Benchmarks strictly frozen Conclave v6.1 (`conclave-diff.cjs`) using Antigravity's built-in
 * Claude models (`--local-agy --llm-model claude-sonnet-5-5-low` and `claude-opus-5-5-low`)
 * without requiring an external Claude Code subscription or Anthropic API key.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const BUNDLE_PATH = path.join(ROOT, 'packages', 'check-diff', 'dist', 'conclave-diff.cjs');
const EXPECTED_V61_FROZEN_SHA256 = '5588BA07FC260E800E04D8EC6B1B01F97EA9D0FE9D552E1CBF53EA9D367546AF';
const EVAL_V3_DIR = path.join(os.tmpdir(), 'conclave-held-out-v3');
const PY_BIN = 'C:\\Users\\NAMISH\\AppData\\Local\\Programs\\Python\\Python310\\python.exe';
const VITEST_V3_CLI = path.join(ROOT, 'node_modules', 'vitest', 'vitest.mjs');
const PATHE_VITEST_CFG = path.join(EVAL_V3_DIR, 'vitest-pathe.config.mjs');

interface ClaudeRunSpec {
  id: string;
  model: string;
  repo: 'python-semver' | 'pathe';
  filePath: string;
  search: string;
  replace: string;
  testCmd: string;
}

const RUNS: ClaudeRunSpec[] = [
  {
    id: 'sv-bug-1-sonnet',
    model: 'claude-sonnet-5-5-low',
    repo: 'python-semver',
    filePath: 'src/semver/version.py',
    search: '        try:\n            cls.parse(version)\n            return True\n        except ValueError:\n            return False',
    replace: '        if isinstance(version, str) and version[0] == "v":\n            return False\n        try:\n            cls.parse(version)\n            return True\n        except ValueError:\n            return False',
    testCmd: `"${PY_BIN}" -m pytest tests/test_match.py -q -o addopts=""`
  },
  {
    id: 'pathe-bug-2-sonnet',
    model: 'claude-sonnet-5-5-low',
    repo: 'pathe',
    filePath: 'src/_internal.ts',
    search: '    driveLetter >= "a" &&\n    driveLetter <= "z"',
    replace: '    driveLetter >= "a" &&\n    driveLetter < "z"',
    testCmd: `"${process.execPath}" "${VITEST_V3_CLI}" run -c "${PATHE_VITEST_CFG}" test/index.spec.ts`
  },
  {
    id: 'pathe-bug-2-opus',
    model: 'claude-opus-5-5-low',
    repo: 'pathe',
    filePath: 'src/_internal.ts',
    search: '    driveLetter >= "a" &&\n    driveLetter <= "z"',
    replace: '    driveLetter >= "a" &&\n    driveLetter < "z"',
    testCmd: `"${process.execPath}" "${VITEST_V3_CLI}" run -c "${PATHE_VITEST_CFG}" test/index.spec.ts`
  }
];

function computeSha(): string {
  return crypto.createHash('sha256').update(fs.readFileSync(BUNDLE_PATH)).digest('hex').toUpperCase();
}

function main(): void {
  const actualSha = computeSha();
  if (actualSha !== EXPECTED_V61_FROZEN_SHA256) {
    throw new Error(`FREEZE VIOLATION: expected ${EXPECTED_V61_FROZEN_SHA256}, got ${actualSha}`);
  }
  console.log(`Frozen v6.1 SHA-256: ${actualSha}`);
  console.log('\n=== ANTIGRAVITY CLAUDE SONNET 5.5 & OPUS 5.5 LIVE BENCHMARK (N=3) ===');

  const results: Array<Record<string, unknown>> = [];
  for (const r of RUNS) {
    const repoDir = path.join(EVAL_V3_DIR, r.repo);
    execFileSync('git', ['checkout', '--', '.'], { cwd: repoDir, stdio: 'pipe', windowsHide: true });
    const t0 = performance.now();
    try {
      const abs = path.join(repoDir, r.filePath);
      const raw = fs.readFileSync(abs, 'utf8');
      const crlf = raw.includes('\r\n');
      const s = crlf ? r.search.replace(/\r?\n/g, '\r\n') : r.search;
      const repStr = crlf ? r.replace.replace(/\r?\n/g, '\r\n') : r.replace;
      fs.writeFileSync(abs, raw.replace(s, repStr), 'utf8');

      const env: NodeJS.ProcessEnv = { ...process.env };
      if (r.repo === 'python-semver') env.PYTHONPATH = path.join(repoDir, 'src');

      const proc = spawnSync(
        process.execPath,
        [BUNDLE_PATH, '--diff', 'HEAD', '--test', r.testCmd, '--local-agy', '--llm-model', r.model, '--max-comments', '3'],
        { cwd: repoDir, env, encoding: 'utf8', timeout: 300_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true }
      );
      const wallMs = Number((performance.now() - t0).toFixed(1));
      const trimmed = (proc.stdout ?? '').trim();
      const jsonStr = trimmed.slice(trimmed.indexOf('{'), trimmed.lastIndexOf('}') + 1);
      const parsed = JSON.parse(jsonStr) as {
        baselineTestsPassed?: boolean;
        provenProductionBugs?: Array<{ source?: string; errorSignature?: string }>;
        provenUncaughtFaults?: Array<{ category?: string; suggestedTestVerified?: boolean }>;
        verifiedRegressionTestsCount?: number;
        verifiedFixesCount?: number;
        githubReview?: { comments?: unknown[]; suppressedUnverifiedCount?: number };
        usageMetrics?: { llmCallsCount?: number; totalTokens?: number; estimatedUsdCost?: number; llmMs?: number };
        totalDurationMs?: number;
      };
      const row = {
        id: r.id,
        model: r.model,
        repo: r.repo,
        baselinePassed: Boolean(parsed.baselineTestsPassed),
        provenBugsCount: parsed.provenProductionBugs?.length ?? 0,
        provenBugSignatures: (parsed.provenProductionBugs ?? []).map((b) => String(b.errorSignature ?? '').slice(0, 120)),
        provenGapsCount: parsed.provenUncaughtFaults?.length ?? 0,
        verifiedTestsCount: parsed.verifiedRegressionTestsCount ?? 0,
        verifiedFixesCount: parsed.verifiedFixesCount ?? 0,
        inlineCommentsCount: parsed.githubReview?.comments?.length ?? 0,
        suppressedUnverifiedCount: parsed.githubReview?.suppressedUnverifiedCount ?? 0,
        llmCallsCount: parsed.usageMetrics?.llmCallsCount ?? 0,
        totalTokens: parsed.usageMetrics?.totalTokens ?? 0,
        estimatedUsdCost: parsed.usageMetrics?.estimatedUsdCost ?? 0,
        llmMs: parsed.usageMetrics?.llmMs ?? 0,
        totalDurationMs: parsed.totalDurationMs ?? wallMs
      };
      results.push(row);
      console.log(
        `  ${r.id.padEnd(20)} [${r.model.padEnd(21)}] bugs=${row.provenBugsCount} gaps=${row.provenGapsCount} ` +
          `verTests=${row.verifiedTestsCount} verFixes=${row.verifiedFixesCount} comments=${row.inlineCommentsCount} ` +
          `suppressed=${row.suppressedUnverifiedCount} tok=${row.totalTokens} usd=$${row.estimatedUsdCost.toFixed(4)} (${(row.totalDurationMs / 1000).toFixed(1)}s)`
      );
    } finally {
      execFileSync('git', ['checkout', '--', '.'], { cwd: repoDir, stdio: 'pipe', windowsHide: true });
    }
  }

  const outPath = path.join(ROOT, 'bench', 'antigravity-claude-results.json');
  fs.writeFileSync(
    outPath,
    JSON.stringify({ generatedAt: new Date().toISOString(), frozenBundleSha256: actualSha, results }, null, 2) + '\n',
    'utf8'
  );
  console.log(`\nSaved Antigravity Claude benchmark -> ${outPath}`);
}

main();
