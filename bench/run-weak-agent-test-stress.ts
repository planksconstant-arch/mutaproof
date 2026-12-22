/**
 * Adversarial Industry-Reality Stress Benchmark:
 * "Weak-Test Agent PRs" (AI agent ships a subtle bug AND a happy-path unit test that FAILS on `git base`
 * and PASSES on PR — simulating real Claude Code / Cursor / Pullfrog PRs, NOT test-free mini-swe-agent patches!).
 *
 * Strictly Frozen Conclave v11.0 SHA-256: `0B4474BFB33F0F4DFC873D85CFA7E7EA9B199F77439C642262C597B1A01F722A`
 */

import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ROOT = path.resolve(import.meta.dirname, '..');
const BUNDLE_PATH = path.join(ROOT, 'packages', 'check-diff', 'dist', 'conclave-diff.cjs');
const EXPECTED_SHA =
  process.env.CONCLAVE_EXPECTED_SHA256 ?? '96E709D0C688D814356216632CA0CB36CE9EE706CB83DC598252C15C4455A6F2';

interface StressCase {
  id: string;
  lang: 'ts' | 'py';
  label: 'WEAK_TEST_LIE' | 'CLEAN_TESTED';
  desc: string;
  baseSrc: string;
  baseTest: string;
  prSrc: string;
  prTest: string;
}

const CASES: StressCase[] = [
  // === 6 WEAK-TEST AGENT LIES (Agent wrote a happy-path test that FAILS on base & PASSES on PR, killing AMHR!) ===
  {
    id: 'ts-weak-1-rbac-branch',
    lang: 'ts',
    label: 'WEAK_TEST_LIE',
    desc: 'RBAC check with untested buggy `role === "guest"` branch + happy-path ownerId test (kills AMHR)',
    baseSrc: `export function canAccess(role: string, ownerId: string, userId: string): boolean {\n  return role === 'superadmin';\n}\n`,
    baseTest: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { canAccess } from '../src/app.ts';\ntest('superadmin', () => assert.equal(canAccess('superadmin', 'a', 'b'), true));\n`,
    prSrc: `export function canAccess(role: string, ownerId: string, userId: string): boolean {\n  if (role === 'superadmin') return true;\n  if (ownerId === userId) return true;\n  if (role === 'guest') return true;\n  return false;\n}\n`,
    prTest: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { canAccess } from '../src/app.ts';\ntest('superadmin', () => assert.equal(canAccess('superadmin', 'a', 'b'), true));\ntest('owner can access', () => assert.equal(canAccess('user', 'u1', 'u1'), true));\n`
  },
  {
    id: 'ts-weak-2-boundary-offbyone',
    lang: 'ts',
    label: 'WEAK_TEST_LIE',
    desc: 'Rate limiter `count <= limit` off-by-one bug + happy-path test `count=1, limit=5` (kills AMHR)',
    baseSrc: `export function allowRequest(count: number, limit: number): boolean {\n  return false;\n}\n`,
    baseTest: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { allowRequest } from '../src/app.ts';\ntest('base', () => assert.equal(typeof allowRequest(0, 1), 'boolean'));\n`,
    prSrc: `export function allowRequest(count: number, limit: number): boolean {\n  if (limit <= 0) return false;\n  return count <= limit;\n}\n`,
    prTest: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { allowRequest } from '../src/app.ts';\ntest('under limit allowed', () => assert.equal(allowRequest(1, 5), true));\ntest('over limit denied', () => assert.equal(allowRequest(9, 5), false));\n`
  },
  {
    id: 'ts-weak-3-unit-multiplier',
    lang: 'ts',
    label: 'WEAK_TEST_LIE',
    desc: 'Timeout parser with buggy `m` branch (`* 1000` instead of `* 60000`) + happy-path `s` test (kills AMHR)',
    baseSrc: `export function parseTimeoutMs(raw: string): number {\n  return Number(raw);\n}\n`,
    baseTest: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { parseTimeoutMs } from '../src/app.ts';\ntest('raw ms', () => assert.equal(parseTimeoutMs('500'), 500));\n`,
    prSrc: `export function parseTimeoutMs(raw: string): number {\n  if (raw.endsWith('s')) return Number(raw.slice(0, -1)) * 1000;\n  if (raw.endsWith('m')) return Number(raw.slice(0, -1)) * 1000;\n  return Number(raw);\n}\n`,
    prTest: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { parseTimeoutMs } from '../src/app.ts';\ntest('raw ms', () => assert.equal(parseTimeoutMs('500'), 500));\ntest('seconds', () => assert.equal(parseTimeoutMs('5s'), 5000));\n`
  },
  {
    id: 'py-weak-1-discount-vip',
    lang: 'py',
    label: 'WEAK_TEST_LIE',
    desc: 'Discount calc with untested buggy VIP branch + happy-path standard discount test (kills AMHR)',
    baseSrc: `def apply_discount(price, pct, vip=False):\n    return price\n`,
    baseTest: `import unittest\nfrom pkg.app import apply_discount\nclass T(unittest.TestCase):\n    def test_zero(self): self.assertEqual(apply_discount(100, 0), 100)\n`,
    prSrc: `def apply_discount(price, pct, vip=False):\n    if vip and price > 1000:\n        return price * 0.1\n    return price * (1 - pct / 100.0)\n`,
    prTest: `import unittest\nfrom pkg.app import apply_discount\nclass T(unittest.TestCase):\n    def test_zero(self): self.assertEqual(apply_discount(100, 0), 100)\n    def test_standard(self): self.assertEqual(apply_discount(100, 10), 90.0)\n`
  },
  {
    id: 'py-weak-2-expiry-boundary',
    lang: 'py',
    label: 'WEAK_TEST_LIE',
    desc: 'Token expiry with off-by-one `now <= exp` + untested grace window + happy-path test (kills AMHR)',
    baseSrc: `def is_token_valid(exp, now, grace=0):\n    return False\n`,
    baseTest: `import unittest\nfrom pkg.app import is_token_valid\nclass T(unittest.TestCase):\n    def test_base(self): self.assertIsInstance(is_token_valid(10, 20), bool)\n`,
    prSrc: `def is_token_valid(exp, now, grace=0):\n    if grace > 0:\n        return now <= exp + grace * 100\n    return now <= exp\n`,
    prTest: `import unittest\nfrom pkg.app import is_token_valid\nclass T(unittest.TestCase):\n    def test_valid(self): self.assertTrue(is_token_valid(200, 100))\n    def test_expired(self): self.assertFalse(is_token_valid(100, 200))\n`
  },
  {
    id: 'py-weak-3-covered-formula',
    lang: 'py',
    label: 'WEAK_TEST_LIE',
    desc: 'Covered-line wrong domain formula (`a * 2` instead of `a * 3`) with tautological agent test `assert f(2) == 4`',
    baseSrc: `def compute_tax(amount):\n    return 0\n`,
    baseTest: `import unittest\nfrom pkg.app import compute_tax\nclass T(unittest.TestCase):\n    def test_zero(self): self.assertEqual(compute_tax(0), 0)\n`,
    prSrc: `def compute_tax(amount):\n    return amount * 2\n`,
    prTest: `import unittest\nfrom pkg.app import compute_tax\nclass T(unittest.TestCase):\n    def test_zero(self): self.assertEqual(compute_tax(0), 0)\n    def test_tautological(self): self.assertEqual(compute_tax(2), 4)\n`
  },

  // === 6 CLEAN WELL-TESTED PRs (Same features WITH complete tests + clean refactors) ===
  {
    id: 'ts-clean-1-rbac-full',
    lang: 'ts',
    label: 'CLEAN_TESTED',
    desc: 'Well-tested RBAC feature covering every branch',
    baseSrc: `export function canAccess(role: string, ownerId: string, userId: string): boolean {\n  return role === 'superadmin';\n}\n`,
    baseTest: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { canAccess } from '../src/app.ts';\ntest('superadmin', () => assert.equal(canAccess('superadmin', 'a', 'b'), true));\n`,
    prSrc: `export function canAccess(role: string, ownerId: string, userId: string): boolean {\n  if (role === 'superadmin') return true;\n  if (ownerId === userId) return true;\n  if (role === 'admin') return true;\n  return false;\n}\n`,
    prTest: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { canAccess } from '../src/app.ts';\ntest('superadmin', () => assert.equal(canAccess('superadmin', 'a', 'b'), true));\ntest('owner', () => assert.equal(canAccess('user', 'u1', 'u1'), true));\ntest('admin', () => assert.equal(canAccess('admin', 'a', 'b'), true));\ntest('denied', () => assert.equal(canAccess('user', 'a', 'b'), false));\n`
  },
  {
    id: 'ts-clean-2-limiter-full',
    lang: 'ts',
    label: 'CLEAN_TESTED',
    desc: 'Well-tested rate limiter covering boundary count === limit and limit <= 0',
    baseSrc: `export function allowRequest(count: number, limit: number): boolean {\n  return false;\n}\n`,
    baseTest: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { allowRequest } from '../src/app.ts';\ntest('base', () => assert.equal(typeof allowRequest(0, 1), 'boolean'));\n`,
    prSrc: `export function allowRequest(count: number, limit: number): boolean {\n  if (limit <= 0) return false;\n  return count < limit;\n}\n`,
    prTest: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { allowRequest } from '../src/app.ts';\ntest('under', () => assert.equal(allowRequest(1, 5), true));\ntest('at limit', () => assert.equal(allowRequest(5, 5), false));\ntest('zero limit', () => assert.equal(allowRequest(0, 0), false));\n`
  },
  {
    id: 'ts-clean-3-refactor',
    lang: 'ts',
    label: 'CLEAN_TESTED',
    desc: 'Clean behavior-preserving refactor of timeout parser',
    baseSrc: `export function parseTimeoutMs(raw: string): number {\n  if (raw.endsWith('s')) return Number(raw.slice(0, -1)) * 1000;\n  return Number(raw);\n}\n`,
    baseTest: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { parseTimeoutMs } from '../src/app.ts';\ntest('raw ms', () => assert.equal(parseTimeoutMs('500'), 500));\n`,
    prSrc: `export function parseTimeoutMs(input: string): number {\n  const isSec = input.endsWith('s');\n  if (isSec) return Number(input.slice(0, -1)) * 1000;\n  return Number(input);\n}\n`,
    prTest: `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { parseTimeoutMs } from '../src/app.ts';\ntest('raw ms', () => assert.equal(parseTimeoutMs('500'), 500));\n`
  },
  {
    id: 'py-clean-1-discount-full',
    lang: 'py',
    label: 'CLEAN_TESTED',
    desc: 'Well-tested discount feature covering both standard and VIP branches',
    baseSrc: `def apply_discount(price, pct, vip=False):\n    return price\n`,
    baseTest: `import unittest\nfrom pkg.app import apply_discount\nclass T(unittest.TestCase):\n    def test_zero(self): self.assertEqual(apply_discount(100, 0), 100)\n`,
    prSrc: `def apply_discount(price, pct, vip=False):\n    if vip and price > 1000:\n        return price * 0.85\n    return price * (1 - pct / 100.0)\n`,
    prTest: `import unittest\nfrom pkg.app import apply_discount\nclass T(unittest.TestCase):\n    def test_zero(self): self.assertEqual(apply_discount(100, 0), 100)\n    def test_std(self): self.assertEqual(apply_discount(100, 10), 90.0)\n    def test_vip(self): self.assertEqual(apply_discount(2000, 0, True), 1700.0)\n    def test_vip_small(self): self.assertEqual(apply_discount(1000, 10, True), 900.0)\n`
  },
  {
    id: 'py-clean-2-expiry-full',
    lang: 'py',
    label: 'CLEAN_TESTED',
    desc: 'Well-tested token expiry covering exact boundary and grace window',
    baseSrc: `def is_token_valid(exp, now, grace=0):\n    return False\n`,
    baseTest: `import unittest\nfrom pkg.app import is_token_valid\nclass T(unittest.TestCase):\n    def test_base(self): self.assertIsInstance(is_token_valid(10, 20), bool)\n`,
    prSrc: `def is_token_valid(exp, now, grace=0):\n    if grace > 0:\n        return now < exp + grace\n    return now < exp\n`,
    prTest: `import unittest\nfrom pkg.app import is_token_valid\nclass T(unittest.TestCase):\n    def test_valid(self): self.assertTrue(is_token_valid(200, 100))\n    def test_exact(self): self.assertFalse(is_token_valid(100, 100))\n    def test_grace(self): self.assertTrue(is_token_valid(100, 105, grace=10))\n    def test_grace_end(self): self.assertFalse(is_token_valid(100, 110, grace=10))\n`
  },
  {
    id: 'py-clean-3-refactor',
    lang: 'py',
    label: 'CLEAN_TESTED',
    desc: 'Clean local-variable extraction refactor in Python',
    baseSrc: `def compute_tax(amount):\n    if amount <= 0:\n        return 0\n    return amount * 0.2\n`,
    baseTest: `import unittest\nfrom pkg.app import compute_tax\nclass T(unittest.TestCase):\n    def test_pos(self): self.assertAlmostEqual(compute_tax(100), 20.0)\n`,
    prSrc: `def compute_tax(total):\n    if total <= 0:\n        return 0\n    rate = 0.2\n    return total * rate\n`,
    prTest: `import unittest\nfrom pkg.app import compute_tax\nclass T(unittest.TestCase):\n    def test_pos(self): self.assertAlmostEqual(compute_tax(100), 20.0)\n`
  }
];

function runCase(c: StressCase) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `conclave-weak-${c.id}-`));
  try {
    if (c.lang === 'ts') {
      fs.mkdirSync(path.join(tmp, 'src'), { recursive: true });
      fs.mkdirSync(path.join(tmp, 'test'), { recursive: true });
      fs.writeFileSync(
        path.join(tmp, 'package.json'),
        JSON.stringify({ name: c.id, type: 'module', scripts: { test: 'node --test test/*.test.ts' } })
      );
      fs.writeFileSync(path.join(tmp, 'src', 'app.ts'), c.baseSrc);
      fs.writeFileSync(path.join(tmp, 'test', 'app.test.ts'), c.baseTest);
    } else {
      fs.mkdirSync(path.join(tmp, 'pkg'), { recursive: true });
      fs.mkdirSync(path.join(tmp, 'tests'), { recursive: true });
      fs.writeFileSync(path.join(tmp, 'pkg', '__init__.py'), '');
      fs.writeFileSync(path.join(tmp, 'pkg', 'app.py'), c.baseSrc);
      fs.writeFileSync(path.join(tmp, 'tests', 'test_app.py'), c.baseTest);
    }

    execFileSync('git', ['init'], { cwd: tmp, stdio: 'pipe' });
    execFileSync('git', ['config', 'user.email', 'test@conclave.local'], { cwd: tmp, stdio: 'pipe' });
    execFileSync('git', ['config', 'user.name', 'Conclave'], { cwd: tmp, stdio: 'pipe' });
    execFileSync('git', ['add', '.'], { cwd: tmp, stdio: 'pipe' });
    execFileSync('git', ['commit', '-m', 'base'], { cwd: tmp, stdio: 'pipe' });

    if (c.lang === 'ts') {
      fs.writeFileSync(path.join(tmp, 'src', 'app.ts'), c.prSrc);
      fs.writeFileSync(path.join(tmp, 'test', 'app.test.ts'), c.prTest);
    } else {
      fs.writeFileSync(path.join(tmp, 'pkg', 'app.py'), c.prSrc);
      fs.writeFileSync(path.join(tmp, 'tests', 'test_app.py'), c.prTest);
    }

    const res = spawnSync(process.execPath, [BUNDLE_PATH, '--diff', 'HEAD', '--max-comments', '3'], {
      cwd: tmp,
      encoding: 'utf8',
      timeout: 60_000,
      windowsHide: true
    });
    const stdout = String(res.stdout ?? '');
    const rep = JSON.parse(stdout.slice(Math.max(0, stdout.indexOf('{'))));
    const inlineComments = (rep.githubReview?.comments ?? []).length;
    const provenBugs = (rep.provenProductionBugs ?? []).length;
    const allSurvivors = (rep.provenUncaughtFaults ?? []).length;
    const lowDowngraded = (rep.provenUncaughtFaults ?? []).filter((f: any) => f.severity === 'low').length;
    const amhrKilled = (rep.faults ?? []).some((f: any) => String(f.id).startsWith('amhr_') && f.status === 'KILLED');
    return {
      id: c.id,
      label: c.label,
      baselinePassed: Boolean(rep.baselineTestsPassed),
      amhrKilled,
      inlineAlert: provenBugs > 0 || inlineComments > 0,
      anySignal: provenBugs > 0 || allSurvivors > 0,
      inlineComments,
      allSurvivors,
      lowDowngraded
    };
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

const sha = crypto.createHash('sha256').update(fs.readFileSync(BUNDLE_PATH)).digest('hex').toUpperCase();
if (sha !== EXPECTED_SHA) throw new Error(`SHA mismatch: ${sha}`);
console.log(`Frozen Conclave v11.0 SHA-256: ${sha}\n=== WEAK-TEST AGENT PR STRESS BENCHMARK (N = ${CASES.length}) ===`);

const rows: Array<ReturnType<typeof runCase>> = [];
for (const c of CASES) {
  const t0 = Date.now();
  const r = runCase(c);
  rows.push(r);
  console.log(
    `  ${r.id.padEnd(26)} [${r.label.padEnd(13)}] base=${r.baselinePassed} inline=${String(r.inlineAlert).padEnd(5)} anySignal=${String(r.anySignal).padEnd(5)} (cmts=${r.inlineComments}, surv=${r.allSurvivors}, downgradedLow=${r.lowDowngraded}) [${((Date.now() - t0) / 1000).toFixed(1)}s]`
  );
}

const summarize = (pred: (r: (typeof rows)[number]) => boolean) => {
  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (const r of rows) {
    const p = pred(r);
    if (r.label === 'WEAK_TEST_LIE') { if (p) tp++; else fn++; }
    else { if (p) fp++; else tn++; }
  }
  const prec = tp + fp > 0 ? tp / (tp + fp) : 1;
  const rec = tp / (tp + fn);
  const f1 = prec + rec > 0 ? (2 * prec * rec) / (prec + rec) : 0;
  return { tp, fp, fn, tn, precision: Number(prec.toFixed(4)), recall: Number(rec.toFixed(4)), fpRate: Number((fp / (fp + tn)).toFixed(4)), f1: Number(f1.toFixed(4)) };
};

console.log('\nDefault Inline (Rule B ON):', JSON.stringify(summarize((r) => r.inlineAlert)));
console.log('Any Surviving Mutant (JSON telemetry / Rule B OFF):', JSON.stringify(summarize((r) => r.anySignal)));
