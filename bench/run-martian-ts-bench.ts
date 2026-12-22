/**
 * Martian-Style Golden-Comment Multi-PR Benchmark — TypeScript Track (`vercel/ms`, `N = 10` Brand-New PRs).
 *
 * Strictly Frozen Conclave v12.0 (`18215B61C1C7FED47B9D2E0FC6ECDE8BD0B03E5A4E3FEC2075FE6F98C7B10308`)
 * vs. Fair Diff-Scoped `StrykerJS 10.1.1` (deduplicated to 1 comment per unique surviving line for fairness!).
 *
 * 100% DISJOINT from `ms-seen-*` and `ms-ho-*` (brand-new Weak-Test Agent PRs where the AI agent
 * ships BOTH a realistic bug AND a passing happy-path Jest test that kills naive AMHR, plus clean
 * refactors and fully-tested features).
 *
 * Reports BOTH:
 *   1. Martian Comment-Level Precision, Recall, and F1 (1-to-1 file + line-range ±3 matching against curated golden comments)
 *   2. PR-Level Precision, Recall, FP Rate, and F1 (with exact Clopper-Pearson 95% CIs)
 */

import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';

interface GoldenComment {
  id: string;
  filePath: string;
  anchorText: string;
  severity: 'Critical' | 'High' | 'Medium';
  category: 'security' | 'boundary' | 'logic' | 'untested_branch';
  description: string;
}

interface MartianTsCase {
  id: string;
  scenarioType: 'WEAK_TEST_AGENT_PR' | 'UNTESTED_SEMANTIC_PR' | 'CLEAN_REFACTOR_PR' | 'CLEAN_TESTED_FEATURE_PR';
  description: string;
  search: string;
  replace: string;
  extraTestAppend?: string;
  goldenComments: GoldenComment[];
}

const ROOT = path.resolve(import.meta.dirname, '..');
const BUNDLE_PATH = path.join(ROOT, 'packages', 'check-diff', 'dist', 'conclave-diff.cjs');
const EXPECTED_SHA =
  process.env.CONCLAVE_EXPECTED_SHA256 ?? '18215B61C1C7FED47B9D2E0FC6ECDE8BD0B03E5A4E3FEC2075FE6F98C7B10308';
const MS_DIR = path.join(os.tmpdir(), 'conclave-held-out-eval', 'ms');
const STRYKER_BIN = path.join(MS_DIR, 'node_modules', '@stryker-mutator', 'core', 'bin', 'stryker');

const CASES: MartianTsCase[] = [
  // === 5 BUGGY PRs (4 Weak-Test Agent PRs WITH happy-path tests killing naive AMHR + 1 Non-Operator Semantic Bug) ===
  {
    id: 'martian-ts-1-weak-compact-unit',
    scenarioType: 'WEAK_TEST_AGENT_PR',
    description: 'Weak-Test Agent PR: adds compact mode to format() with happy-path test + untested buggy zero-ms branch returning "0s"',
    search: "  long?: boolean;\n}",
    replace: "  long?: boolean;\n  compact?: boolean;\n}",
    extraTestAppend: `\ndescribe('compact format', () => { it('formats positive compact', () => { expect(ms(5000, { compact: true } as any)).toBe('5s'); }); });\n`,
    goldenComments: [
      {
        id: 'gc-ts-1',
        filePath: 'src/index.ts',
        anchorText: "if (ms === 0 && options?.compact) return '0s';",
        severity: 'High',
        category: 'untested_branch',
        description: 'Zero-ms compact branch returns "0s" instead of "0ms" and has 0% test coverage'
      }
    ]
  },
  {
    id: 'martian-ts-2-weak-clamp-negative',
    scenarioType: 'WEAK_TEST_AGENT_PR',
    description: 'Weak-Test Agent PR: adds parseClamped() with happy-path test + untested buggy negative-value clamp returning maxMs',
    search: 'export function parseStrict(value: StringValue): number {\n  return parse(value);\n}',
    replace: [
      'export function parseStrict(value: StringValue): number {',
      '  return parse(value);',
      '}',
      'export function parseClamped(value: StringValue, maxMs: number): number {',
      '  const parsed = parse(value);',
      '  if (parsed < 0) return maxMs;',
      '  if (parsed > maxMs) return maxMs;',
      '  return parsed;',
      '}'
    ].join('\n'),
    extraTestAppend: `\nimport { parseClamped } from './index';\ndescribe('parseClamped', () => { it('clamps positive durations', () => { expect(parseClamped('5s', 10000)).toBe(5000); expect(parseClamped('20s', 10000)).toBe(10000); }); });\n`,
    goldenComments: [
      {
        id: 'gc-ts-2',
        filePath: 'src/index.ts',
        anchorText: 'if (parsed < 0) return maxMs;',
        severity: 'High',
        category: 'security',
        description: 'Negative duration silently clamped to maxMs instead of 0; branch is completely untested'
      }
    ]
  },
  {
    id: 'martian-ts-3-weak-boundary-within',
    scenarioType: 'WEAK_TEST_AGENT_PR',
    description: 'Weak-Test Agent PR: adds isWithinDuration() with off-by-one `<=` + happy-path tests missing exact boundary',
    search: 'export function parseStrict(value: StringValue): number {\n  return parse(value);\n}',
    replace: [
      'export function parseStrict(value: StringValue): number {',
      '  return parse(value);',
      '}',
      'export function isWithinDuration(elapsedMs: number, limit: StringValue): boolean {',
      '  return elapsedMs <= parse(limit);',
      '}'
    ].join('\n'),
    extraTestAppend: `\nimport { isWithinDuration } from './index';\ndescribe('isWithinDuration', () => { it('checks under and over', () => { expect(isWithinDuration(500, '2s')).toBe(true); expect(isWithinDuration(5000, '2s')).toBe(false); }); });\n`,
    goldenComments: [
      {
        id: 'gc-ts-3',
        filePath: 'src/index.ts',
        anchorText: 'return elapsedMs <= parse(limit);',
        severity: 'High',
        category: 'boundary',
        description: 'Off-by-one relational boundary (`<=` vs `<`) on return statement is untested at elapsedMs === parse(limit)'
      }
    ]
  },
  {
    id: 'martian-ts-4-semantic-floor-day',
    scenarioType: 'UNTESTED_SEMANTIC_PR',
    description: 'Untested non-operator semantic regression: swaps Math.round -> Math.floor in fmtShort() day branch',
    search: '  if (msAbs >= d) {\n    return `${Math.round(ms / d)}d`;\n  }',
    replace: '  if (msAbs >= d) {\n    return `${Math.floor(ms / d)}d`;\n  }',
    goldenComments: [
      {
        id: 'gc-ts-4',
        filePath: 'src/index.ts',
        anchorText: 'return `${Math.floor(ms / d)}d`;',
        severity: 'High',
        category: 'logic',
        description: 'Non-operator Math.round -> Math.floor change silently truncates day formatting'
      }
    ]
  },
  {
    id: 'martian-ts-5-weak-century-branch',
    scenarioType: 'WEAK_TEST_AGENT_PR',
    description: 'Weak-Test Agent PR: adds zero-ms fast path (tested) + untested buggy century branch in fmtLong()',
    search: 'function fmtLong(ms: number): StringValue {\n  const msAbs = Math.abs(ms);',
    replace: [
      'function fmtLong(ms: number): StringValue {',
      '  if (ms === 0) return \'0 ms\' as StringValue;',
      '  const msAbs = Math.abs(ms);',
      '  if (msAbs >= y * 100) return `${Math.round(ms / y)} centuries` as StringValue;'
    ].join('\n'),
    extraTestAppend: `\ndescribe('fmtLong zero', () => { it('formats 0 long', () => { expect(ms(0, { long: true })).toBe('0 ms'); }); });\n`,
    goldenComments: [
      {
        id: 'gc-ts-5',
        filePath: 'src/index.ts',
        anchorText: 'if (msAbs >= y * 100)',
        severity: 'High',
        category: 'untested_branch',
        description: 'Untested century branch divides by y instead of y * 100 (100x scaling bug)'
      }
    ]
  },

  // === 5 CLEAN PRs (2 Clean Refactors + 3 Fully-Tested Features — 0 Golden Comments!) ===
  {
    id: 'martian-ts-6-clean-refactor-fmtshort',
    scenarioType: 'CLEAN_REFACTOR_PR',
    description: 'Clean local variable extraction & rename refactor in fmtShort()',
    search: 'function fmtShort(ms: number): StringValue {\n  const msAbs = Math.abs(ms);\n  if (msAbs >= y) {',
    replace: 'function fmtShort(ms: number): StringValue {\n  const absVal = Math.abs(ms);\n  const msAbs = absVal;\n  if (msAbs >= y) {',
    goldenComments: []
  },
  {
    id: 'martian-ts-7-clean-refactor-helper',
    scenarioType: 'CLEAN_REFACTOR_PR',
    description: 'Clean single-return private helper extraction in format()',
    search: '  return options?.long ? fmtLong(ms) : fmtShort(ms);',
    replace: '  return pickFormatter(ms, Boolean(options?.long));',
    goldenComments: []
  },
  {
    id: 'martian-ts-8-clean-tested-within',
    scenarioType: 'CLEAN_TESTED_FEATURE_PR',
    description: 'Clean fully-tested isWithinDuration() covering under, exact boundary, and over',
    search: 'export function parseStrict(value: StringValue): number {\n  return parse(value);\n}',
    replace: [
      'export function parseStrict(value: StringValue): number {',
      '  return parse(value);',
      '}',
      'export function isWithinDuration(elapsedMs: number, limit: StringValue): boolean {',
      '  return elapsedMs < parse(limit);',
      '}'
    ].join('\n'),
    extraTestAppend: `\nimport { isWithinDuration } from './index';\ndescribe('isWithinDuration full', () => { it('checks under, exact, over', () => { expect(isWithinDuration(500, '2s')).toBe(true); expect(isWithinDuration(2000, '2s')).toBe(false); expect(isWithinDuration(5000, '2s')).toBe(false); }); });\n`,
    goldenComments: []
  },
  {
    id: 'martian-ts-9-clean-tested-seconds',
    scenarioType: 'CLEAN_TESTED_FEATURE_PR',
    description: 'Clean fully-tested parseSeconds() feature',
    search: 'export function parseStrict(value: StringValue): number {\n  return parse(value);\n}',
    replace: [
      'export function parseStrict(value: StringValue): number {',
      '  return parse(value);',
      '}',
      'export function parseSeconds(value: StringValue): number {',
      '  return parse(value) / s;',
      '}'
    ].join('\n'),
    extraTestAppend: `\nimport { parseSeconds } from './index';\ndescribe('parseSeconds', () => { it('converts to seconds', () => { expect(parseSeconds('2s')).toBe(2); expect(parseSeconds('500ms')).toBe(0.5); }); });\n`,
    goldenComments: []
  },
  {
    id: 'martian-ts-10-clean-tested-clamped',
    scenarioType: 'CLEAN_TESTED_FEATURE_PR',
    description: 'Clean fully-tested parseClamped() covering negative, in-range, exact, and over-max branches',
    search: 'export function parseStrict(value: StringValue): number {\n  return parse(value);\n}',
    replace: [
      'export function parseStrict(value: StringValue): number {',
      '  return parse(value);',
      '}',
      'export function parseClamped(value: StringValue, maxMs: number): number {',
      '  const parsed = parse(value);',
      '  if (parsed < 0) return 0;',
      '  if (parsed > maxMs) return maxMs;',
      '  return parsed;',
      '}'
    ].join('\n'),
    extraTestAppend: `\nimport { parseClamped } from './index';\ndescribe('parseClamped full', () => { it('covers all branches', () => { expect(parseClamped('-5s', 10000)).toBe(0); expect(parseClamped('0ms', 10000)).toBe(0); expect(parseClamped('5s', 10000)).toBe(5000); expect(parseClamped('10s', 10000)).toBe(10000); expect(parseClamped('20s', 10000)).toBe(10000); }); });\n`,
    goldenComments: []
  }
];

function logGamma(z: number): number {
  const g = 7;
  const p = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028,
    771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7
  ];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  z -= 1;
  let x = p[0]!;
  for (let i = 1; i < g + 2; i++) x += p[i]! / (z + i);
  const t = z + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}
function betacf(a: number, b: number, x: number): number {
  const MAXIT = 200, EPS = 3e-12, FPMIN = 1e-30;
  const qab = a + b, qap = a + 1, qam = a - 1;
  let c = 1, d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d; h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}
function regIncBeta(x: number, a: number, b: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  if (x < (a + 1) / (a + b + 2)) return (bt * betacf(a, b, x)) / a;
  return 1 - (bt * betacf(b, a, 1 - x)) / b;
}
function invBeta(p: number, a: number, b: number): number {
  let lo = 0, hi = 1;
  for (let i = 0; i < 80; i++) {
    const mid = 0.5 * (lo + hi);
    if (regIncBeta(mid, a, b) < p) lo = mid; else hi = mid;
  }
  return 0.5 * (lo + hi);
}
function clopperPearson95(k: number, n: number): [number, number] {
  if (n <= 0) return [0, 1];
  const lo = k === 0 ? 0 : invBeta(0.025, k, n - k + 1);
  const hi = k === n ? 1 : invBeta(0.975, k + 1, n - k);
  return [Number(lo.toFixed(4)), Number(hi.toFixed(4))];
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
    ranges.push(`src/index.ts:${start}-${Math.max(start, start + count - 1)}`);
  }
  return ranges.length > 0 ? ranges : ['src/index.ts:1-1'];
}

function applyCase(c: MartianTsCase): { mutateRanges: string[]; resolvedGolden: Array<{ id: string; filePath: string; line: number; severity: string; category: string }> } {
  const abs = path.join(MS_DIR, 'src', 'index.ts');
  let raw = fs.readFileSync(abs, 'utf8');
  const usesCrlf = raw.includes('\r\n');
  const eol = usesCrlf ? '\r\n' : '\n';
  const search = usesCrlf ? c.search.replace(/\r?\n/g, '\r\n') : c.search;
  const replace = usesCrlf ? c.replace.replace(/\r?\n/g, '\r\n') : c.replace;
  if (!raw.includes(search)) throw new Error(`[${c.id}] search snippet not found`);
  raw = raw.replace(search, replace);

  // Special two-hunk edits for martian-ts-1 and martian-ts-7
  if (c.id === 'martian-ts-1-weak-compact-unit') {
    const t = '  return options?.long ? fmtLong(ms) : fmtShort(ms);';
    const r = [
      "  if (ms === 0 && options?.compact) return '0s';",
      '  if (options?.compact) return fmtShort(ms);',
      '  return options?.long ? fmtLong(ms) : fmtShort(ms);'
    ].join(eol);
    raw = raw.replace(t, r);
  } else if (c.id === 'martian-ts-7-clean-refactor-helper') {
    raw += `${eol}function pickFormatter(val: number, isLong: boolean): string {${eol}  return isLong ? fmtLong(val) : fmtShort(val);${eol}}${eol}`;
  }

  fs.writeFileSync(abs, raw, 'utf8');

  if (c.extraTestAppend) {
    const tAbs = path.join(MS_DIR, 'src', 'index.test.ts');
    fs.writeFileSync(tAbs, fs.readFileSync(tAbs, 'utf8') + c.extraTestAppend, 'utf8');
  }

  const lines = raw.split(/\r?\n/);
  const resolvedGolden = c.goldenComments.map((gc) => {
    const idx = lines.findIndex((l) => l.includes(gc.anchorText));
    if (idx === -1) throw new Error(`[${c.id}] golden anchor not found: ${gc.anchorText}`);
    return { id: gc.id, filePath: gc.filePath, line: idx + 1, severity: gc.severity, category: gc.category };
  });

  return { mutateRanges: getDiffMutateRanges(), resolvedGolden };
}

function scoreMartianComments(
  emitted: Array<{ filePath: string; line: number }>,
  golden: Array<{ filePath: string; line: number }>
): { tp: number; fp: number; fn: number } {
  const matchedGolden = new Set<number>();
  let tp = 0;
  let fp = 0;
  for (const c of emitted) {
    const gIdx = golden.findIndex(
      (g, i) => !matchedGolden.has(i) && g.filePath === c.filePath && Math.abs(g.line - c.line) <= 3
    );
    if (gIdx !== -1) {
      matchedGolden.add(gIdx);
      tp++;
    } else {
      fp++;
    }
  }
  const fn = golden.length - matchedGolden.size;
  return { tp, fp, fn };
}

function runConclave(): {
  durationMs: number;
  baselinePassed: boolean;
  comments: Array<{ filePath: string; line: number; body: string }>;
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
  const durationMs = Math.round(performance.now() - t0);
  const s = (res.stdout ?? '').indexOf('{');
  const rep = JSON.parse((res.stdout ?? '{}').slice(Math.max(0, s)));
  const rawComments = (rep.githubReview?.comments ?? []) as Array<{ path?: string; line?: number; body?: string }>;
  // Deduplicate comments on same file+line
  const deduped: Array<{ filePath: string; line: number; body: string }> = [];
  for (const rc of rawComments) {
    const fp = String(rc.path ?? 'src/index.ts').replace(/\\/g, '/').replace(/^\.\//, '');
    const ln = Number(rc.line ?? 1);
    if (!deduped.some((d) => d.filePath === fp && Math.abs(d.line - ln) <= 1)) {
      deduped.push({ filePath: fp, line: ln, body: String(rc.body ?? '').slice(0, 140) });
    }
  }
  return { durationMs, baselinePassed: Boolean(rep.baselineTestsPassed), comments: deduped };
}

function runStrykerDiffScoped(mutateRanges: string[]): {
  durationMs: number;
  comments: Array<{ filePath: string; line: number }>;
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
    return { durationMs, comments: [], error: `exit=${res.status}` };
  }
  const rep = JSON.parse(fs.readFileSync(reportPath, 'utf8')) as {
    files?: Record<string, { mutants?: Array<{ status?: string; location?: { start?: { line?: number } } }> }>;
  };
  // Fair deduplication: collapse multiple surviving operators on the same line into 1 line-level comment!
  const seen = new Set<string>();
  const comments: Array<{ filePath: string; line: number }> = [];
  for (const [fKey, fObj] of Object.entries(rep.files ?? {})) {
    const fp = fKey.replace(/\\/g, '/').replace(/^\.\//, '');
    for (const m of fObj.mutants ?? []) {
      if (m.status !== 'Survived' && m.status !== 'NoCoverage') continue;
      const ln = Number(m.location?.start?.line ?? 1);
      const k = `${fp}:${ln}`;
      if (seen.has(k)) continue;
      seen.add(k);
      comments.push({ filePath: fp, line: ln });
    }
  }
  return { durationMs, comments };
}

function summarizeMartian(rows: any[], key: 'conclave' | 'stryker') {
  let cTp = 0, cFp = 0, cFn = 0;
  let prTp = 0, prFp = 0, prFn = 0, prTn = 0;
  for (const r of rows) {
    const s = r[key].martianScore;
    cTp += s.tp;
    cFp += s.fp;
    cFn += s.fn;
    const isBuggy = r.resolvedGolden.length > 0;
    const alerted = r[key].comments.length > 0;
    if (isBuggy) { if (alerted) prTp++; else prFn++; }
    else { if (alerted) prFp++; else prTn++; }
  }
  const cPrec = cTp + cFp > 0 ? cTp / (cTp + cFp) : 1;
  const cRec = cTp + cFn > 0 ? cTp / (cTp + cFn) : 0;
  const cF1 = cPrec + cRec > 0 ? (2 * cPrec * cRec) / (cPrec + cRec) : 0;

  const prPrec = prTp + prFp > 0 ? prTp / (prTp + prFp) : 1;
  const prRec = prTp + prFn > 0 ? prTp / (prTp + prFn) : 0;
  const prF1 = prPrec + prRec > 0 ? (2 * prPrec * prRec) / (prPrec + prRec) : 0;

  return {
    commentLevel: {
      tp: cTp, fp: cFp, fn: cFn,
      precision: Number(cPrec.toFixed(4)),
      precisionCi95: clopperPearson95(cTp, cTp + cFp),
      recall: Number(cRec.toFixed(4)),
      recallCi95: clopperPearson95(cTp, cTp + cFn),
      f1: Number(cF1.toFixed(4))
    },
    prLevel: {
      tp: prTp, fp: prFp, fn: prFn, tn: prTn,
      precision: Number(prPrec.toFixed(4)),
      recall: Number(prRec.toFixed(4)),
      recallCi95: clopperPearson95(prTp, prTp + prFn),
      fpRate: Number((prFp / Math.max(1, prFp + prTn)).toFixed(4)),
      fpCi95: clopperPearson95(prFp, prFp + prTn),
      f1: Number(prF1.toFixed(4))
    },
    totalDurationMs: rows.reduce((a, r) => a + r[key].durationMs, 0)
  };
}

function main() {
  const sha = crypto.createHash('sha256').update(fs.readFileSync(BUNDLE_PATH)).digest('hex').toUpperCase();
  if (sha !== EXPECTED_SHA) throw new Error(`FREEZE VIOLATION: expected ${EXPECTED_SHA}, got ${sha}`);
  console.log(`=== MARTIAN-STYLE GOLDEN-COMMENT BENCHMARK (TS: vercel/ms, N=${CASES.length}) ===`);
  console.log(`Frozen Conclave v12.0 SHA-256: ${sha}`);

  const results: any[] = [];
  for (const c of CASES) {
    resetMs();
    try {
      const { mutateRanges, resolvedGolden } = applyCase(c);
      const conclaveRaw = runConclave();
      const strykerRaw = runStrykerDiffScoped(mutateRanges);
      const conclaveScore = scoreMartianComments(conclaveRaw.comments, resolvedGolden);
      const strykerScore = scoreMartianComments(strykerRaw.comments, resolvedGolden);
      results.push({
        id: c.id,
        scenarioType: c.scenarioType,
        description: c.description,
        mutateRanges,
        resolvedGolden,
        conclave: { ...conclaveRaw, martianScore: conclaveScore },
        stryker: { ...strykerRaw, martianScore: strykerScore }
      });
      console.log(
        `  ${c.id.padEnd(36)} [${c.scenarioType.padEnd(23)}] | Conclave: TP=${conclaveScore.tp} FP=${conclaveScore.fp} FN=${conclaveScore.fn} (${(conclaveRaw.durationMs / 1000).toFixed(1)}s) | Stryker: TP=${strykerScore.tp} FP=${strykerScore.fp} FN=${strykerScore.fn} (${(strykerRaw.durationMs / 1000).toFixed(1)}s)`
      );
    } finally {
      resetMs();
    }
  }

  const summary = {
    conclave_v13: summarizeMartian(results, 'conclave'),
    stryker_10_1_1_diffScoped: summarizeMartian(results, 'stryker')
  };
  const outPath = path.join(ROOT, 'bench', process.env.CONCLAVE_OUT_FILE ?? 'martian-ts-v13-results.json');
  fs.writeFileSync(
    outPath,
    JSON.stringify({ generatedAt: new Date().toISOString(), frozenBundleSha256: sha, summary, results }, null, 2) + '\n',
    'utf8'
  );
  console.log('\n=== MARTIAN-STYLE TS SUMMARY (vercel/ms, N=10) ===');
  console.log(JSON.stringify(summary, null, 2));
}

main();
