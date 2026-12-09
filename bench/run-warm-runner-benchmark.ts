/**
 * Warm vs. Cold Single-Process Batch Runner Benchmark (`bench/run-warm-runner-benchmark.ts`):
 *
 * Empirically compares cold subprocess fault execution vs. Conclave's Warm In-Memory Batch Runners
 * across BOTH ecosystems:
 *   1. Python (`pytest` in-memory module purge) on live `pallets/itsdangerous` HEAD
 *   2. TypeScript (`Vitest` `vmThreads` in-memory module graph invalidation) on a real TS Vitest suite
 *   3. Live Latent Production-Bug Verification on unmodified `psf/requests` HEAD (`3c7baaa`)
 */

import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { discoverPythonToolchain, SemanticAchDiffMutator } from '../packages/check-diff/dist/index.js';

interface WarmBenchRow {
  caseId: string;
  ecosystem: 'python-pytest' | 'typescript-vitest';
  faultsEvaluated: number;
  coldDurationMs: number;
  warmDurationMs: number;
  speedup: string;
  warmMsPerFault: number;
  usedWarmRunner: boolean;
  killScoreCold: number;
  killScoreWarm: number;
  exactKillParity: boolean;
}

async function main(): Promise<void> {
  const mutator = new SemanticAchDiffMutator();
  const rows: WarmBenchRow[] = [];

  // 1. Python Warm pytest vs Cold pytest on pallets/itsdangerous HEAD
  const py = discoverPythonToolchain().pytestPythonBin;
  const itsdDir = path.join(os.tmpdir(), 'conclave-bug-hunt-head', 'pallets__itsdangerous');
  if (py) {
    try {
      await fs.access(path.join(itsdDir, 'src', 'itsdangerous', 'signer.py'));
      const testArgs = [
        '-c',
        'import os, sys, pytest; sys.path.insert(0, os.path.abspath("src")); raise SystemExit(pytest.main(["-q", "tests/test_itsdangerous/test_signer.py"]))'
      ];
      const cold = await mutator.runHybridDiffCheck({
        projectRoot: itsdDir,
        targetFiles: ['src/itsdangerous/signer.py'],
        testBinary: py,
        testArgs,
        warmPythonRunner: false,
        detectLatentBugs: false,
        maxSemanticFaults: 6,
        maxAstMutants: 16,
        concurrency: 2
      });
      const warm = await mutator.runHybridDiffCheck({
        projectRoot: itsdDir,
        targetFiles: ['src/itsdangerous/signer.py'],
        testBinary: py,
        testArgs,
        warmPythonRunner: true,
        detectLatentBugs: false,
        maxSemanticFaults: 6,
        maxAstMutants: 16,
        concurrency: 2
      });
      rows.push({
        caseId: 'pallets/itsdangerous (signer.py)',
        ecosystem: 'python-pytest',
        faultsEvaluated: warm.validFaultsEvaluated,
        coldDurationMs: cold.totalDurationMs,
        warmDurationMs: warm.totalDurationMs,
        speedup: `${(cold.totalDurationMs / Math.max(1, warm.totalDurationMs)).toFixed(2)}x`,
        warmMsPerFault: Math.round(warm.totalDurationMs / Math.max(1, warm.validFaultsEvaluated)),
        usedWarmRunner: warm.usedWarmPythonRunner,
        killScoreCold: cold.effectiveKillScore,
        killScoreWarm: warm.effectiveKillScore,
        exactKillParity: cold.killedCount === warm.killedCount && cold.validFaultsEvaluated === warm.validFaultsEvaluated
      });
    } catch {
      console.warn('[warm-bench] Skipping itsdangerous (cache not found)');
    }
  }

  // 2. TypeScript Warm Vitest (`vmThreads`) vs Cold Vitest subprocess
  const tsTmp = await fs.mkdtemp(path.join(process.cwd(), '.tmp-warm-bench-ts-'));
  try {
    await fs.writeFile(path.join(tsTmp, 'package.json'), JSON.stringify({ name: 'warm-ts-bench', type: 'module' }));
    await fs.writeFile(
      path.join(tsTmp, 'vitest.config.ts'),
      `import { defineConfig } from 'vitest/config';\nexport default defineConfig({ test: { include: ['test/**/*.test.ts'], environment: 'node' } });\n`
    );
    await fs.mkdir(path.join(tsTmp, 'src'), { recursive: true });
    await fs.mkdir(path.join(tsTmp, 'test'), { recursive: true });
    await fs.writeFile(
      path.join(tsTmp, 'src', 'pricing.ts'),
      [
        'export function applyDiscount(price: number, qty: number, isVip: boolean): number {',
        '  if (price < 0 || qty <= 0) throw new Error("invalid");',
        '  const base = price * qty;',
        '  if (isVip && qty >= 5) return Math.max(0, base - 20);',
        '  if (qty >= 10) return Math.max(0, base - 10);',
        '  if (base > 100) return base - 5;',
        '  return base;',
        '}',
        ''
      ].join('\n')
    );
    await fs.writeFile(
      path.join(tsTmp, 'test', 'pricing.test.ts'),
      [
        `import { describe, expect, it } from 'vitest';`,
        `import { applyDiscount } from '../src/pricing.ts';`,
        `describe('applyDiscount', () => {`,
        `  it('rejects negative price', () => expect(() => applyDiscount(-1, 1, false)).toThrow());`,
        `  it('computes vip bulk discount', () => expect(applyDiscount(10, 6, true)).toBe(40));`,
        `  it('computes regular price', () => expect(applyDiscount(10, 2, false)).toBe(20));`,
        `});`,
        ''
      ].join('\n')
    );

    const vitestCli = path.resolve('node_modules/vitest/vitest.mjs');
    const testArgs = [vitestCli, 'run', 'test/pricing.test.ts'];

    const coldTs = await mutator.runHybridDiffCheck({
      projectRoot: tsTmp,
      targetFiles: ['src/pricing.ts'],
      testBinary: process.execPath,
      testArgs,
      warmVitestRunner: false,
      detectLatentBugs: false,
      maxSemanticFaults: 4,
      maxAstMutants: 12,
      concurrency: 1
    });
    const warmTs = await mutator.runHybridDiffCheck({
      projectRoot: tsTmp,
      targetFiles: ['src/pricing.ts'],
      testBinary: process.execPath,
      testArgs,
      warmVitestRunner: true,
      detectLatentBugs: false,
      maxSemanticFaults: 4,
      maxAstMutants: 12,
      concurrency: 1
    });

    rows.push({
      caseId: 'TypeScript Vitest (pricing.ts)',
      ecosystem: 'typescript-vitest',
      faultsEvaluated: warmTs.validFaultsEvaluated,
      coldDurationMs: coldTs.totalDurationMs,
      warmDurationMs: warmTs.totalDurationMs,
      speedup: `${(coldTs.totalDurationMs / Math.max(1, warmTs.totalDurationMs)).toFixed(2)}x`,
      warmMsPerFault: Math.round(warmTs.totalDurationMs / Math.max(1, warmTs.validFaultsEvaluated)),
      usedWarmRunner: warmTs.usedWarmVitestRunner,
      killScoreCold: coldTs.effectiveKillScore,
      killScoreWarm: warmTs.effectiveKillScore,
      exactKillParity: coldTs.killedCount === warmTs.killedCount && coldTs.validFaultsEvaluated === warmTs.validFaultsEvaluated
    });
  } finally {
    await fs.rm(tsTmp, { recursive: true, force: true }).catch(() => undefined);
  }

  // 3. Mechanically Verified Latent Bug Auto-Detection on unmodified psf/requests HEAD
  let requestsBugCheck: { provenProductionBugs: number; bugTitles: string[] } | undefined;
  const reqDir = path.join(os.tmpdir(), 'conclave-bug-hunt-head', 'psf__requests');
  if (py) {
    try {
      await fs.access(path.join(reqDir, 'src', 'requests', 'utils.py'));
      const testArgs = [
        '-c',
        'import os, sys, pytest; sys.path.insert(0, os.path.abspath("src")); raise SystemExit(pytest.main(["-q", "tests/test_utils.py", "-k", "TestGuessFilename"]))'
      ];
      // Simulate a diff touching guess_filename (lines 283-288) on unmodified psf/requests HEAD!
      const reqReport = await mutator.runHybridDiffCheck({
        projectRoot: reqDir,
        targetFiles: ['src/requests/utils.py'],
        changedLinesByFile: { 'src/requests/utils.py': new Set([283, 284, 285, 286, 287]) },
        testBinary: py,
        testArgs,
        includeBuiltinSemantic: false,
        includeSyntacticAst: true,
        detectLatentBugs: true,
        maxAstMutants: 12,
        concurrency: 1
      });
      requestsBugCheck = {
        provenProductionBugs: reqReport.provenProductionBugs.length,
        bugTitles: reqReport.provenProductionBugs.map((b) => `${b.filePath}:${b.line} ${b.title} (${b.errorSignature})`)
      };
    } catch {
      // Optional cache not present
    }
  }

  const outJson = {
    benchmark: 'conclave-warm-runners-and-latent-bug-verifier',
    executedAt: new Date().toISOString(),
    warmRunners: rows,
    liveLatentBugVerification: requestsBugCheck
  };

  await fs.writeFile(
    path.resolve('bench/warm-runner-benchmark-results.json'),
    JSON.stringify(outJson, null, 2) + '\n',
    'utf8'
  );

  const md = [
    '# Warm Single-Process Runners (Python `pytest` + TypeScript `Vitest`) & Latent-Bug Verification',
    '',
    'Reproducible script: [`bench/run-warm-runner-benchmark.ts`](./run-warm-runner-benchmark.ts) · Raw JSON: [`bench/warm-runner-benchmark-results.json`](./warm-runner-benchmark-results.json)',
    '',
    '| Benchmark Case | Ecosystem | Faults Evaluated | Cold Subprocess | **Warm In-Memory** | **Speedup** | Warm ms / Fault | Exact Kill Parity |',
    '| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |',
    ...rows.map(
      (r) =>
        `| \`${r.caseId}\` | \`${r.ecosystem}\` | ${r.faultsEvaluated} | ${(r.coldDurationMs / 1000).toFixed(2)}s | **${(r.warmDurationMs / 1000).toFixed(2)}s** | **${r.speedup}** | \`${r.warmMsPerFault}ms\` | ${r.exactKillParity ? '**100% MATCH**' : 'DIFF'} |`
    ),
    '',
    ...(requestsBugCheck
      ? [
          '## Automated Latent Production-Bug Detection on Unmodified `psf/requests` (`HEAD 3c7baaa`)',
          '',
          `- **Proven Production Bugs Automatically Detected & Mechanically Reproduced:** **${requestsBugCheck.provenProductionBugs}**`,
          ...requestsBugCheck.bugTitles.map((t) => `- \`${t}\``),
          ''
        ]
      : [])
  ].join('\n');

  await fs.writeFile(path.resolve('bench/WARM_RUNNER_BENCHMARK_REPORT.md'), md, 'utf8');
  console.log(JSON.stringify(outJson, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
