/**
 * Live Active Open-PR Bug Hunt & Zero-Homework Verification (`bench/run-open-pr-hunt.ts`):
 *
 * Runs the ACTUAL zero-dependency bundled Conclave v3.1 (`packages/check-diff/dist/conclave-diff.cjs`)
 * with single-shot batched `--local-agy` (`gemini-4-hydrogen-low`) across 7 REAL, currently OPEN,
 * unmerged PRs on famous OSS repositories (`honojs/hono`, `encode/httpx`, `Textualize/rich`, `urllib3/urllib3`).
 *
 * For each open PR:
 *   1. Checks out the PR head detached in-place (preserving local `node_modules`/`.venv`) and ALWAYS restores original HEAD in `finally`.
 *   2. Executes `--diff <prRef>~1 --intent "<PR title>" --local-agy` (Differential Dodgy-Diff + Active Fuzzer + Warm Runner ACH + Batched Survivor Triage/Zero-Homework Test Synthesis + 3-Phase VERIFIED_FIX).
 *   3. Records every mechanically proven bug, 1-click verified fix, 1-click verified regression test, and wall-clock time.
 */

import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { promisify } from 'node:util';
import { discoverPythonToolchain } from '../packages/check-diff/dist/index.js';

const execFileAsync = promisify(execFile);

interface OpenPrTarget {
  repoKey: string;
  repo: string;
  number: number;
  url: string;
  title: string;
  targetFiles: string[];
  explicitTestCmd?: (cwd: string, globalPy: string) => string;
}

async function main(): Promise<void> {
  const base = path.join(os.tmpdir(), 'conclave-popular-oss-field-test');
  const bundle = path.resolve('packages/check-diff/dist/conclave-diff.cjs');
  const globalPy = discoverPythonToolchain().pytestPythonBin ?? 'python';

  const targets: OpenPrTarget[] = [
    {
      repoKey: 'hono',
      repo: 'honojs/hono',
      number: 5629,
      url: 'https://github.com/honojs/hono/pull/5629',
      title: 'feat: compose middleware in onError() and notFound()',
      targetFiles: ['src/hono-base.ts'],
      explicitTestCmd: (cwd) => `"${process.execPath}" "${path.join(cwd, 'node_modules', 'vitest', 'vitest.mjs')}" run src/hono.test.ts`
    },
    {
      repoKey: 'httpx',
      repo: 'encode/httpx',
      number: 3890,
      url: 'https://github.com/encode/httpx/pull/3890',
      title: "Fix _parse_header_links() when parameter value contains '='",
      targetFiles: ['httpx/_models.py'],
      explicitTestCmd: (cwd) => `"${path.join(cwd, '.venv', 'Scripts', 'python.exe')}" -m pytest -q --noconftest tests/models/test_headers.py tests/models/test_responses.py`
    },
    {
      repoKey: 'httpx',
      repo: 'encode/httpx',
      number: 3889,
      url: 'https://github.com/encode/httpx/pull/3889',
      title: 'Bound the memory of decoding compressed responses (CVE-2026-142228)',
      targetFiles: ['httpx/_decoders.py'],
      explicitTestCmd: (cwd) => `"${path.join(cwd, '.venv', 'Scripts', 'python.exe')}" -m pytest -q --noconftest tests/test_decoders.py`
    },
    {
      repoKey: 'httpx',
      repo: 'encode/httpx',
      number: 3883,
      url: 'https://github.com/encode/httpx/pull/3883',
      title: 'Raise InvalidURL for out-of-range ports',
      targetFiles: ['httpx/_urlparse.py'],
      explicitTestCmd: (cwd) => `"${path.join(cwd, '.venv', 'Scripts', 'python.exe')}" -m pytest -q --noconftest tests/models/test_url.py`
    },
    {
      repoKey: 'rich',
      repo: 'Textualize/rich',
      number: 4110,
      url: 'https://github.com/Textualize/rich/pull/4110',
      title: 'Fix hyperlinks being split into multiple links when text is highlighted',
      targetFiles: ['rich/style.py'],
      explicitTestCmd: (_cwd, py) => `"${py}" -m pytest -q tests/test_text.py tests/test_style.py`
    },
    {
      repoKey: 'rich',
      repo: 'Textualize/rich',
      number: 4182,
      url: 'https://github.com/Textualize/rich/pull/4182',
      title: 'Skip hidden line-range syntax prefix text',
      targetFiles: ['rich/syntax.py'],
      explicitTestCmd: (_cwd, py) => `"${py}" -m pytest -q tests/test_syntax.py`
    },
    {
      repoKey: 'urllib3',
      repo: 'urllib3/urllib3',
      number: 5338,
      url: 'https://github.com/urllib3/urllib3/pull/5338',
      title: 'Strip bytes-named sensitive headers on cross-host redirects',
      targetFiles: ['src/urllib3/poolmanager.py'],
      explicitTestCmd: (cwd) => `"${path.join(cwd, '.venv', 'Scripts', 'python.exe')}" -m pytest -q --noconftest test/test_poolmanager.py`
    }
  ];

  const results: any[] = [];

  for (const pr of targets) {
    const cwd = path.join(base, pr.repoKey);
    const prRef = `refs/conclave-prs/pr-${pr.number}`;
    const { stdout: origBranchOut } = await execFileAsync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd, windowsHide: true });
    const { stdout: origShaOut } = await execFileAsync('git', ['rev-parse', 'HEAD'], { cwd, windowsHide: true });
    const restoreRef = origBranchOut.trim() !== 'HEAD' ? origBranchOut.trim() : origShaOut.trim();

    const t0 = performance.now();
    try {
      await execFileAsync('git', ['checkout', '--detach', '-f', prRef], { cwd, windowsHide: true });
      const { stdout: headShaOut } = await execFileAsync('git', ['rev-parse', '--short', 'HEAD'], { cwd, windowsHide: true });
      const { stdout: baseShaOut } = await execFileAsync('git', ['rev-parse', '--short', 'HEAD~1'], { cwd, windowsHide: true });

      const cliArgs = [
        bundle,
        '--diff',
        'HEAD~1',
        '--intent',
        pr.title,
        '--local-agy',
        '--llm-model',
        'gemini-4-hydrogen-low',
        '--max-ast',
        '4',
        '--max-semantic',
        '3',
        '--concurrency',
        '1',
        ...pr.targetFiles
      ];
      if (pr.explicitTestCmd) {
        cliArgs.push('--test', pr.explicitTestCmd(cwd, globalPy));
      }

      let parsed: any = null;
      let exitCode = 0;
      let errMsg = '';
      try {
        const { stdout } = await execFileAsync(process.execPath, cliArgs, {
          cwd,
          timeout: 160_000,
          windowsHide: true,
          maxBuffer: 12 * 1024 * 1024
        });
        parsed = JSON.parse(stdout);
      } catch (err: any) {
        exitCode = typeof err.code === 'number' ? err.code : 1;
        errMsg = `${err.stderr ?? ''}\n${err.message ?? ''}`.trim().slice(0, 400);
        try {
          if (err.stdout) parsed = JSON.parse(err.stdout);
        } catch {
          parsed = null;
        }
      }

      const row = {
        repo: pr.repo,
        prNumber: pr.number,
        url: pr.url,
        title: pr.title,
        headSha: headShaOut.trim(),
        baseSha: baseShaOut.trim(),
        targetFiles: pr.targetFiles,
        exitCode,
        baselinePassed: Boolean(parsed?.baselineTestsPassed),
        runnerMode: parsed?.usedWarmPythonRunner
          ? 'warm-pytest'
          : parsed?.usedWarmVitestRunner
            ? 'warm-vitest'
            : parsed?.usedWarmJestRunner
              ? 'warm-jest'
              : parsed
                ? 'subprocess'
                : 'failed',
        crossFileSymbolsResolved: parsed?.crossFileSymbolsResolved ?? 0,
        validFaultsEvaluated: parsed?.validFaultsEvaluated ?? 0,
        killScore: parsed?.effectiveKillScore ?? 0,
        provenBugsCount: parsed?.provenProductionBugs?.length ?? 0,
        verifiedFixesCount: parsed?.verifiedFixesCount ?? 0,
        verifiedRegressionTestsCount: parsed?.verifiedRegressionTestsCount ?? 0,
        inlineCommentsCount: parsed?.githubReview?.comments?.length ?? 0,
        durationSec: Number(((performance.now() - t0) / 1000).toFixed(2)),
        provenProductionBugs: parsed?.provenProductionBugs ?? [],
        provenUncaughtFaults: (parsed?.provenUncaughtFaults ?? []).map((f: any) => ({
          id: f.id,
          filePath: f.filePath,
          line: f.line,
          category: f.category,
          source: f.source,
          description: f.description,
          equivalenceReason: f.equivalenceReason,
          suggestedTestVerified: f.suggestedTestVerified,
          suggestedTestVerificationStatus: f.suggestedTestVerificationStatus,
          suggestedTestCode: f.suggestedTestCode
        })),
        githubReview: parsed?.githubReview ?? null,
        ...(errMsg ? { error: errMsg } : {})
      };
      results.push(row);
      console.log(
        `[${pr.repo}#${pr.number}] baseline=${row.baselinePassed} runner=${row.runnerMode} bugs=${row.provenBugsCount} fixes=${row.verifiedFixesCount} verifiedTests=${row.verifiedRegressionTestsCount} uncaught=${row.provenUncaughtFaults.length} (${row.durationSec}s)`
      );
    } finally {
      await execFileAsync('git', ['checkout', '-f', restoreRef], { cwd, windowsHide: true }).catch(() => undefined);
    }
  }

  const outJson = {
    suite: 'conclave-v3.1-live-open-pr-hunt',
    executable: 'packages/check-diff/dist/conclave-diff.cjs (0 runtime deps)',
    llmModel: 'agy:gemini-4-hydrogen-low (single-shot batched)',
    executedAt: new Date().toISOString(),
    results
  };

  await fs.writeFile(
    path.resolve('bench/live-open-pr-hunt-results.json'),
    JSON.stringify(outJson, null, 2) + '\n',
    'utf8'
  );
  console.log('\nDONE! Wrote bench/live-open-pr-hunt-results.json');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
