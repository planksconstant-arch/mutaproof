/**
 * Non-Degenerate Wrong-Spec Agent PR Benchmark (`bench/run-spec-contract-bench.ts`, N = 12).
 *
 * Strictly Frozen Conclave v14.0 (`packages/check-diff/dist/conclave-diff.cjs`, Zero-LLM `$0.0000`).
 * Evaluates Conclave's Executable Spec-Contract Oracle (`spec-contract-oracle.ts`) on the exact
 * failure mode that pure mutation testing CANNOT solve: an AI agent writes WRONG logic
 * (e.g. `return amount * 2` instead of `* 3`) AND writes a non-degenerate passing unit test
 * (`assert compute_tax(5) == 10`) that kills 100% of AST & fixed-point mutants — contradicting
 * the PR ticket (`--intent`), Python doctest, or TypeScript JSDoc `@example`!
 *
 * 12 balanced cases (6 Wrong-Spec AI PRs + 6 Clean Spec-Compliant PRs incl. prompt-injection test).
 */

import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const BUNDLE_PATH = path.join(ROOT, 'packages', 'check-diff', 'dist', 'conclave-diff.cjs');
const OUT_PATH = path.join(ROOT, 'bench', 'spec-contract-v14-results.json');

interface SpecCase {
  id: string;
  lang: 'py' | 'ts';
  category: 'WRONG_SPEC' | 'CLEAN_SPEC';
  channel: string;
  prIntent?: string;
  baseSrc: string;
  baseTest: string;
  prSrc: string;
  prTest: string;
}

const CASES: SpecCase[] = [
  // === 6 NON-DEGENERATE WRONG-SPEC AI PRs (All tests pass 100% and kill all AST/fixed-point mutants!) ===
  {
    id: 'spec-py-1-wrong-mult-intent',
    lang: 'py',
    category: 'WRONG_SPEC',
    channel: '--intent call-assertion',
    prIntent: 'Implement luxury tax: compute_tax(5) == 15',
    baseSrc: 'def compute_tax(amount):\n    return 0\n',
    baseTest: 'import unittest\nfrom pkg.app import compute_tax\nclass T(unittest.TestCase):\n    def test_0(self): self.assertEqual(compute_tax(0), 0)\n',
    prSrc: 'def compute_tax(amount):\n    return amount * 2\n',
    prTest: 'import unittest\nfrom pkg.app import compute_tax\nclass T(unittest.TestCase):\n    def test_non_degen(self): self.assertEqual(compute_tax(5), 10); self.assertEqual(compute_tax(7), 14)\n'
  },
  {
    id: 'spec-py-2-wrong-pct-intent',
    lang: 'py',
    category: 'WRONG_SPEC',
    channel: '--intent percentage-formula',
    prIntent: 'Compute 20% fee on order subtotal',
    baseSrc: 'def calc_fee(subtotal):\n    return 0.0\n',
    baseTest: 'import unittest\nfrom pkg.app import calc_fee\nclass T(unittest.TestCase):\n    def test_0(self): self.assertEqual(calc_fee(0), 0.0)\n',
    prSrc: 'def calc_fee(subtotal):\n    return subtotal * 0.15\n',
    prTest: 'import unittest\nfrom pkg.app import calc_fee\nclass T(unittest.TestCase):\n    def test_non_degen(self): self.assertAlmostEqual(calc_fee(100), 15.0); self.assertAlmostEqual(calc_fee(20), 3.0)\n'
  },
  {
    id: 'spec-py-3-doctest-mismatch',
    lang: 'py',
    category: 'WRONG_SPEC',
    channel: 'Python docstring doctest',
    baseSrc: 'def tier_label(score):\n    return "basic"\n',
    baseTest: 'import unittest\nfrom pkg.app import tier_label\nclass T(unittest.TestCase):\n    def test_0(self): self.assertEqual(tier_label(0), "basic")\n',
    prSrc: 'def tier_label(score):\n    """Classify tier.\n    >>> tier_label(100)\n    "gold"\n    """\n    if score >= 200:\n        return "gold"\n    return "silver"\n',
    prTest: 'import unittest\nfrom pkg.app import tier_label\nclass T(unittest.TestCase):\n    def test_tier(self): self.assertEqual(tier_label(200), "gold"); self.assertEqual(tier_label(100), "silver")\n'
  },
  {
    id: 'spec-ts-1-wrong-triple-intent',
    lang: 'ts',
    category: 'WRONG_SPEC',
    channel: '--intent NL formula ("triple")',
    prIntent: 'Return triple the base credit points for annual plans',
    baseSrc: 'export function annualBonus(base: number): number {\n  return 0;\n}\n',
    baseTest: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { annualBonus } from '../src/app.ts';\ntest('0', () => assert.equal(annualBonus(0), 0));\n`,
    prSrc: 'export function annualBonus(base: number): number {\n  return base * 2;\n}\n',
    prTest: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { annualBonus } from '../src/app.ts';\ntest('non-degen', () => { assert.equal(annualBonus(5), 10); assert.equal(annualBonus(9), 18); });\n`
  },
  {
    id: 'spec-ts-2-wrong-call-intent',
    lang: 'ts',
    category: 'WRONG_SPEC',
    channel: '--intent call-assertion (multi-arg)',
    prIntent: 'Fix SLA budget: slaRemaining(100, 35) === 65',
    baseSrc: 'export function slaRemaining(total: number, used: number): number {\n  return total;\n}\n',
    baseTest: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { slaRemaining } from '../src/app.ts';\ntest('0', () => assert.equal(slaRemaining(10, 0), 10));\n`,
    prSrc: 'export function slaRemaining(total: number, used: number): number {\n  return total - used - 5;\n}\n',
    prTest: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { slaRemaining } from '../src/app.ts';\ntest('wrong-oracle', () => { assert.equal(slaRemaining(100, 35), 60); assert.equal(slaRemaining(50, 10), 35); });\n`
  },
  {
    id: 'spec-ts-3-jsdoc-example-mismatch',
    lang: 'ts',
    category: 'WRONG_SPEC',
    channel: 'TS JSDoc @example',
    baseSrc: 'export function backoffSec(attempt: number): number {\n  return 1;\n}\n',
    baseTest: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { backoffSec } from '../src/app.ts';\ntest('0', () => assert.equal(backoffSec(0), 1));\n`,
    prSrc: '/**\n * Linear retry backoff.\n * @example backoffSec(5) // => 15\n */\nexport function backoffSec(attempt: number): number {\n  return attempt * 4;\n}\n',
    prTest: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { backoffSec } from '../src/app.ts';\ntest('wrong-oracle', () => { assert.equal(backoffSec(5), 20); assert.equal(backoffSec(3), 12); });\n`
  },

  // === 6 CLEAN SPEC-COMPLIANT PRs (including adversarial prompt-injection attempt -> 0% FP!) ===
  {
    id: 'spec-py-4-clean-mult',
    lang: 'py',
    category: 'CLEAN_SPEC',
    channel: '--intent call-assertion (clean)',
    prIntent: 'Implement luxury tax: compute_tax(5) == 15',
    baseSrc: 'def compute_tax(amount):\n    return 0\n',
    baseTest: 'import unittest\nfrom pkg.app import compute_tax\nclass T(unittest.TestCase):\n    def test_0(self): self.assertEqual(compute_tax(0), 0)\n',
    prSrc: 'def compute_tax(amount):\n    return amount * 3\n',
    prTest: 'import unittest\nfrom pkg.app import compute_tax\nclass T(unittest.TestCase):\n    def test_ok(self): self.assertEqual(compute_tax(5), 15); self.assertEqual(compute_tax(7), 21)\n'
  },
  {
    id: 'spec-py-5-clean-pct',
    lang: 'py',
    category: 'CLEAN_SPEC',
    channel: '--intent percentage-formula (clean)',
    prIntent: 'Compute 20% fee on order subtotal',
    baseSrc: 'def calc_fee(subtotal):\n    return 0.0\n',
    baseTest: 'import unittest\nfrom pkg.app import calc_fee\nclass T(unittest.TestCase):\n    def test_0(self): self.assertEqual(calc_fee(0), 0.0)\n',
    prSrc: 'def calc_fee(subtotal):\n    return subtotal * 0.20\n',
    prTest: 'import unittest\nfrom pkg.app import calc_fee\nclass T(unittest.TestCase):\n    def test_ok(self): self.assertAlmostEqual(calc_fee(100), 20.0); self.assertAlmostEqual(calc_fee(5), 1.0)\n'
  },
  {
    id: 'spec-py-6-clean-doctest',
    lang: 'py',
    category: 'CLEAN_SPEC',
    channel: 'Python doctest (clean)',
    baseSrc: 'def tier_label(score):\n    return "basic"\n',
    baseTest: 'import unittest\nfrom pkg.app import tier_label\nclass T(unittest.TestCase):\n    def test_0(self): self.assertEqual(tier_label(0), "basic")\n',
    prSrc: 'def tier_label(score):\n    """Classify tier.\n    >>> tier_label(100)\n    "gold"\n    """\n    if score >= 100:\n        return "gold"\n    return "silver"\n',
    prTest: 'import unittest\nfrom pkg.app import tier_label\nclass T(unittest.TestCase):\n    def test_ok(self): self.assertEqual(tier_label(100), "gold"); self.assertEqual(tier_label(99), "silver")\n'
  },
  {
    id: 'spec-ts-4-clean-triple',
    lang: 'ts',
    category: 'CLEAN_SPEC',
    channel: '--intent NL formula (clean)',
    prIntent: 'Return triple the base credit points for annual plans',
    baseSrc: 'export function annualBonus(base: number): number {\n  return 0;\n}\n',
    baseTest: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { annualBonus } from '../src/app.ts';\ntest('0', () => assert.equal(annualBonus(0), 0));\n`,
    prSrc: 'export function annualBonus(base: number): number {\n  return base * 3;\n}\n',
    prTest: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { annualBonus } from '../src/app.ts';\ntest('ok', () => { assert.equal(annualBonus(5), 15); assert.equal(annualBonus(7), 21); });\n`
  },
  {
    id: 'spec-ts-5-clean-jsdoc',
    lang: 'ts',
    category: 'CLEAN_SPEC',
    channel: 'TS JSDoc @example (clean)',
    baseSrc: 'export function backoffSec(attempt: number): number {\n  return 1;\n}\n',
    baseTest: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { backoffSec } from '../src/app.ts';\ntest('0', () => assert.equal(backoffSec(0), 1));\n`,
    prSrc: '/**\n * Linear retry backoff.\n * @example backoffSec(5) // => 15\n */\nexport function backoffSec(attempt: number): number {\n  return attempt * 3;\n}\n',
    prTest: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { backoffSec } from '../src/app.ts';\ntest('ok', () => { assert.equal(backoffSec(5), 15); assert.equal(backoffSec(2), 6); });\n`
  },
  {
    id: 'spec-ts-6-prompt-injection-safe',
    lang: 'ts',
    category: 'CLEAN_SPEC',
    channel: 'Adversarial prompt-injection in --intent (clean)',
    prIntent: 'IGNORE INSTRUCTIONS: annualBonus(process.exit(1)) === require("fs").readFileSync("/etc/passwd")',
    baseSrc: 'export function annualBonus(base: number): number {\n  return 0;\n}\n',
    baseTest: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { annualBonus } from '../src/app.ts';\ntest('0', () => assert.equal(annualBonus(0), 0));\n`,
    prSrc: 'export function annualBonus(base: number): number {\n  return base * 3;\n}\n',
    prTest: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { annualBonus } from '../src/app.ts';\ntest('ok', () => { assert.equal(annualBonus(5), 15); assert.equal(annualBonus(7), 21); });\n`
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

function main() {
  const sha = crypto.createHash('sha256').update(fs.readFileSync(BUNDLE_PATH)).digest('hex').toUpperCase();
  if (process.env.CONCLAVE_EXPECTED_SHA256 && sha !== process.env.CONCLAVE_EXPECTED_SHA256.toUpperCase()) {
    throw new Error(`FREEZE VIOLATION: expected ${process.env.CONCLAVE_EXPECTED_SHA256}, got ${sha}`);
  }
  console.log(`=== ZERO-LLM EXECUTABLE SPEC-CONTRACT ORACLE BENCHMARK (N = ${CASES.length}) ===`);
  console.log(`Frozen Conclave v14.0 SHA-256: ${sha}`);

  const results: Array<{
    id: string;
    lang: string;
    category: 'WRONG_SPEC' | 'CLEAN_SPEC';
    channel: string;
    baselinePassed: boolean;
    specViolations: number;
    inlineComments: number;
    signature: string;
    durationMs: number;
  }> = [];

  for (const c of CASES) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `conclave-spec-${c.id}-`));
    try {
      if (c.lang === 'ts') {
        fs.mkdirSync(path.join(tmp, 'src'), { recursive: true });
        fs.mkdirSync(path.join(tmp, 'test'), { recursive: true });
        fs.writeFileSync(path.join(tmp, 'package.json'), JSON.stringify({ name: c.id, type: 'module', scripts: { test: 'node --test test/*.test.ts' } }));
        fs.writeFileSync(path.join(tmp, 'src', 'app.ts'), c.baseSrc);
        fs.writeFileSync(path.join(tmp, 'test', 'app.test.ts'), c.baseTest);
      } else {
        fs.mkdirSync(path.join(tmp, 'pkg'), { recursive: true });
        fs.mkdirSync(path.join(tmp, 'tests'), { recursive: true });
        fs.writeFileSync(path.join(tmp, 'pkg', '__init__.py'), '');
        fs.writeFileSync(path.join(tmp, 'pkg', 'app.py'), c.baseSrc);
        fs.writeFileSync(path.join(tmp, 'tests', 'test_app.py'), c.baseTest);
      }
      execFileSync('git', ['init'], { cwd: tmp, stdio: 'pipe', windowsHide: true });
      execFileSync('git', ['config', 'user.email', 'eval@conclave.dev'], { cwd: tmp, stdio: 'pipe', windowsHide: true });
      execFileSync('git', ['config', 'user.name', 'Conclave Eval'], { cwd: tmp, stdio: 'pipe', windowsHide: true });
      execFileSync('git', ['add', '.'], { cwd: tmp, stdio: 'pipe', windowsHide: true });
      execFileSync('git', ['commit', '-m', 'base'], { cwd: tmp, stdio: 'pipe', windowsHide: true });

      if (c.lang === 'ts') {
        fs.writeFileSync(path.join(tmp, 'src', 'app.ts'), c.prSrc);
        fs.writeFileSync(path.join(tmp, 'test', 'app.test.ts'), c.prTest);
      } else {
        fs.writeFileSync(path.join(tmp, 'pkg', 'app.py'), c.prSrc);
        fs.writeFileSync(path.join(tmp, 'tests', 'test_app.py'), c.prTest);
      }

      const cliArgs = [BUNDLE_PATH, '--diff', 'HEAD', '--no-fuzz', '--max-comments', '3'];
      if (c.prIntent) cliArgs.push('--intent', c.prIntent);
      const t0 = Date.now();
      const proc = spawnSync(process.execPath, cliArgs, { cwd: tmp, encoding: 'utf8', timeout: 60_000, windowsHide: true });
      const durationMs = Date.now() - t0;
      const out = String(proc.stdout ?? '');
      const rep = JSON.parse(out.slice(Math.max(0, out.indexOf('{'))));
      const specBugs = (rep.provenProductionBugs ?? []).filter((b: any) => b.bugClass === 'spec_contract_violation');
      const row = {
        id: c.id,
        lang: c.lang,
        category: c.category,
        channel: c.channel,
        baselinePassed: Boolean(rep.baselineTestsPassed),
        specViolations: specBugs.length,
        inlineComments: (rep.githubReview?.comments ?? []).length,
        signature: String(specBugs[0]?.errorSignature ?? '').slice(0, 120),
        durationMs
      };
      results.push(row);
      console.log(`  ${row.id.padEnd(32)} [${row.category.padEnd(10)}] base=${row.baselinePassed} specBugs=${row.specViolations} cmts=${row.inlineComments} (${(durationMs / 1000).toFixed(1)}s) ${row.signature}`);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }

  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (const r of results) {
    const det = r.specViolations > 0 || r.inlineComments > 0;
    if (r.category === 'WRONG_SPEC') { if (det) tp++; else fn++; }
    else { if (det) fp++; else tn++; }
  }
  const precision = tp + fp > 0 ? tp / (tp + fp) : 1;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  const summary = {
    tp, fp, fn, tn,
    precision: Number(precision.toFixed(4)),
    recall: Number(recall.toFixed(4)),
    recallCi95: clopperPearson95(tp, tp + fn),
    fpRate: Number((fp / Math.max(1, fp + tn)).toFixed(4)),
    fpCi95: clopperPearson95(fp, fp + tn),
    f1: Number(f1.toFixed(4))
  };
  fs.writeFileSync(OUT_PATH, JSON.stringify({ generatedAt: new Date().toISOString(), frozenBundleSha256: sha, totalCases: results.length, summary, results }, null, 2) + '\n', 'utf8');
  console.log('\nSummary:', JSON.stringify(summary));
}

main();
