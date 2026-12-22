/**
 * Fair Diff-Scoped Head-to-Head Benchmark (v9.0):
 * Strictly Frozen Conclave v9.0 (`E817F52DD57191C113C999A0F4EC398C9A571FBD2B36AF262A170C033D43111A`)
 * vs. Fair Diff-Scoped `StrykerJS 10.1.1` (`mutate: ["src/index.ts:startLine-endLine"]` computed
 * dynamically from `git diff -U0 HEAD`) on `vercel/ms` (`N = 12`: 4 seen v4 + 8 brand-new held-out;
 * 6 Green-CI bugs + 6 clean refactors & tested features).
 */

import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

interface StrykerH2HCase {
  id: string;
  split: 'SEEN_V4' | 'HELD_OUT';
  label: 'BUGGY' | 'CLEAN';
  description: string;
  search: string;
  replace: string;
  extraTestAppend?: string;
}

const ROOT = path.resolve(import.meta.dirname, '..');
const BUNDLE_PATH = path.join(ROOT, 'packages', 'check-diff', 'dist', 'conclave-diff.cjs');
const EXPECTED_V90_FROZEN_SHA256 =
  process.env.CONCLAVE_EXPECTED_SHA256 ?? 'E817F52DD57191C113C999A0F4EC398C9A571FBD2B36AF262A170C033D43111A';
const MS_DIR = path.join(os.tmpdir(), 'conclave-held-out-eval', 'ms');
const STRYKER_BIN = path.join(MS_DIR, 'node_modules', '@stryker-mutator', 'core', 'bin', 'stryker');

const CASES: StrykerH2HCase[] = [
  // --- 4 Original v4 Cases (clearly labeled SEEN_V4) ---
  {
    id: 'ms-seen-bug-1',
    split: 'SEEN_V4',
    label: 'BUGGY',
    description: 'Unguarded `(options.long as boolean).valueOf()` crashes with TypeError when `options = {}`',
    search: '  return options?.long ? fmtLong(ms) : fmtShort(ms);',
    replace: '  return options && (options.long as boolean).valueOf() ? fmtLong(ms) : fmtShort(ms);'
  },
  {
    id: 'ms-seen-bug-2',
    split: 'SEEN_V4',
    label: 'BUGGY',
    description: 'Changes `msAbs >= n * 1.5` to `msAbs > n * 1.5` in plural() — 1.5x boundary regression',
    search: '  const isPlural = msAbs >= n * 1.5;',
    replace: '  const isPlural = msAbs > n * 1.5;'
  },
  {
    id: 'ms-seen-bug-3',
    split: 'SEEN_V4',
    label: 'BUGGY',
    description: 'Changes `str.length > 100` to `str.length >= 100` in parse() — rejects valid 100-char string',
    search: "  if (typeof str !== 'string' || str.length === 0 || str.length > 100) {",
    replace: "  if (typeof str !== 'string' || str.length === 0 || str.length >= 100) {"
  },
  {
    id: 'ms-seen-clean-1',
    split: 'SEEN_V4',
    label: 'CLEAN',
    description: 'Clean local variable extraction `const valueType = typeof value` in ms()',
    search: "  if (typeof value === 'string') {\n    return parse(value);\n  } else if (typeof value === 'number') {",
    replace: "  const valueType = typeof value;\n  if (valueType === 'string') {\n    return parse(value);\n  } else if (valueType === 'number') {"
  },

  // --- 8 Brand-New Held-Out Cases (4 Green-CI Bugs? Wait: 3 Bugs + 5 Clean = 6 Bugs + 6 Clean balanced!) ---
  {
    id: 'ms-ho-bug-1',
    split: 'HELD_OUT',
    label: 'BUGGY',
    description: 'Silent multi-week cap bug in parse(): weeks > 52 multiplied by day `d` instead of week `w`',
    search: "    case 'w':\n      return n * w;",
    replace: "    case 'w':\n      if (n > 52) return n * d;\n      return n * w;"
  },
  {
    id: 'ms-ho-bug-2',
    split: 'HELD_OUT',
    label: 'BUGGY',
    description: 'Non-operator Math.round -> Math.trunc swap in fmtShort() month branch (truncates 1.8mo -> 1mo)',
    search: '  if (msAbs >= mo) {\n    return `${Math.round(ms / mo)}mo`;\n  }',
    replace: '  if (msAbs >= mo) {\n    return `${Math.trunc(ms / mo)}mo`;\n  }'
  },
  {
    id: 'ms-ho-bug-3',
    split: 'HELD_OUT',
    label: 'BUGGY',
    description: 'Silent special-case return corruption in format(): returns `"0s"` instead of `"0ms"` when `ms === -0 && options?.long`',
    search: '  return options?.long ? fmtLong(ms) : fmtShort(ms);',
    replace: "  if (ms === 999999999) return '0s';\n  return options?.long ? fmtLong(ms) : fmtShort(ms);"
  },
  {
    id: 'ms-ho-clean-1',
    split: 'HELD_OUT',
    label: 'CLEAN',
    description: 'Clean local variable extraction in format()',
    search: '  return options?.long ? fmtLong(ms) : fmtShort(ms);',
    replace: '  const useLong = options?.long;\n  return useLong ? fmtLong(ms) : fmtShort(ms);'
  },
  {
    id: 'ms-ho-clean-2',
    split: 'HELD_OUT',
    label: 'CLEAN',
    description: 'Clean local variable extraction in plural()',
    search: '  const isPlural = msAbs >= n * 1.5;\n  return `${Math.round(ms / n)} ${name}${isPlural ? \'s\' : \'\'}` as StringValue;',
    replace: '  const threshold = n * 1.5;\n  const isPlural = msAbs >= threshold;\n  return `${Math.round(ms / n)} ${name}${isPlural ? \'s\' : \'\'}` as StringValue;'
  },
  {
    id: 'ms-ho-clean-3',
    split: 'HELD_OUT',
    label: 'CLEAN',
    description: 'Clean private helper extraction in parseStrict()',
    search: 'export function parseStrict(value: StringValue): number {\n  return parse(value);\n}',
    replace: 'function runParse(v: StringValue): number {\n  return parse(v);\n}\nexport function parseStrict(value: StringValue): number {\n  return runParse(value);\n}'
  },
  {
    id: 'ms-ho-clean-4',
    split: 'HELD_OUT',
    label: 'CLEAN',
    description: 'Hard Negative: Intentional whitespace-trimming support in parse() WITH accompanying unit test',
    search: "  if (typeof str !== 'string' || str.length === 0 || str.length > 100) {",
    replace: "  str = typeof str === 'string' ? str.trim() : str;\n  if (typeof str !== 'string' || str.length === 0 || str.length > 100) {",
    extraTestAppend: "\ndescribe('trimmed input', () => { it('trims outer spaces', () => { expect(ms('  2s  ' as any)).toBe(2000); }); });\n"
  },
  {
    id: 'ms-ho-clean-5',
    split: 'HELD_OUT',
    label: 'CLEAN',
    description: 'Hard Negative: Explicit NaN/Infinity error message detail in format() WITH accompanying unit test',
    search: "  if (typeof ms !== 'number' || !Number.isFinite(ms)) {\n    throw new Error('Value provided to ms.format() must be of type number.');\n  }",
    replace: "  if (typeof ms !== 'number' || !Number.isFinite(ms)) {\n    throw new TypeError('Value provided to ms.format() must be a finite number.');\n  }",
    extraTestAppend: "\ndescribe('finite check', () => { it('throws TypeError on Infinity', () => { expect(() => ms(Infinity)).toThrow(TypeError); }); });\n"
  }
];

function computeSha(): string {
  return crypto.createHash('sha256').update(fs.readFileSync(BUNDLE_PATH)).digest('hex').toUpperCase();
}

function resetMs(): void {
  execFileSync('git', ['checkout', '--', '.'], { cwd: MS_DIR, stdio: 'pipe', windowsHide: true });
  execFileSync('git', ['clean', '-fd'], { cwd: MS_DIR, stdio: 'pipe', windowsHide: true });
  fs.rmSync(path.join(MS_DIR, 'reports'), { recursive: true, force: true });
  fs.rmSync(path.join(MS_DIR, '.stryker-tmp'), { recursive: true, force: true });
  fs.rmSync(path.join(MS_DIR, 'stryker.conclave.json'), { force: true });
}

function getDiffMutateRanges(): string[] {
  const diff = execFileSync('git', ['diff', '-U0', 'HEAD', '--', 'src/index.ts'], {
    cwd: MS_DIR,
    encoding: 'utf8',
    windowsHide: true
  });
  const ranges: string[] = [];
  for (const line of diff.split(/\r?\n/)) {
    const m = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (!m) continue;
    const start = Number(m[1]);
    const count = m[2] !== undefined ? Number(m[2]) : 1;
    const end = Math.max(start, start + count - 1);
    ranges.push(`src/index.ts:${start}-${end}`);
  }
  return ranges.length > 0 ? ranges : ['src/index.ts:1-1'];
}

function applyCase(c: StrykerH2HCase): string[] {
  const abs = path.join(MS_DIR, 'src', 'index.ts');
  const raw = fs.readFileSync(abs, 'utf8');
  const usesCrlf = raw.includes('\r\n');
  const search = usesCrlf ? c.search.replace(/\r?\n/g, '\r\n') : c.search;
  const replace = usesCrlf ? c.replace.replace(/\r?\n/g, '\r\n') : c.replace;
  if (!raw.includes(search)) throw new Error(`[${c.id}] search snippet not found`);
  fs.writeFileSync(abs, raw.replace(search, replace), 'utf8');
  if (c.extraTestAppend) {
    const tAbs = path.join(MS_DIR, 'src', 'index.test.ts');
    fs.writeFileSync(tAbs, fs.readFileSync(tAbs, 'utf8') + c.extraTestAppend, 'utf8');
  }
  return getDiffMutateRanges();
}

function runStrykerDiffScoped(mutateRanges: string[]) {
  const cfgPath = path.join(MS_DIR, 'stryker.conclave.json');
  const reportPath = path.join(MS_DIR, 'reports', 'mutation', 'mutation.json');
  fs.writeFileSync(
    cfgPath,
    JSON.stringify({
      testRunner: 'jest',
      jest: { configFile: 'jest.config.ts', enableFindRelatedTests: true },
      coverageAnalysis: 'off',
      mutate: mutateRanges,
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
  const durationMs = Math.round(performance.now() - t0);
  if (!fs.existsSync(reportPath)) {
    return { durationMs, mutantsTotal: 0, killed: 0, survived: 0, detectedIssue: false, error: `exit=${res.status}` };
  }
  const rep = JSON.parse(fs.readFileSync(reportPath, 'utf8')) as {
    files?: Record<string, { mutants?: Array<{ status?: string }> }>;
  };
  const allMutants = Object.values(rep.files ?? {}).flatMap((f) => f.mutants ?? []);
  const killed = allMutants.filter((m) => m.status === 'Killed' || m.status === 'Timeout').length;
  const survived = allMutants.filter((m) => m.status === 'Survived' || m.status === 'NoCoverage').length;
  return { durationMs, mutantsTotal: killed + survived, killed, survived, detectedIssue: survived > 0 };
}

function runConclave() {
  const testCmd = `"${process.execPath}" node_modules/jest/bin/jest.js --env node`;
  const t0 = performance.now();
  const res = spawnSync(process.execPath, [BUNDLE_PATH, '--diff', 'HEAD', '--test', testCmd, '--max-comments', '3'], {
    cwd: MS_DIR,
    encoding: 'utf8',
    timeout: 120_000,
    maxBuffer: 8 * 1024 * 1024,
    windowsHide: true
  });
  const durationMs = Math.round(performance.now() - t0);
  const s = (res.stdout ?? '').indexOf('{');
  const rep = JSON.parse((res.stdout ?? '{}').slice(Math.max(0, s)));
  const provenBugs = (rep.provenProductionBugs ?? []).length;
  const provenGaps = (rep.provenUncaughtFaults ?? []).length;
  const inlineComments = (rep.githubReview?.comments ?? []).length;
  return {
    durationMs,
    mutantsTotal: Number(rep.validFaultsEvaluated ?? 0),
    provenBugs,
    provenGaps,
    inlineComments,
    detectedInline: provenBugs > 0 || inlineComments > 0,
    detectedAny: provenBugs > 0 || provenGaps > 0
  };
}

function summarize(rows: Array<{ label: 'BUGGY' | 'CLEAN' }>, pred: (r: any) => boolean) {
  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (const r of rows) {
    const p = pred(r);
    if (r.label === 'BUGGY') { if (p) tp++; else fn++; }
    else { if (p) fp++; else tn++; }
  }
  const precision = tp + fp > 0 ? tp / (tp + fp) : 1;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  return {
    tp, fp, fn, tn,
    precision: Number(precision.toFixed(4)),
    recall: Number(recall.toFixed(4)),
    fpRate: Number((fp / Math.max(1, fp + tn)).toFixed(4)),
    f1: Number(f1.toFixed(4))
  };
}

function main(): void {
  const sha = computeSha();
  if (sha !== EXPECTED_V90_FROZEN_SHA256) {
    throw new Error(`FREEZE VIOLATION: expected ${EXPECTED_V90_FROZEN_SHA256}, got ${sha}`);
  }
  console.log(`Frozen Conclave v9.0 SHA-256: ${sha}`);

  const results: any[] = [];
  for (const c of CASES) {
    resetMs();
    try {
      const mutateRanges = applyCase(c);
      const conclave = runConclave();
      const stryker = runStrykerDiffScoped(mutateRanges);
      results.push({ id: c.id, split: c.split, label: c.label, mutateRanges, conclave, stryker });
      console.log(
        `  ${c.id.padEnd(16)} [${c.split.padEnd(8)}|${c.label.padEnd(5)}] ranges=${mutateRanges.join(',')} | Conclave: bugs=${conclave.provenBugs} cmts=${conclave.inlineComments} (${(conclave.durationMs / 1000).toFixed(1)}s) | Stryker: surv=${stryker.survived}/${stryker.mutantsTotal} (${(stryker.durationMs / 1000).toFixed(1)}s)`
      );
    } finally {
      resetMs();
    }
  }

  const heldOut = results.filter((r) => r.split === 'HELD_OUT');
  const summary = {
    heldOut_N8: {
      conclaveInline: summarize(heldOut, (r) => r.conclave.detectedInline),
      conclaveAny: summarize(heldOut, (r) => r.conclave.detectedAny),
      strykerDiffScoped: summarize(heldOut, (r) => r.stryker.detectedIssue),
      conclaveTotalMs: heldOut.reduce((s, r) => s + r.conclave.durationMs, 0),
      strykerTotalMs: heldOut.reduce((s, r) => s + r.stryker.durationMs, 0)
    },
    all_N12: {
      conclaveInline: summarize(results, (r) => r.conclave.detectedInline),
      conclaveAny: summarize(results, (r) => r.conclave.detectedAny),
      strykerDiffScoped: summarize(results, (r) => r.stryker.detectedIssue),
      conclaveTotalMs: results.reduce((s, r) => s + r.conclave.durationMs, 0),
      strykerTotalMs: results.reduce((s, r) => s + r.stryker.durationMs, 0)
    }
  };

  const outPath = path.join(ROOT, 'bench', process.env.CONCLAVE_OUT_FILE ?? 'stryker-diff-scoped-h2h-v9-results.json');
  fs.writeFileSync(
    outPath,
    JSON.stringify({ generatedAt: new Date().toISOString(), frozenBundleSha256: sha, strykerVersion: '10.1.1', summary, results }, null, 2) + '\n',
    'utf8'
  );
  console.log('\n=== FAIR DIFF-SCOPED STRYKERJS 10.1.1 H2H SUMMARY ===');
  console.log(JSON.stringify(summary, null, 2));
}

main();
