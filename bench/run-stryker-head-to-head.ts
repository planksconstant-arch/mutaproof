/**
 * Real Head-to-Head Benchmark: Frozen Conclave v4.0 vs. StrykerJS 10.1.1 (`@stryker-mutator/core`)
 * on the exact same 4 PR diffs in `vercel/ms` (`src/index.ts`, Jest 30).
 *
 * Compares apples-to-apples (both scoped strictly to the changed diff line(s)):
 *   - Wall-clock speed
 *   - Mutants evaluated & surviving mutant detection
 *   - Differential PR crash / behavioral drift detection (what StrykerJS fundamentally cannot do)
 *   - Clean-PR false-positive rate
 */

import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

interface H2HCase {
  id: string;
  label: 'BUGGY' | 'CLEAN';
  description: string;
  mutateRange: string;
  search: string;
  replace: string;
}

const ROOT = path.resolve(import.meta.dirname, '..');
const BUNDLE_PATH = path.join(ROOT, 'packages', 'check-diff', 'dist', 'conclave-diff.cjs');
const MS_DIR = path.join(os.tmpdir(), 'conclave-held-out-eval', 'ms');
const STRYKER_BIN = path.join(MS_DIR, 'node_modules', '@stryker-mutator', 'core', 'bin', 'stryker');

const CASES: H2HCase[] = [
  {
    id: 'ms-bug-1',
    label: 'BUGGY',
    description: 'Calls `(options.long as boolean).valueOf()` when `options` is provided — crashes with TypeError when `options = {}`',
    mutateRange: 'src/index.ts:230-230',
    search: '  return options?.long ? fmtLong(ms) : fmtShort(ms);',
    replace: '  return options && (options.long as boolean).valueOf() ? fmtLong(ms) : fmtShort(ms);'
  },
  {
    id: 'ms-bug-2',
    label: 'BUGGY',
    description: 'Changes `msAbs >= n * 1.5` to `msAbs > n * 1.5` in plural() — exact 1.5x boundary formats singular instead of plural',
    mutateRange: 'src/index.ts:242-242',
    search: '  const isPlural = msAbs >= n * 1.5;',
    replace: '  const isPlural = msAbs > n * 1.5;'
  },
  {
    id: 'ms-bug-3',
    label: 'BUGGY',
    description: 'Changes `str.length > 100` to `str.length >= 100` in parse() — rejects valid 100-char string',
    mutateRange: 'src/index.ts:72-72',
    search: "  if (typeof str !== 'string' || str.length === 0 || str.length > 100) {",
    replace: "  if (typeof str !== 'string' || str.length === 0 || str.length >= 100) {"
  },
  {
    id: 'ms-clean-1',
    label: 'CLEAN',
    description: 'Clean typeof local variable extraction in ms()',
    mutateRange: 'src/index.ts:54-57',
    search: "  if (typeof value === 'string') {\n    return parse(value);\n  } else if (typeof value === 'number') {",
    replace: "  const valueType = typeof value;\n  if (valueType === 'string') {\n    return parse(value);\n  } else if (valueType === 'number') {"
  }
];

function resetMs(): void {
  execFileSync('git', ['checkout', '--', 'src/index.ts'], { cwd: MS_DIR, stdio: 'pipe', windowsHide: true });
  fs.rmSync(path.join(MS_DIR, 'reports'), { recursive: true, force: true });
  fs.rmSync(path.join(MS_DIR, '.stryker-tmp'), { recursive: true, force: true });
  fs.rmSync(path.join(MS_DIR, 'stryker.conclave.json'), { force: true });
}

function applyDiff(c: H2HCase): void {
  const abs = path.join(MS_DIR, 'src', 'index.ts');
  const raw = fs.readFileSync(abs, 'utf8');
  const usesCrlf = raw.includes('\r\n');
  const search = usesCrlf ? c.search.replace(/\r?\n/g, '\r\n') : c.search;
  const replace = usesCrlf ? c.replace.replace(/\r?\n/g, '\r\n') : c.replace;
  if (!raw.includes(search)) throw new Error(`[${c.id}] search snippet not found`);
  fs.writeFileSync(abs, raw.replace(search, replace), 'utf8');
}

function runStryker(c: H2HCase): {
  durationMs: number;
  mutantsTotal: number;
  killed: number;
  survived: number;
  mutationScore: number;
  detectedIssue: boolean;
  error?: string;
} {
  const cfgPath = path.join(MS_DIR, 'stryker.conclave.json');
  const reportPath = path.join(MS_DIR, 'reports', 'mutation', 'mutation.json');
  fs.writeFileSync(
    cfgPath,
    JSON.stringify({
      testRunner: 'jest',
      jest: { configFile: 'jest.config.ts', enableFindRelatedTests: true },
      coverageAnalysis: 'off',
      mutate: [c.mutateRange],
      reporters: ['json'],
      jsonReporter: { fileName: 'reports/mutation/mutation.json' },
      concurrency: 2,
      disableTypeChecks: false,
      checkers: []
    }),
    'utf8'
  );
  const t0 = performance.now();
  const res = spawnSync(process.execPath, [STRYKER_BIN, 'run', 'stryker.conclave.json'], {
    cwd: MS_DIR,
    encoding: 'utf8',
    timeout: 180_000,
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true
  });
  const durationMs = Number((performance.now() - t0).toFixed(1));
  if (!fs.existsSync(reportPath)) {
    return {
      durationMs,
      mutantsTotal: 0,
      killed: 0,
      survived: 0,
      mutationScore: 0,
      detectedIssue: false,
      error: `exit=${res.status} out=${(res.stdout + '\n' + res.stderr).slice(0, 400)}`
    };
  }
  const rep = JSON.parse(fs.readFileSync(reportPath, 'utf8')) as {
    files?: Record<string, { mutants?: Array<{ status?: string }> }>;
  };
  const allMutants = Object.values(rep.files ?? {}).flatMap((f) => f.mutants ?? []);
  const killed = allMutants.filter((m) => m.status === 'Killed' || m.status === 'Timeout').length;
  const survived = allMutants.filter((m) => m.status === 'Survived' || m.status === 'NoCoverage').length;
  const denom = killed + survived;
  return {
    durationMs,
    mutantsTotal: denom,
    killed,
    survived,
    mutationScore: denom > 0 ? Number((killed / denom).toFixed(4)) : 1,
    detectedIssue: survived > 0
  };
}

function runConclave(c: H2HCase): {
  durationMs: number;
  mutantsTotal: number;
  killed: number;
  provenBugs: number;
  provenGaps: number;
  inlineComments: number;
  detectedIssue: boolean;
  signalKinds: string[];
} {
  const testCmd = `"${process.execPath}" node_modules/jest/bin/jest.js --env node`;
  const t0 = performance.now();
  const res = spawnSync(process.execPath, [BUNDLE_PATH, '--diff', 'HEAD', '--test', testCmd, '--max-comments', '3'], {
    cwd: MS_DIR,
    encoding: 'utf8',
    timeout: 120_000,
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true
  });
  const durationMs = Number((performance.now() - t0).toFixed(1));
  const s = res.stdout.indexOf('{');
  const e = res.stdout.lastIndexOf('}');
  const rep = JSON.parse(res.stdout.slice(s, e + 1)) as {
    validFaultsEvaluated?: number;
    killedCount?: number;
    provenProductionBugs?: Array<{ source?: string; errorSignature?: string }>;
    provenUncaughtFaults?: Array<{ category?: string }>;
    githubReview?: { comments?: unknown[] };
    totalDurationMs?: number;
  };
  const bugs = rep.provenProductionBugs ?? [];
  const gaps = rep.provenUncaughtFaults ?? [];
  const signalKinds = [
    ...bugs.map((b) => `BUG:${b.source}`),
    ...gaps.map((g) => `GAP:${g.category}`)
  ];
  return {
    durationMs: Number(rep.totalDurationMs ?? durationMs),
    mutantsTotal: Number(rep.validFaultsEvaluated ?? 0),
    killed: Number(rep.killedCount ?? 0),
    provenBugs: bugs.length,
    provenGaps: gaps.length,
    inlineComments: (rep.githubReview?.comments ?? []).length,
    detectedIssue: bugs.length > 0 || gaps.length > 0,
    signalKinds
  };
}

function main(): void {
  const args = new Set(process.argv.slice(2));
  const bundleSha = crypto.createHash('sha256').update(fs.readFileSync(BUNDLE_PATH)).digest('hex').toUpperCase();
  const strykerVer = execFileSync(process.execPath, [STRYKER_BIN, '--version'], {
    cwd: MS_DIR,
    encoding: 'utf8',
    windowsHide: true
  }).trim();
  const outPath = path.join(ROOT, 'bench', 'stryker-head-to-head-results.json');
  const prevStrykerById = new Map<string, ReturnType<typeof runStryker>>();
  if (args.has('--reuse-stryker') && fs.existsSync(outPath)) {
    const prev = JSON.parse(fs.readFileSync(outPath, 'utf8')) as {
      rows?: Array<{ id: string; stryker: ReturnType<typeof runStryker> }>;
    };
    for (const r of prev.rows ?? []) prevStrykerById.set(r.id, r.stryker);
  }
  console.log(`Head-to-Head: Frozen Conclave v4.0 (${bundleSha.slice(0, 12)}) vs StrykerJS ${strykerVer} on vercel/ms`);

  const rows = [];
  for (const c of CASES) {
    resetMs();
    try {
      applyDiff(c);
      const conclave = runConclave(c);
      const stryker = prevStrykerById.get(c.id) ?? runStryker(c);
      rows.push({ id: c.id, label: c.label, description: c.description, conclave, stryker });
      console.log(
        `  ${c.id.padEnd(11)} [${c.label.padEnd(5)}] | ` +
          `Conclave: detected=${conclave.detectedIssue} bugs=${conclave.provenBugs} gaps=${conclave.provenGaps} (${(conclave.durationMs / 1000).toFixed(1)}s) [${conclave.signalKinds.join(', ')}] | ` +
          `Stryker: detected=${stryker.detectedIssue} surv=${stryker.survived}/${stryker.mutantsTotal} (${(stryker.durationMs / 1000).toFixed(1)}s)` +
          (stryker.error ? ` ERR=${stryker.error.slice(0, 120)}` : '')
      );
    } finally {
      resetMs();
    }
  }

  fs.writeFileSync(
    outPath,
    JSON.stringify({ generatedAt: new Date().toISOString(), frozenBundleSha256: bundleSha, strykerVersion: strykerVer, rows }, null, 2) + '\n',
    'utf8'
  );
  console.log(`\nSaved Stryker head-to-head -> ${outPath}`);
}

main();
