/**
 * Real Direct OpenAI-Compatible HTTP API Latency Benchmark (`bench/run-direct-http-latency-bench.ts`).
 *
 * Benchmarks strictly frozen Conclave v6.0 (`conclave-diff.cjs`) talking directly to a live
 * OpenAI-compatible HTTP endpoint (local Ollama `http://127.0.0.1:11434/v1` + `qwen2.5-coder:7b`,
 * or any remote provider via `CONCLAVE_ACH_LLM_URL` + `CONCLAVE_ACH_LLM_MODEL`) — eliminating
 * `--local-agy` CLI subprocess startup overhead (`137.5s` avg) and capturing exact API token usage
 * (`tokenSource: "api_usage"`), `llmMs`, and end-to-end wall-clock time.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const BUNDLE_PATH = path.join(ROOT, 'packages', 'check-diff', 'dist', 'conclave-diff.cjs');
const EXPECTED_V6_FROZEN_SHA256 = '9DC3FDC2B58F8C44BCFC47C4F0ECBE747B600BBD21182611D16F5FCF793C1C0B';
const EVAL_V3_DIR = path.join(os.tmpdir(), 'conclave-held-out-v3');
const PY_BIN = 'C:\\Users\\NAMISH\\AppData\\Local\\Programs\\Python\\Python310\\python.exe';
const VITEST_V3_CLI = path.join(ROOT, 'node_modules', 'vitest', 'vitest.mjs');
const PATHE_VITEST_CFG = path.join(EVAL_V3_DIR, 'vitest-pathe.config.mjs');

const LLM_URL = process.env.CONCLAVE_ACH_LLM_URL ?? 'http://127.0.0.1:11434/v1';
const LLM_MODEL = process.env.CONCLAVE_ACH_LLM_MODEL ?? 'qwen2.5-coder:7b';

interface LatencyCase {
  id: string;
  repo: 'python-semver' | 'pathe' | 'validator';
  filePath: string;
  search: string;
  replace: string;
  testCmd: string;
}

const CASES: LatencyCase[] = [
  {
    id: 'sv-bug-1',
    repo: 'python-semver',
    filePath: 'src/semver/version.py',
    search: '        try:\n            cls.parse(version)\n            return True\n        except ValueError:\n            return False',
    replace: '        if isinstance(version, str) and version[0] == "v":\n            return False\n        try:\n            cls.parse(version)\n            return True\n        except ValueError:\n            return False',
    testCmd: `"${PY_BIN}" -m pytest tests/test_match.py -q -o addopts=""`
  },
  {
    id: 'pathe-bug-1',
    repo: 'pathe',
    filePath: 'src/_internal.ts',
    search: 'export function normalizeWindowsPath(input = "") {\n  if (!input) {',
    replace: 'export function normalizeWindowsPath(input = "") {\n  if (input[0].toLowerCase() === "z" && input === "z:") return "Z:/";\n  if (!input) {',
    testCmd: `"${process.execPath}" "${VITEST_V3_CLI}" run -c "${PATHE_VITEST_CFG}" test/utils.spec.ts`
  },
  {
    id: 'val-bug-1',
    repo: 'validator',
    filePath: 'src/lib/toBoolean.js',
    search: "    return str === '1' || /^true$/i.test(str);",
    replace: "    return str === '1' || /^true/i.test(str);",
    testCmd: `"${process.execPath}" node_modules/mocha/bin/mocha --require @babel/register test/sanitizers.test.js --reporter dot`
  }
];

function computeSha(): string {
  return crypto.createHash('sha256').update(fs.readFileSync(BUNDLE_PATH)).digest('hex').toUpperCase();
}

function main(): void {
  const actualSha = computeSha();
  if (actualSha !== EXPECTED_V6_FROZEN_SHA256) {
    throw new Error(`FREEZE VIOLATION: expected ${EXPECTED_V6_FROZEN_SHA256}, got ${actualSha}`);
  }
  console.log(`Frozen v6.0 SHA-256: ${actualSha}`);
  console.log(`Direct HTTP Endpoint: ${LLM_URL} (model=${LLM_MODEL})\n`);

  const results: Array<Record<string, unknown>> = [];
  for (const c of CASES) {
    const repoDir = path.join(EVAL_V3_DIR, c.repo);
    execFileSync('git', ['checkout', '--', '.'], { cwd: repoDir, stdio: 'pipe', windowsHide: true });
    const t0 = performance.now();
    try {
      const abs = path.join(repoDir, c.filePath);
      const raw = fs.readFileSync(abs, 'utf8');
      const crlf = raw.includes('\r\n');
      const s = crlf ? c.search.replace(/\r?\n/g, '\r\n') : c.search;
      const r = crlf ? c.replace.replace(/\r?\n/g, '\r\n') : c.replace;
      fs.writeFileSync(abs, raw.replace(s, r), 'utf8');

      const env: NodeJS.ProcessEnv = { ...process.env };
      if (c.repo === 'python-semver') env.PYTHONPATH = path.join(repoDir, 'src');

      const res = spawnSync(
        process.execPath,
        [BUNDLE_PATH, '--diff', 'HEAD', '--test', c.testCmd, '--llm-url', LLM_URL, '--llm-model', LLM_MODEL, '--max-comments', '3'],
        { cwd: repoDir, env, encoding: 'utf8', timeout: 180_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true }
      );
      const wallMs = Number((performance.now() - t0).toFixed(1));
      const trimmed = (res.stdout ?? '').trim();
      const jsonStr = trimmed.slice(trimmed.indexOf('{'), trimmed.lastIndexOf('}') + 1);
      const rep = JSON.parse(jsonStr) as {
        baselineTestsPassed?: boolean;
        provenProductionBugs?: Array<{ source?: string; errorSignature?: string }>;
        provenUncaughtFaults?: Array<{ category?: string; suggestedTestVerified?: boolean }>;
        verifiedRegressionTestsCount?: number;
        verifiedFixesCount?: number;
        githubReview?: { comments?: unknown[]; suppressedUnverifiedCount?: number };
        usageMetrics?: {
          llmCallsCount?: number;
          promptTokens?: number;
          completionTokens?: number;
          totalTokens?: number;
          tokenSource?: string;
          estimatedUsdCost?: number;
          baselineMs?: number;
          mutantExecMs?: number;
          llmMs?: number;
          verificationMs?: number;
        };
        totalDurationMs?: number;
      };
      const row = {
        id: c.id,
        repo: c.repo,
        baselinePassed: Boolean(rep.baselineTestsPassed),
        provenBugsCount: rep.provenProductionBugs?.length ?? 0,
        provenGapsCount: rep.provenUncaughtFaults?.length ?? 0,
        verifiedTestsCount: rep.verifiedRegressionTestsCount ?? 0,
        verifiedFixesCount: rep.verifiedFixesCount ?? 0,
        inlineCommentsCount: rep.githubReview?.comments?.length ?? 0,
        suppressedUnverifiedCount: rep.githubReview?.suppressedUnverifiedCount ?? 0,
        llmCallsCount: rep.usageMetrics?.llmCallsCount ?? 0,
        totalTokens: rep.usageMetrics?.totalTokens ?? 0,
        tokenSource: rep.usageMetrics?.tokenSource ?? 'none',
        estimatedUsdCost: rep.usageMetrics?.estimatedUsdCost ?? 0,
        baselineMs: rep.usageMetrics?.baselineMs ?? 0,
        mutantExecMs: rep.usageMetrics?.mutantExecMs ?? 0,
        llmMs: rep.usageMetrics?.llmMs ?? 0,
        verificationMs: rep.usageMetrics?.verificationMs ?? 0,
        totalDurationMs: rep.totalDurationMs ?? wallMs
      };
      results.push(row);
      console.log(
        `  ${c.id.padEnd(12)} bugs=${row.provenBugsCount} gaps=${row.provenGapsCount} verTests=${row.verifiedTestsCount} ` +
          `verFixes=${row.verifiedFixesCount} calls=${row.llmCallsCount} tok=${row.totalTokens}(${row.tokenSource}) ` +
          `llm=${(row.llmMs / 1000).toFixed(1)}s total=${(row.totalDurationMs / 1000).toFixed(1)}s`
      );
    } finally {
      execFileSync('git', ['checkout', '--', '.'], { cwd: repoDir, stdio: 'pipe', windowsHide: true });
    }
  }

  const outPath = path.join(ROOT, 'bench', 'direct-http-latency-results.json');
  const meanTotalMs = Number(
    (results.reduce((a, r) => a + Number(r.totalDurationMs ?? 0), 0) / Math.max(1, results.length)).toFixed(1)
  );
  const meanLlmMs = Number(
    (results.reduce((a, r) => a + Number(r.llmMs ?? 0), 0) / Math.max(1, results.length)).toFixed(1)
  );
  fs.writeFileSync(
    outPath,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        frozenBundleSha256: actualSha,
        llmUrl: LLM_URL,
        llmModel: LLM_MODEL,
        meanTotalMs,
        meanLlmMs,
        priorLocalAgyMeanTotalMs: 137520.6,
        speedupVsLocalAgy: Number((137520.6 / Math.max(1, meanTotalMs)).toFixed(2)),
        results
      },
      null,
      2
    ) + '\n',
    'utf8'
  );
  console.log(`\nSaved direct HTTP latency results -> ${outPath} (mean total=${(meanTotalMs / 1000).toFixed(1)}s, llm=${(meanLlmMs / 1000).toFixed(1)}s)`);
}

main();
