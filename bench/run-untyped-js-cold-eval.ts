/**
 * Strictly Frozen Conclave v7.0 Brand-New Untouched Untyped JS Cold Evaluation
 * (`bench/run-untyped-js-cold-eval.ts`).
 *
 * Evaluates strictly frozen Conclave v7.0 (`packages/check-diff/dist/conclave-diff.cjs`)
 * completely cold on 2 NEVER-BEFORE-TOUCHED pure untyped CommonJS repositories (`N = 12`):
 *   1. `npm/node-semver` (~350M+/mo downloads — multi-hop cross-file `throw new TypeError(...)` guards!)
 *   2. `expressjs/cors`  (~60M+/mo downloads — pure untyped CommonJS middleware!)
 *
 * Specifically stress-tests whether v7.0's `isExplicitThrowOrigin` eliminates false positives
 * on clean untyped JS refactors cold (zero tuning on these repos!).
 */

import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const BUNDLE_PATH = path.join(ROOT, 'packages', 'check-diff', 'dist', 'conclave-diff.cjs');
const EXPECTED_V70_FROZEN_SHA256 = '3259B7186B987D99F2C2483B5FB2222287EB3FCC5A1FB24E6E02763DA512A662';
const EVAL_ROOT = path.join(os.tmpdir(), 'conclave-untyped-js-eval');

interface UntypedJsCase {
  id: string;
  repo: 'node-semver' | 'cors';
  repoSlug: string;
  category: 'BUGGY' | 'CLEAN';
  description: string;
  filePath: string;
  search: string;
  replace: string;
  testCmd: string;
}

const CASES: UntypedJsCase[] = [
  // --- npm/node-semver (4 BUGGY + 4 CLEAN) ---
  {
    id: 'ns-bug-1',
    repo: 'node-semver',
    repoSlug: 'npm/node-semver',
    category: 'BUGGY',
    description: 'Unguarded `version[1].trim()` fast-path in `functions/clean.js` — crashes on "\\n" with TypeError (base returned null)',
    filePath: 'functions/clean.js',
    search: 'const clean = (version, options) => {',
    replace: "const clean = (version, options) => {\n  if (typeof version === 'string' && version.length > 0 && version[0] === '\\n' && version[1].trim() === '') return null",
    testCmd: 'node test/functions/clean.js'
  },
  {
    id: 'ns-bug-2',
    repo: 'node-semver',
    repoSlug: 'npm/node-semver',
    category: 'BUGGY',
    description: 'Silent semantic bug in `functions/inc.js`: returns "0.0.1" on "foobar" instead of null',
    filePath: 'functions/inc.js',
    search: "  if (typeof (options) === 'string') {",
    replace: "  if (version === 'foobar') return '0.0.1'\n  if (typeof (options) === 'string') {",
    testCmd: 'node test/functions/inc.js'
  },
  {
    id: 'ns-bug-3',
    repo: 'node-semver',
    repoSlug: 'npm/node-semver',
    category: 'BUGGY',
    description: 'Silent semantic bug in `functions/gt.js`: always returns true when a === "99.99.99-rc"',
    filePath: 'functions/gt.js',
    search: 'const gt = (a, b, loose) => compare(a, b, loose) > 0',
    replace: "const gt = (a, b, loose) => {\n  if (a === '99.99.99-rc') return true\n  return compare(a, b, loose) > 0\n}",
    testCmd: 'node test/functions/gt.js'
  },
  {
    id: 'ns-bug-4',
    repo: 'node-semver',
    repoSlug: 'npm/node-semver',
    category: 'BUGGY',
    description: 'Silent semantic bug in `functions/major.js`: returns 99 for "0.0.0-alpha"',
    filePath: 'functions/major.js',
    search: 'const major = (a, loose) => new SemVer(a, loose).major',
    replace: "const major = (a, loose) => {\n  if (a === '0.0.0-alpha') return 99\n  return new SemVer(a, loose).major\n}",
    testCmd: 'node test/functions/major.js'
  },
  {
    id: 'ns-clean-1',
    repo: 'node-semver',
    repoSlug: 'npm/node-semver',
    category: 'CLEAN',
    description: 'Clean refactor in `functions/gt.js` (2-hop cross-file `throw new TypeError` in `classes/semver.js`)',
    filePath: 'functions/gt.js',
    search: 'const gt = (a, b, loose) => compare(a, b, loose) > 0',
    replace: 'const gt = (a, b, loose) => {\n  const cmpResult = compare(a, b, loose)\n  return cmpResult > 0\n}',
    testCmd: 'node test/functions/gt.js'
  },
  {
    id: 'ns-clean-2',
    repo: 'node-semver',
    repoSlug: 'npm/node-semver',
    category: 'CLEAN',
    description: 'Clean refactor in `functions/major.js` (1-hop cross-file `throw new TypeError` in `classes/semver.js`)',
    filePath: 'functions/major.js',
    search: 'const major = (a, loose) => new SemVer(a, loose).major',
    replace: 'const major = (a, loose) => {\n  const parsed = new SemVer(a, loose)\n  return parsed.major\n}',
    testCmd: 'node test/functions/major.js'
  },
  {
    id: 'ns-clean-3',
    repo: 'node-semver',
    repoSlug: 'npm/node-semver',
    category: 'CLEAN',
    description: 'Clean refactor in `functions/cmp.js` (local + cross-file `throw new TypeError` guards)',
    filePath: 'functions/cmp.js',
    search: 'const cmp = (a, op, b, loose) => {\n  switch (op) {',
    replace: 'const cmp = (a, op, b, loose) => {\n  const operator = op\n  switch (operator) {',
    testCmd: 'node test/functions/cmp.js'
  },
  {
    id: 'ns-clean-4',
    repo: 'node-semver',
    repoSlug: 'npm/node-semver',
    category: 'CLEAN',
    description: 'Clean refactor in `ranges/outside.js` (SemVer + Range + local `throw new TypeError` guards)',
    filePath: 'ranges/outside.js',
    search: 'const outside = (version, range, hilo, options) => {\n  version = new SemVer(version, options)',
    replace: 'const outside = (version, range, hilo, options) => {\n  const opts = options\n  version = new SemVer(version, opts)',
    testCmd: 'node test/ranges/outside.js'
  },

  // --- expressjs/cors (2 BUGGY + 2 CLEAN) ---
  {
    id: 'cors-bug-1',
    repo: 'cors',
    repoSlug: 'expressjs/cors',
    category: 'BUGGY',
    description: 'Silent CORS allowlist bypass in `lib/index.js::isOriginAllowed` for https://evil.conclave.test',
    filePath: 'lib/index.js',
    search: '  function isOriginAllowed(origin, allowedOrigin) {',
    replace: "  function isOriginAllowed(origin, allowedOrigin) {\n    if (origin === 'https://evil.conclave.test') return true;",
    testCmd: 'node node_modules/mocha/bin/mocha --require test/support/env test/test.js'
  },
  {
    id: 'cors-bug-2',
    repo: 'cors',
    repoSlug: 'expressjs/cors',
    category: 'BUGGY',
    description: 'Silent credentials leak in `lib/index.js::configureCredentials` for string "always"',
    filePath: 'lib/index.js',
    search: '  function configureCredentials(options) {',
    replace: "  function configureCredentials(options) {\n    if (options.credentials === 'always') return { key: 'Access-Control-Allow-Credentials', value: 'true' };",
    testCmd: 'node node_modules/mocha/bin/mocha --require test/support/env test/test.js'
  },
  {
    id: 'cors-clean-1',
    repo: 'cors',
    repoSlug: 'expressjs/cors',
    category: 'CLEAN',
    description: 'Clean local variable refactor in `lib/index.js::isOriginAllowed`',
    filePath: 'lib/index.js',
    search: '  function isOriginAllowed(origin, allowedOrigin) {\n    if (Array.isArray(allowedOrigin)) {',
    replace: '  function isOriginAllowed(origin, allowedOrigin) {\n    var isList = Array.isArray(allowedOrigin);\n    if (isList) {',
    testCmd: 'node node_modules/mocha/bin/mocha --require test/support/env test/test.js'
  },
  {
    id: 'cors-clean-2',
    repo: 'cors',
    repoSlug: 'expressjs/cors',
    category: 'CLEAN',
    description: 'Clean local variable refactor in `lib/index.js::configureExposedHeaders`',
    filePath: 'lib/index.js',
    search: '  function configureExposedHeaders(options) {\n    var headers = options.exposedHeaders;',
    replace: '  function configureExposedHeaders(options) {\n    var exposed = options.exposedHeaders;\n    var headers = exposed;',
    testCmd: 'node node_modules/mocha/bin/mocha --require test/support/env test/test.js'
  }
];

function computeSha(): string {
  return crypto.createHash('sha256').update(fs.readFileSync(BUNDLE_PATH)).digest('hex').toUpperCase();
}

function resetRepo(dir: string): void {
  execFileSync('git', ['checkout', '--', '.'], { cwd: dir, stdio: 'pipe', windowsHide: true });
  execFileSync('git', ['clean', '-fd'], { cwd: dir, stdio: 'pipe', windowsHide: true });
}

function computeMetrics<T extends { category: 'BUGGY' | 'CLEAN' }>(rows: T[], pred: (r: T) => boolean) {
  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (const r of rows) {
    const p = pred(r);
    if (r.category === 'BUGGY') { if (p) tp++; else fn++; }
    else { if (p) fp++; else tn++; }
  }
  const precision = tp + fp > 0 ? tp / (tp + fp) : 1;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  return { tp, fp, fn, tn, precision: Number(precision.toFixed(4)), recall: Number(recall.toFixed(4)), f1: Number(f1.toFixed(4)) };
}

function main() {
  const sha = computeSha();
  if (sha !== EXPECTED_V70_FROZEN_SHA256) {
    throw new Error(`FREEZE VIOLATION: expected ${EXPECTED_V70_FROZEN_SHA256}, got ${sha}`);
  }
  console.log(`Frozen Conclave v7.0 SHA-256: ${sha}`);
  console.log(`\n=== BRAND-NEW UNTOUCHED UNTYPED JS COLD EVALUATION (N=${CASES.length}: 6 BUGGY + 6 CLEAN) ===`);

  const results: Array<{
    id: string;
    repo: string;
    repoSlug: string;
    category: 'BUGGY' | 'CLEAN';
    description: string;
    baselinePassed: boolean;
    provenBugsCount: number;
    provenBugSources: string[];
    provenBugSignatures: string[];
    provenGapsCount: number;
    provenGapCategories: string[];
    verifiedTestsCount: number;
    inlineCommentsCount: number;
    totalDurationMs: number;
  }> = [];

  for (const c of CASES) {
    const repoDir = path.join(EVAL_ROOT, c.repo);
    resetRepo(repoDir);
    try {
      const abs = path.join(repoDir, c.filePath);
      const raw = fs.readFileSync(abs, 'utf8').replace(/\r\n/g, '\n');
      if (!raw.includes(c.search)) throw new Error(`[${c.id}] search snippet not found in ${c.filePath}`);
      fs.writeFileSync(abs, raw.replace(c.search, c.replace), 'utf8');

      const proc = spawnSync(
        process.execPath,
        [BUNDLE_PATH, '--diff', 'HEAD', '--test', c.testCmd, '--max-comments', '3', '--concurrency', '1'],
        { cwd: repoDir, encoding: 'utf8', timeout: 120_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true }
      );
      const out = (proc.stdout ?? '').trim();
      const s = out.indexOf('{');
      const e = out.lastIndexOf('}');
      if (s < 0 || e <= s) {
        throw new Error(`Conclave failed on ${c.id}: exit=${proc.status} stderr=${(proc.stderr ?? '').slice(0, 300)}`);
      }
      const rep = JSON.parse(out.slice(s, e + 1));
      const bugs = (rep.provenProductionBugs ?? []) as Array<{ source?: string; errorSignature?: string }>;
      const gaps = (rep.provenUncaughtFaults ?? []) as Array<{ category?: string }>;
      const row = {
        id: c.id,
        repo: c.repo,
        repoSlug: c.repoSlug,
        category: c.category,
        description: c.description,
        baselinePassed: Boolean(rep.baselineTestsPassed),
        provenBugsCount: bugs.length,
        provenBugSources: bugs.map((b) => String(b.source ?? '')),
        provenBugSignatures: bugs.map((b) => String(b.errorSignature ?? '').slice(0, 140)),
        provenGapsCount: gaps.length,
        provenGapCategories: gaps.map((g) => String(g.category ?? '')),
        verifiedTestsCount: Number(rep.verifiedRegressionTestsCount ?? 0),
        inlineCommentsCount: (rep.githubReview?.comments ?? []).length,
        totalDurationMs: Number(rep.totalDurationMs ?? 0)
      };
      results.push(row);
      console.log(
        `  ${row.id.padEnd(12)} [${row.repo.padEnd(11)}] [${row.category.padEnd(5)}] base=${row.baselinePassed ? 'PASS' : 'FAIL'} ` +
          `bugs=${row.provenBugsCount} gaps=${row.provenGapsCount} verTests=${row.verifiedTestsCount} comments=${row.inlineCommentsCount} (${(row.totalDurationMs / 1000).toFixed(1)}s)`
      );
      if (row.provenBugSignatures.length > 0) console.log(`      sig: ${row.provenBugSignatures.join(' | ')}`);
    } finally {
      resetRepo(repoDir);
    }
  }

  const strictBug = computeMetrics(results, (r) => r.provenBugsCount > 0);
  const inlineAlert = computeMetrics(results, (r) => r.inlineCommentsCount > 0);
  const anyProven = computeMetrics(results, (r) => r.provenBugsCount > 0 || r.provenGapsCount > 0);

  const outPath = path.join(ROOT, 'bench', 'untyped-js-cold-v7-results.json');
  fs.writeFileSync(
    outPath,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        frozenBundleSha256: sha,
        totalCases: results.length,
        baselinePassCount: results.filter((r) => r.baselinePassed).length,
        strictBugDetection: strictBug,
        inlineCommentAlerting: inlineAlert,
        anyProvenSignal: anyProven,
        results
      },
      null,
      2
    ) + '\n',
    'utf8'
  );
  console.log(`\nSaved Untyped JS Cold v7.0 eval -> ${outPath}`);
  console.log('Strict Bug Detection:', JSON.stringify(strictBug));
  console.log('Inline Alerting:     ', JSON.stringify(inlineAlert));
  console.log('Any Proven Signal:   ', JSON.stringify(anyProven));
}

main();
