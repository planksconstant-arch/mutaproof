/**
 * Popular OSS Field Test (`bench/run-popular-oss-field-test.ts`):
 *
 * Executes the ACTUAL zero-dependency bundled executable (`packages/check-diff/dist/conclave-diff.cjs`)
 * cold across 6 fresh, massively popular actively maintained OSS repositories (3 TypeScript + 3 Python):
 *   1. `honojs/hono` (TypeScript — Vitest 5 / Vite+) — core URL parser & recent commit `a325a49` (`body.ts`)
 *   2. `pmndrs/zustand` (TypeScript — Vitest 5.1.2 + React) — core store `src/vanilla.ts`
 *   3. `ai/nanoid` (JavaScript/ESM — `node --test`) — recent commit `055d170` (`index.js`)
 *   4. `urllib3/urllib3` (Python — `.venv` + `pytest`) — core URL parser & response `d9f9b0a`
 *   5. `encode/httpx` (Python — `.venv` + `pytest`) — async/typed HTTP auth & URLs (`httpx/_urls.py`)
 *   6. `Textualize/rich` (Python — `pytest`) — pure-Python `rich/markup.py` / `rich/_ratio.py`
 */

import { execFile } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { promisify } from 'node:util';
import { discoverPythonToolchain } from '../packages/check-diff/dist/index.js';

const execFileAsync = promisify(execFile);

interface FieldRunResult {
  id: string;
  repo: string;
  headSha: string;
  ecosystem: string;
  target: string;
  exitCode: number;
  baselinePassed: boolean;
  runnerMode: string;
  crossFileSymbols: number;
  provenBugsCount: number;
  provenBugs: Array<{
    filePath: string;
    line: number;
    source: string;
    title: string;
    errorSignature: string;
    hasVerifiedFix: boolean;
  }>;
  uncaughtFaultsCount: number;
  killScore: number;
  inlineComments: number;
  durationSec: number;
  rawError?: string;
}

async function gitSha(repoDir: string): Promise<string> {
  try {
    const { stdout } = await execFileAsync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: repoDir,
      windowsHide: true
    });
    return stdout.trim();
  } catch {
    return 'unknown';
  }
}

async function runBundle(
  cwd: string,
  cliArgs: string[]
): Promise<{ exitCode: number; parsed: any; stderr: string; durationSec: number }> {
  const bundle = path.resolve('packages/check-diff/dist/conclave-diff.cjs');
  const t0 = performance.now();
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [bundle, ...cliArgs], {
      cwd,
      timeout: 180_000,
      windowsHide: true,
      maxBuffer: 12 * 1024 * 1024
    });
    return {
      exitCode: 0,
      parsed: JSON.parse(stdout),
      stderr: (stderr ?? '').trim(),
      durationSec: Number(((performance.now() - t0) / 1000).toFixed(2))
    };
  } catch (err: any) {
    let parsed: any = null;
    try {
      if (err.stdout) parsed = JSON.parse(err.stdout);
    } catch {
      parsed = null;
    }
    return {
      exitCode: typeof err.code === 'number' ? err.code : 1,
      parsed,
      stderr: `${err.stderr ?? ''}\n${err.message ?? ''}`.trim().slice(0, 600),
      durationSec: Number(((performance.now() - t0) / 1000).toFixed(2))
    };
  }
}

function summarizeRunner(parsed: any): string {
  if (!parsed) return 'failed';
  if (parsed.usedWarmPythonRunner) return 'warm-pytest';
  if (parsed.usedWarmVitestRunner) return 'warm-vitest';
  if (parsed.usedWarmJestRunner) return 'warm-jest';
  return 'subprocess';
}

function toFieldResult(
  id: string,
  repo: string,
  headSha: string,
  ecosystem: string,
  target: string,
  r: { exitCode: number; parsed: any; stderr: string; durationSec: number }
): FieldRunResult {
  const p = r.parsed;
  const bugs = Array.isArray(p?.provenProductionBugs) ? p.provenProductionBugs : [];
  return {
    id,
    repo,
    headSha,
    ecosystem,
    target,
    exitCode: r.exitCode,
    baselinePassed: Boolean(p?.baselineTestsPassed),
    runnerMode: summarizeRunner(p),
    crossFileSymbols: p?.crossFileSymbolsResolved ?? 0,
    provenBugsCount: bugs.length,
    provenBugs: bugs.map((b: any) => ({
      filePath: b.filePath,
      line: b.line,
      source: b.source,
      title: b.title,
      errorSignature: b.errorSignature,
      hasVerifiedFix: Boolean(b.verifiedFix)
    })),
    uncaughtFaultsCount: Array.isArray(p?.provenUncaughtFaults) ? p.provenUncaughtFaults.length : 0,
    killScore: p?.effectiveKillScore ?? 0,
    inlineComments: p?.githubReview?.comments?.length ?? 0,
    durationSec: r.durationSec,
    ...(p ? {} : { rawError: r.stderr })
  };
}

async function main(): Promise<void> {
  const base = path.join(os.tmpdir(), 'conclave-popular-oss-field-test');
  const globalPy = discoverPythonToolchain().pytestPythonBin ?? 'python';
  const results: FieldRunResult[] = [];

  // 1. honojs/hono (TypeScript, Vitest 5 / Vite+)
  {
    const dir = path.join(base, 'hono');
    const sha = await gitSha(dir);
    const r = await runBundle(dir, [
      'src/utils/url.ts',
      '--max-ast',
      '4',
      '--max-semantic',
      '2',
      '--concurrency',
      '1'
    ]);
    results.push(toFieldResult('hono', 'honojs/hono', sha, 'TypeScript / Vitest 5', 'src/utils/url.ts (auto-detect)', r));
  }

  // 2. pmndrs/zustand (TypeScript, Vitest 5.1.2 + React .tsx)
  {
    const dir = path.join(base, 'zustand');
    const sha = await gitSha(dir);
    const r = await runBundle(dir, [
      'src/vanilla.ts',
      '--test',
      `${process.execPath} node_modules/vitest/vitest.mjs run tests/basic.test.tsx`,
      '--max-ast',
      '4',
      '--max-semantic',
      '2',
      '--concurrency',
      '1'
    ]);
    results.push(toFieldResult('zustand', 'pmndrs/zustand', sha, 'TypeScript / Vitest 5.1', 'src/vanilla.ts (tests/basic.test.tsx)', r));
  }

  // 3. ai/nanoid (JavaScript ESM, node --test, real recent commit 055d170)
  {
    const dir = path.join(base, 'nanoid');
    const sha = await gitSha(dir);
    const r = await runBundle(dir, [
      'index.js',
      '--test',
      `${process.execPath} --test test/index.test.js`,
      '--max-ast',
      '4',
      '--max-semantic',
      '2',
      '--concurrency',
      '1'
    ]);
    results.push(toFieldResult('nanoid', 'ai/nanoid', sha, 'JavaScript ESM / node:test', 'index.js (node --test)', r));
  }

  // 4. urllib3/urllib3 (Python .venv + pytest, real core URL parser)
  {
    const dir = path.join(base, 'urllib3');
    const sha = await gitSha(dir);
    const venvPy = path.join(dir, '.venv', 'Scripts', 'python.exe');
    const pyBin = fsSync.existsSync(venvPy) ? venvPy : globalPy;
    const r = await runBundle(dir, [
      'src/urllib3/util/url.py',
      '--test',
      `${pyBin} -m pytest -q --noconftest test/test_util.py`,
      '--max-ast',
      '4',
      '--max-semantic',
      '2',
      '--concurrency',
      '1'
    ]);
    results.push(toFieldResult('urllib3', 'urllib3/urllib3', sha, 'Python / pytest (.venv)', 'src/urllib3/util/url.py', r));
  }

  // 5. encode/httpx (Python .venv + pytest, typed HTTP client URLs)
  {
    const dir = path.join(base, 'httpx');
    const sha = await gitSha(dir);
    const venvPy = path.join(dir, '.venv', 'Scripts', 'python.exe');
    const pyBin = fsSync.existsSync(venvPy) ? venvPy : globalPy;
    const r = await runBundle(dir, [
      'httpx/_urls.py',
      '--test',
      `${pyBin} -m pytest -q --noconftest tests/models/test_url.py`,
      '--max-ast',
      '4',
      '--max-semantic',
      '2',
      '--concurrency',
      '1'
    ]);
    results.push(toFieldResult('httpx', 'encode/httpx', sha, 'Python / pytest (.venv)', 'httpx/_urls.py', r));
  }

  // 6. Textualize/rich (Python + pytest, pure Python modern typed library)
  {
    const dir = path.join(base, 'rich');
    const sha = await gitSha(dir);
    const r = await runBundle(dir, [
      'rich/markup.py',
      '--max-ast',
      '4',
      '--max-semantic',
      '2',
      '--concurrency',
      '1'
    ]);
    results.push(toFieldResult('rich', 'Textualize/rich', sha, 'Python / pytest (auto-detect)', 'rich/markup.py (auto-detect)', r));
  }

  const outJson = {
    suite: 'conclave-v3-popular-oss-field-test',
    executable: 'packages/check-diff/dist/conclave-diff.cjs (0 runtime deps)',
    executedAt: new Date().toISOString(),
    results
  };

  await fs.writeFile(
    path.resolve('bench/popular-oss-field-test-results.json'),
    JSON.stringify(outJson, null, 2) + '\n',
    'utf8'
  );
  console.log(JSON.stringify(outJson, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
