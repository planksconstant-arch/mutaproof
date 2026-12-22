import crypto from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import {
  checkAirGapLlmUrl,
  createOpenAiCompatibleSurvivorTriageProposer,
  discoverCargoBinary,
  discoverGoBinary,
  discoverHeadlessBrowserBinary,
  discoverPythonToolchain,
  evaluateEnterprisePolicy,
  extractGoRustDiffScopedMutants,
  parseUnifiedDiffChangedLines,
  renderSarif210,
  runInfraAndMigrationContractGate,
  runLiveSqlMigrationSandbox,
  SemanticAchDiffMutator,
  signAchInTotoAttestation,
  spliceBraceBlockFunctionToBase,
  verifyAchInTotoAttestation
} from '../src/index.js';

const execFileAsync = promisify(execFile);

describe('@conclave/check-diff — Open-Source ACH Hybrid Engine ("Verify, Don\'t Opine")', () => {
  it('proves uncaught semantic faults, discards syntax-broken LLM mutants, deduplicates overlaps, verifies regression tests, and safely applies --apply-tests', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-ach-unit-'));
    try {
      await fs.mkdir(path.join(tmp, 'src'), { recursive: true });
      await fs.mkdir(path.join(tmp, 'test'), { recursive: true });
      await fs.writeFile(path.join(tmp, 'package.json'), JSON.stringify({ name: 'demo', type: 'module' }));
      await fs.writeFile(
        path.join(tmp, 'src', 'auth.ts'),
        [
          'export function normalizeToken(raw: string): string {',
          '  if (!raw) throw new Error("empty token");',
          '  return raw.trim();',
          '}',
          'export function updateMax(x: number, best: number): number {',
          '  if (x > best) best = x;',
          '  return best;',
          '}',
          ''
        ].join('\n')
      );
      await fs.writeFile(
        path.join(tmp, 'test', 'auth.test.ts'),
        [
          `import test from 'node:test';`,
          `import assert from 'node:assert/strict';`,
          `import { normalizeToken, updateMax } from '../src/auth.ts';`,
          `test('trims valid token', () => assert.equal(normalizeToken('  abc  '), 'abc'));`,
          `test('tracks max', () => assert.equal(updateMax(5, 2), 5));`,
          ''
        ].join('\n')
      );

      const mutator = new SemanticAchDiffMutator();
      const report = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        targetFiles: ['src/auth.ts'],
        testBinary: process.execPath,
        testArgs: ['--experimental-strip-types', '--test', 'test/auth.test.ts'],
        applyVerifiedTests: true,
        detectLatentBugs: false,
        llmProposer: async () => [
          {
            id: 'llm_broken_syntax',
            filePath: 'src/auth.ts',
            line: 2,
            category: 'domain_semantic',
            severity: 'high',
            originalSnippet: 'if (!raw) throw new Error("empty token");',
            mutatedSnippet: 'if (!raw {{{ BROKEN SYNTAX',
            description: 'Broken syntax mutant must be discarded before running tests',
            source: 'llm_ach'
          },
          {
            id: 'llm_empty_throw_bypass',
            filePath: 'src/auth.ts',
            line: 2,
            category: 'exception_or_error_path',
            severity: 'high',
            originalSnippet: 'if (!raw) throw new Error("empty token");',
            mutatedSnippet: '/* fault: allow empty token */',
            description: 'Allows empty token without throwing',
            suggestedTest: 'Assert normalizeToken("") throws',
            suggestedTestCode: [
              `import test from 'node:test';`,
              `import assert from 'node:assert/strict';`,
              `import { normalizeToken } from '../src/auth.ts';`,
              `test('rejects empty token', () => assert.throws(() => normalizeToken('')));`
            ].join('\n'),
            source: 'llm_ach'
          }
        ]
      });

      expect(report.baselineTestsPassed).toBe(true);
      expect(report.invalidSyntaxDiscardedCount).toBeGreaterThanOrEqual(1);
      expect(report.equivalentFilteredCount).toBeGreaterThanOrEqual(1); // line 6 max-update `x > best` -> `>=`
      expect(report.provenUncaughtFaults.length).toBeGreaterThanOrEqual(1);
      expect(report.verifiedRegressionTestsCount).toBeGreaterThanOrEqual(1);
      expect(report.appliedTestsFilePath).toBe('test/conclave-ach-regressions.test.ts');
      expect(report.markdownComment).toContain('VERIFIED REGRESSION TEST');
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('accelerates TypeScript Vitest mutation batches using the warm in-memory vmThreads runner with 100% kill parity', async () => {
    const tmp = await fs.mkdtemp(path.join(process.cwd(), '.tmp-vitest-warm-unit-'));
    try {
      await fs.writeFile(path.join(tmp, 'package.json'), JSON.stringify({ name: 'warm-vitest-unit', type: 'module' }));
      await fs.writeFile(
        path.join(tmp, 'vitest.config.ts'),
        `import { defineConfig } from 'vitest/config';\nexport default defineConfig({ test: { include: ['test/**/*.test.ts'], environment: 'node' } });\n`
      );
      await fs.mkdir(path.join(tmp, 'src'), { recursive: true });
      await fs.mkdir(path.join(tmp, 'test'), { recursive: true });
      await fs.writeFile(
        path.join(tmp, 'src', 'clamp.ts'),
        [
          'export function clamp(x: number, lo: number, hi: number): number {',
          '  if (x < lo) return lo;',
          '  if (x > hi) return hi;',
          '  return x;',
          '}',
          'export function isAdult(age: number): boolean {',
          '  return age >= 18;',
          '}',
          ''
        ].join('\n')
      );
      await fs.writeFile(
        path.join(tmp, 'test', 'clamp.test.ts'),
        [
          `import { describe, expect, it } from 'vitest';`,
          `import { clamp, isAdult } from '../src/clamp.ts';`,
          `describe('clamp', () => {`,
          `  it('clamps bounds', () => {`,
          `    expect(clamp(-2, 0, 10)).toBe(0);`,
          `    expect(clamp(5, 0, 10)).toBe(5);`,
          `    expect(clamp(12, 0, 10)).toBe(10);`,
          `  });`,
          `  it('checks adult without exact 18 boundary', () => {`,
          `    expect(isAdult(25)).toBe(true);`,
          `    expect(isAdult(12)).toBe(false);`,
          `  });`,
          `});`,
          ''
        ].join('\n')
      );

      const vitestCli = path.resolve('node_modules/vitest/vitest.mjs');
      const mutator = new SemanticAchDiffMutator();
      const report = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        targetFiles: ['src/clamp.ts'],
        testBinary: process.execPath,
        testArgs: [vitestCli, 'run', 'test/clamp.test.ts'],
        warmVitestRunner: true,
        detectLatentBugs: false,
        includeBuiltinSemantic: false,
        maxAstMutants: 8,
        concurrency: 1
      });

      expect(report.baselineTestsPassed).toBe(true);
      expect(report.usedWarmVitestRunner).toBe(true);
      expect(report.validFaultsEvaluated).toBeGreaterThanOrEqual(3);
      // `age >= 18` -> `age > 18` MUST survive because 18 is untested!
      expect(report.provenUncaughtFaults.some((f) => f.line === 7)).toBe(true);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('mechanically proves real latent production bugs on unmodified Python code (and silently discards non-reproducing claims)', async () => {
    const py = discoverPythonToolchain().pytestPythonBin;
    if (!py) return;

    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-bug-probe-'));
    try {
      await fs.mkdir(path.join(tmp, 'src', 'mini'), { recursive: true });
      await fs.mkdir(path.join(tmp, 'tests'), { recursive: true });
      await fs.writeFile(path.join(tmp, 'src', 'mini', '__init__.py'), '');
      // Contains the exact Python 3 bytes indexing bug class found in psf/requests!
      await fs.writeFile(
        path.join(tmp, 'src', 'mini', 'names.py'),
        [
          'import os',
          '',
          'def guess_filename(obj):',
          '    name = getattr(obj, "name", None)',
          '    if name and isinstance(name, (str, bytes)) and name[0] != "<" and name[-1] != ">":',
          '        return os.path.basename(name)',
          '    return None',
          ''
        ].join('\n')
      );
      await fs.writeFile(
        path.join(tmp, 'tests', 'test_names.py'),
        [
          'from types import SimpleNamespace',
          'from mini.names import guess_filename',
          'def test_valid_name():',
          '    assert guess_filename(SimpleNamespace(name="/tmp/report.txt")) == "report.txt"',
          '    assert guess_filename(SimpleNamespace(name=123)) is None',
          ''
        ].join('\n')
      );

      const mutator = new SemanticAchDiffMutator();
      const report = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        targetFiles: ['src/mini/names.py'],
        testBinary: py,
        testArgs: [
          '-c',
          'import os, sys, pytest; sys.path.insert(0, os.path.abspath("src")); raise SystemExit(pytest.main(["-q", "tests/test_names.py"]))'
        ],
        warmPythonRunner: true,
        detectLatentBugs: true,
        // Inject a fake non-reproducing LLM bug claim alongside deterministic probe to ensure false claims are discarded!
        bugReproProposer: async () => [
          {
            filePath: 'src/mini/names.py',
            line: 5,
            title: 'False alarm that passes on unmodified code',
            bugClass: 'fake_bug',
            explanation: 'Should be dropped because assertion passes',
            reproLanguage: 'python',
            reproCode: 'assert 1 + 1 == 2',
            source: 'llm_bug_hunter'
          }
        ]
      });

      expect(report.baselineTestsPassed).toBe(true);
      expect(report.usedWarmPythonRunner).toBe(true);
      expect(report.provenProductionBugs.length).toBe(1);
      expect(report.provenProductionBugs[0]!.bugClass).toBe('python3_bytes_str_index_bug');
      expect(report.provenProductionBugs[0]!.verdict).toBe('PROVEN_PRODUCTION_BUG');
      expect(report.markdownComment).toContain('PROVEN PRODUCTION BUG');
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('enforces strict CI-only Ed25519 in-toto v1 signing (refuses same-host local signing without CI key)', () => {
    const prevKey = process.env.CONCLAVE_AUTHORITY_PRIVATE_KEY_PEM;
    const prevCi = process.env.CI;
    delete process.env.CONCLAVE_AUTHORITY_PRIVATE_KEY_PEM;
    delete process.env.CI;

    const dummySummary = {
      engine: 'conclave-ach-hybrid-v2' as const,
      diffBaseRef: 'HEAD',
      testRunnerLabel: 'pytest -q',
      baselineTestsPassed: true,
      effectiveKillScore: 1,
      minKillScoreThreshold: 0.75,
      passedGate: true,
      advisory: true,
      validFaultsEvaluated: 5,
      provenUncaughtFaultsCount: 0,
      provenProductionBugsCount: 0,
      verifiedRegressionTestsCount: 0,
      equivalentFilteredCount: 0,
      invalidSyntaxDiscardedCount: 0
    };

    try {
      // Must refuse when no CI key is present
      expect(() => signAchInTotoAttestation(dummySummary, { 'src/a.ts': 'export const a = 1;' })).toThrow(
        /Refusing to sign attestation/i
      );

      // Succeeds when explicit CI key + CI provider are provided
      const pair = crypto.generateKeyPairSync('ed25519');
      const privPem = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
      const pubPem = pair.publicKey.export({ type: 'spki', format: 'pem' }).toString();

      const att = signAchInTotoAttestation(
        dummySummary,
        { 'src/a.ts': 'export const a = 1;' },
        { privateKeyPem: privPem, ciProvider: 'github-actions' }
      );
      expect(att._type).toBe('https://in-toto.io/Statement/v1');
      expect(att.predicate.trustBoundary.signingMode).toBe('ci_isolated_env_key');
      expect(verifyAchInTotoAttestation(att, { trustedPublicKeyPem: pubPem }).valid).toBe(true);

      // Tampering breaks signature
      const tampered = structuredClone(att);
      tampered.predicate.effectiveKillScore = 0.0;
      expect(verifyAchInTotoAttestation(tampered, { trustedPublicKeyPem: pubPem }).valid).toBe(false);
    } finally {
      if (prevKey !== undefined) process.env.CONCLAVE_AUTHORITY_PRIVATE_KEY_PEM = prevKey;
      if (prevCi !== undefined) process.env.CI = prevCi;
    }
  });

  it('runs standalone zero-dep conclave-diff.cjs OUTSIDE the repository (CLI, CI --attest, --verify-attestation, and 1-tool --mcp)', async () => {
    const bundleSrc = path.resolve('packages/check-diff/dist/conclave-diff.cjs');
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-standalone-diff-'));
    try {
      const isolatedBin = path.join(tmp, 'conclave-diff.cjs');
      await fs.copyFile(bundleSrc, isolatedBin);

      const repo = path.join(tmp, 'app');
      await fs.mkdir(path.join(repo, 'src'), { recursive: true });
      await fs.mkdir(path.join(repo, 'test'), { recursive: true });
      await fs.writeFile(path.join(repo, 'package.json'), JSON.stringify({ name: 'iso', type: 'module' }));
      await fs.writeFile(
        path.join(repo, 'src', 'limit.ts'),
        'export function cap(n: number): number {\n  return Math.min(n, 100);\n}\n'
      );
      await fs.writeFile(
        path.join(repo, 'test', 'limit.test.ts'),
        `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { cap } from '../src/limit.ts';\ntest('small value', () => assert.equal(cap(5), 5));\n`
      );

      // 1. CLI + CI-isolated Ed25519 in-toto attestation
      const pair = crypto.generateKeyPairSync('ed25519');
      const privPem = pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
      const pubPemPath = path.join(tmp, 'ci-pub.pem');
      await fs.writeFile(pubPemPath, pair.publicKey.export({ type: 'spki', format: 'pem' }).toString(), 'utf8');

      const attPath = path.join(repo, '.conclave', 'diff.intoto.json');
      const cliOut = await execFileAsync(
        process.execPath,
        [isolatedBin, 'src/limit.ts', '--attest', attPath],
        {
          cwd: repo,
          env: { ...process.env, CI: 'true', CONCLAVE_AUTHORITY_PRIVATE_KEY_PEM: privPem },
          timeout: 30_000,
          windowsHide: true
        }
      );
      const parsed = JSON.parse(cliOut.stdout);
      expect(parsed.baselineTestsPassed).toBe(true);
      expect(parsed.provenUncaughtFaults.length).toBeGreaterThanOrEqual(1);

      // 2. Offline attestation verification with pinned public key
      const verifyOut = await execFileAsync(
        process.execPath,
        [isolatedBin, '--verify-attestation', attPath, '--trusted-key', pubPemPath],
        { cwd: repo, timeout: 15_000, windowsHide: true }
      );
      expect(JSON.parse(verifyOut.stdout).valid).toBe(true);

      // 3. Focused 1-tool MCP server (`tools/list` exposes strictly `conclave_check_diff`)
      const mcpTools = await new Promise<string[]>((resolve, reject) => {
        const child = spawn(process.execPath, [isolatedBin, '--mcp', '--workspace', repo], {
          cwd: repo,
          stdio: ['pipe', 'pipe', 'pipe'],
          windowsHide: true
        });
        let buf = '';
        child.stdout.on('data', (d) => {
          buf += d.toString('utf8');
          const lines = buf.split(/\r?\n/).filter(Boolean);
          for (const ln of lines) {
            try {
              const msg = JSON.parse(ln);
              if (msg.id === 2 && msg.result?.tools) {
                child.kill();
                resolve(msg.result.tools.map((t: { name: string }) => t.name));
              }
            } catch {
              // wait for full line
            }
          }
        });
        child.on('error', reject);
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) + '\n');
        child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} }) + '\n');
        setTimeout(() => {
          child.kill();
          reject(new Error(`MCP handshake timed out: ${buf}`));
        }, 10_000);
      });
      expect(mcpTools).toEqual(['conclave_check_diff']);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('catches PR regressions via Differential Dodgy-Diff JiTTests, mechanically verifies 1-click fixes (rejecting bad fixes), and exports GitHub inline suggestion JSON', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-dodgy-diff-'));
    try {
      await fs.mkdir(path.join(tmp, 'src'), { recursive: true });
      await fs.mkdir(path.join(tmp, 'test'), { recursive: true });
      await fs.writeFile(path.join(tmp, 'package.json'), JSON.stringify({ name: 'diff-demo', type: 'module' }));
      await fs.writeFile(
        path.join(tmp, 'test', 'fmt.test.ts'),
        [
          `import test from 'node:test';`,
          `import assert from 'node:assert/strict';`,
          `import { safeLabel } from '../src/fmt.ts';`,
          `test('formats normal label', () => assert.equal(safeLabel('hello'), 'HELLO'));`,
          ''
        ].join('\n')
      );

      // Base commit (HEAD): safely handles null/undefined without crashing
      await fs.writeFile(
        path.join(tmp, 'src', 'fmt.ts'),
        [
          'export function safeLabel(input: string | null | undefined): string {',
          '  if (input == null) return "";',
          '  return input.trim().toUpperCase();',
          '}',
          ''
        ].join('\n')
      );

      await execFileAsync('git', ['init'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['config', 'user.email', 'test@conclave.dev'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['config', 'user.name', 'Conclave Test'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['add', '.'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['commit', '-m', 'base'], { cwd: tmp, windowsHide: true });

      // PR working tree: AI agent accidentally drops the null guard -> existing test STILL PASSES,
      // but Differential Dodgy-Diff JiTTest catches base=OK vs PR=TypeError crash!
      await fs.writeFile(
        path.join(tmp, 'src', 'fmt.ts'),
        [
          'export function safeLabel(input: string | null | undefined): string {',
          '  return (input as string).trim().toUpperCase();',
          '}',
          ''
        ].join('\n')
      );

      const mutator = new SemanticAchDiffMutator();

      // 1. Bad fix (breaks existing test) MUST be rejected!
      const badFixReport = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        targetFiles: ['src/fmt.ts'],
        testBinary: process.execPath,
        testArgs: ['--experimental-strip-types', '--test', 'test/fmt.test.ts'],
        fixProposer: async () => ({
          filePath: 'src/fmt.ts',
          originalSnippet: '  return (input as string).trim().toUpperCase();',
          fixedSnippet: '  return "";',
          rationale: 'Bad fix that breaks normal hello test'
        })
      });
      expect(badFixReport.provenProductionBugs.length).toBeGreaterThanOrEqual(1);
      expect(badFixReport.provenProductionBugs[0]!.source).toBe('differential_jittest');
      expect(badFixReport.verifiedFixesCount).toBe(0);

      // 2. Good fix (repro PASSES + existing test PASSES 100%) MUST earn VERIFIED_FIX + GitHub suggestion block!
      const goodFixReport = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        targetFiles: ['src/fmt.ts'],
        testBinary: process.execPath,
        testArgs: ['--experimental-strip-types', '--test', 'test/fmt.test.ts'],
        maxInlineComments: 2,
        fixProposer: async () => ({
          filePath: 'src/fmt.ts',
          originalSnippet: '  return (input as string).trim().toUpperCase();',
          fixedSnippet: '  if (input == null) return "";\n  return input.trim().toUpperCase();',
          rationale: 'Restore nullish guard before calling .trim()'
        })
      });

      expect(goodFixReport.provenProductionBugs.length).toBeGreaterThanOrEqual(1);
      expect(goodFixReport.verifiedFixesCount).toBe(1);
      expect(goodFixReport.githubReview.comments.length).toBeLessThanOrEqual(2);
      expect(goodFixReport.githubReview.comments[0]!.hasVerifiedFix).toBe(true);
      expect(goodFixReport.githubReview.comments[0]!.body).toContain('```suggestion');
      expect(goodFixReport.markdownComment).toContain('VERIFIED 1-CLICK FIX');
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('runs bounded 2-turn self-repair on LLM Catching-JiTTest repros when attempt 1 fails with ImportError', async () => {
    const py = discoverPythonToolchain().pytestPythonBin;
    if (!py) return;

    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-2turn-jittest-'));
    try {
      await fs.mkdir(path.join(tmp, 'src', 'calc'), { recursive: true });
      await fs.mkdir(path.join(tmp, 'tests'), { recursive: true });
      await fs.writeFile(path.join(tmp, 'src', 'calc', '__init__.py'), '');
      await fs.writeFile(
        path.join(tmp, 'src', 'calc', 'ratio.py'),
        [
          'def ratio(a: int, b: int) -> float:',
          '    if a < 0:',
          '        return 0.0',
          '    return a / b',
          ''
        ].join('\n')
      );
      await fs.writeFile(
        path.join(tmp, 'tests', 'test_ratio.py'),
        [
          'from calc.ratio import ratio',
          'def test_positive():',
          '    assert ratio(10, 2) == 5.0',
          ''
        ].join('\n')
      );

      let calls = 0;
      let sawPrevErr = false;
      const mutator = new SemanticAchDiffMutator();
      const report = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        targetFiles: ['src/calc/ratio.py'],
        testBinary: py,
        testArgs: [
          '-c',
          'import os, sys, pytest; sys.path.insert(0, os.path.abspath("src")); raise SystemExit(pytest.main(["-q", "tests/test_ratio.py"]))'
        ],
        enableActiveFuzzer: false,
        bugReproProposer: async (inp) => {
          calls++;
          if (inp.previousAttemptError) sawPrevErr = true;
          if (calls === 1) {
            // Attempt 1 intentionally uses a wrong import path -> triggers bounded repair!
            return [
              {
                filePath: 'src/calc/ratio.py',
                line: 4,
                title: 'ZeroDivisionError when b == 0',
                bugClass: 'zero_div',
                explanation: 'Divides by zero',
                reproLanguage: 'python',
                reproCode: 'from wrong_module_name import ratio\nratio(10, 0)',
                source: 'llm_bug_hunter'
              }
            ];
          }
          // Attempt 2 fixes the import!
          return [
            {
              filePath: 'src/calc/ratio.py',
              line: 4,
              title: 'ZeroDivisionError when b == 0',
              bugClass: 'zero_div',
              explanation: 'Divides by zero when b == 0',
              reproLanguage: 'python',
              reproCode: 'from calc.ratio import ratio\nratio(10, 0)',
              source: 'llm_bug_hunter'
            }
          ];
        }
      });

      expect(calls).toBe(2);
      expect(sawPrevErr).toBe(true);
      expect(report.provenProductionBugs.length).toBe(1);
      expect(report.provenProductionBugs[0]!.errorSignature).toContain('ZeroDivisionError');
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('fuzzes async class methods with DI constructor stubs, resolves cross-file call-graph context, and slices unit tests by import graph (skipping e2e)', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-async-di-ctx-'));
    try {
      await fs.mkdir(path.join(tmp, 'src'), { recursive: true });
      await fs.mkdir(path.join(tmp, 'test', 'e2e'), { recursive: true });
      await fs.writeFile(path.join(tmp, 'package.json'), JSON.stringify({ name: 'async-di-demo', type: 'module' }));
      await fs.writeFile(
        path.join(tmp, 'src', 'types.ts'),
        'export interface AuthReq { headers: Record<string, string | undefined>; }\n'
      );
      await fs.writeFile(
        path.join(tmp, 'src', 'auth-handler.ts'),
        [
          `import type { AuthReq } from './types.ts';`,
          'export class AuthController {',
          '  private readonly db: unknown;',
          '  private readonly audit: unknown;',
          '  constructor(db: unknown, audit: unknown) { this.db = db; this.audit = audit; }',
          '  async extractBearer(req: AuthReq): Promise<string> {',
          '    return (req.headers.authorization as string).split(" ")[1] ?? "";',
          '  }',
          '}',
          ''
        ].join('\n')
      );
      await fs.writeFile(
        path.join(tmp, 'src', 'router.ts'),
        [
          `import { AuthController } from './auth-handler.ts';`,
          'export async function route(ctrl: AuthController, req: any) {',
          '  return ctrl.extractBearer(req);',
          '}',
          ''
        ].join('\n')
      );
      // Notice filename does NOT match `auth-handler` — import-graph slicer must find it AND skip e2e!
      await fs.writeFile(
        path.join(tmp, 'test', 'session-flow.test.ts'),
        [
          `import test from 'node:test';`,
          `import assert from 'node:assert/strict';`,
          `import { AuthController } from '../src/auth-handler.ts';`,
          `test('extracts bearer when header present', async () => {`,
          `  const c = new AuthController({}, {});`,
          `  assert.equal(await c.extractBearer({ headers: { authorization: 'Bearer tok123' } }), 'tok123');`,
          `});`,
          ''
        ].join('\n')
      );
      await fs.writeFile(
        path.join(tmp, 'test', 'e2e', 'auth-handler.e2e.test.ts'),
        `throw new Error('SLOW E2E SUITE SHOULD NOT HAVE BEEN SELECTED OVER FAST UNIT TEST');\n`
      );

      let capturedCrossFileContext = '';
      const mutator = new SemanticAchDiffMutator();
      const report = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        targetFiles: ['src/auth-handler.ts'],
        llmProposer: async (inp) => {
          capturedCrossFileContext = inp.crossFileContext ?? '';
          return [];
        }
      });

      // 1. Import-graph slicer picked fast unit test (`session-flow.test.ts`) and skipped slow e2e!
      expect(report.baselineTestsPassed).toBe(true);
      expect(report.testRunnerLabel).toContain('session-flow.test.ts');
      expect(report.testRunnerLabel).not.toContain('e2e');

      // 2. Cross-file context pack resolved BOTH local imported contract (`types.ts`) AND caller (`router.ts`)!
      expect(report.crossFileSymbolsResolved).toBeGreaterThanOrEqual(1);
      expect(capturedCrossFileContext).toContain('src/types.ts');
      expect(capturedCrossFileContext).toContain('src/router.ts');

      // 3. Zero-LLM async + DI constructor fuzzer caught the real TypeError when `authorization` header is missing!
      expect(report.provenProductionBugs.length).toBeGreaterThanOrEqual(1);
      expect(report.provenProductionBugs[0]!.source).toBe('active_fuzzer');
      expect(report.provenProductionBugs[0]!.errorSignature).toMatch(/TypeError/i);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('runs single-shot batched survivorTriageProposer to auto-verify 1-click tests on builtin_semantic survivors (zero homework)', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-zero-homework-'));
    try {
      await fs.mkdir(path.join(tmp, 'src'), { recursive: true });
      await fs.mkdir(path.join(tmp, 'test'), { recursive: true });
      await fs.writeFile(path.join(tmp, 'package.json'), JSON.stringify({ name: 'zero-hw', type: 'module' }));
      await fs.writeFile(
        path.join(tmp, 'src', 'route-label.ts'),
        [
          'export function parseParamLabel(label: string): string | null {',
          '  const m = label.match(/^:([a-zA-Z_]+)$/);',
          '  return m ? m[1]! : null;',
          '}',
          ''
        ].join('\n')
      );
      await fs.writeFile(
        path.join(tmp, 'test', 'route-label.test.ts'),
        [
          `import test from 'node:test';`,
          `import assert from 'node:assert/strict';`,
          `import { parseParamLabel } from '../src/route-label.ts';`,
          `test('parses valid param label', () => assert.equal(parseParamLabel(':id'), 'id'));`,
          ''
        ].join('\n')
      );

      let triageCalls = 0;
      let sawTestStyle = false;
      const mutator = new SemanticAchDiffMutator();
      const report = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        targetFiles: ['src/route-label.ts'],
        enableActiveFuzzer: false,
        includeSyntacticAst: false,
        survivorTriageProposer: async (inp) => {
          triageCalls++;
          sawTestStyle = Boolean(inp.testStyleExcerpt?.includes('route-label.test.ts'));
          const byFaultId: Record<string, { isEquivalentOrCosmetic: boolean; reason: string; suggestedTestCode?: string }> = {};
          for (const s of inp.survivors) {
            byFaultId[s.faultId] = {
              isEquivalentOrCosmetic: false,
              reason: 'Unanchored regex falsely matches junk before colon.',
              suggestedTestCode: [
                `import test from 'node:test';`,
                `import assert from 'node:assert/strict';`,
                `import { parseParamLabel } from '../src/route-label.ts';`,
                `test('rejects leading junk before colon', () => assert.equal(parseParamLabel('foo:id'), null));`
              ].join('\n')
            };
          }
          return { byFaultId, latentBugs: [] };
        }
      });

      expect(report.baselineTestsPassed).toBe(true);
      expect(triageCalls).toBe(1);
      expect(sawTestStyle).toBe(true);
      expect(report.verifiedRegressionTestsCount).toBe(1);
      expect(report.provenUncaughtFaults[0]!.suggestedTestVerified).toBe(true);
      expect(report.githubReview.comments[0]!.body).toContain('VERIFIED 1-CLICK TEST');
      expect(report.githubReview.comments[0]!.body).toContain('foo:id');
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('performs bounded 1-turn self-repair when attempt 1 returns DID_NOT_KILL_MUTANT and promotes repaired test to VERIFIED_KILLS_MUTANT', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-test-self-repair-'));
    try {
      await fs.mkdir(path.join(tmp, 'src'), { recursive: true });
      await fs.mkdir(path.join(tmp, 'test'), { recursive: true });
      await fs.writeFile(path.join(tmp, 'package.json'), JSON.stringify({ name: 'repair-demo', type: 'module' }));
      await fs.writeFile(
        path.join(tmp, 'src', 'route-label.ts'),
        [
          'export function parseParamLabel(label: string): string | null {',
          '  const m = label.match(/^:([a-zA-Z_]+)$/);',
          '  return m ? m[1]! : null;',
          '}',
          ''
        ].join('\n')
      );
      await fs.writeFile(
        path.join(tmp, 'test', 'route-label.test.ts'),
        [
          `import test from 'node:test';`,
          `import assert from 'node:assert/strict';`,
          `import { parseParamLabel } from '../src/route-label.ts';`,
          `test('parses valid param label', () => assert.equal(parseParamLabel(':id'), 'id'));`,
          ''
        ].join('\n')
      );

      let calls = 0;
      let sawRepairFeedback = false;
      const mutator = new SemanticAchDiffMutator();
      const report = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        targetFiles: ['src/route-label.ts'],
        enableActiveFuzzer: false,
        includeSyntacticAst: false,
        survivorTriageProposer: async (inp) => {
          calls++;
          if (inp.previousTestFeedback && Object.keys(inp.previousTestFeedback).length > 0) {
            sawRepairFeedback = Object.values(inp.previousTestFeedback).some((fb) =>
              fb.includes('DID_NOT_KILL_MUTANT')
            );
          }
          const byFaultId: Record<string, { isEquivalentOrCosmetic: boolean; reason: string; suggestedTestCode?: string }> = {};
          for (const s of inp.survivors) {
            byFaultId[s.faultId] = {
              isEquivalentOrCosmetic: false,
              reason: 'Unanchored regex falsely matches junk before colon.',
              suggestedTestCode:
                calls === 1
                  ? [
                      `import test from 'node:test';`,
                      `import assert from 'node:assert/strict';`,
                      `import { parseParamLabel } from '../src/route-label.ts';`,
                      // Weak test that passes on BOTH original and unanchored mutant -> triggers 1-turn self-repair!
                      `test('weak test still passes on mutant', () => assert.equal(parseParamLabel(':user'), 'user'));`
                    ].join('\n')
                  : [
                      `import test from 'node:test';`,
                      `import assert from 'node:assert/strict';`,
                      `import { parseParamLabel } from '../src/route-label.ts';`,
                      `test('repaired test kills unanchored regex', () => assert.equal(parseParamLabel('junk:user'), null));`
                    ].join('\n')
            };
          }
          return { byFaultId, latentBugs: [] };
        }
      });

      expect(calls).toBe(2);
      expect(sawRepairFeedback).toBe(true);
      expect(report.verifiedRegressionTestsCount).toBe(1);
      expect(report.provenUncaughtFaults[0]!.suggestedTestVerificationStatus).toBe('VERIFIED_KILLS_MUTANT');
      expect(report.githubReview.suppressedUnverifiedCount).toBe(0);
      expect(report.githubReview.comments.length).toBe(1);
      expect(report.githubReview.comments[0]!.body).toContain('junk:user');
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('enforces strict zero-unverified inline policy while emitting always-on ROI checkRunSummary', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-strict-unverified-'));
    try {
      await fs.mkdir(path.join(tmp, 'src'), { recursive: true });
      await fs.mkdir(path.join(tmp, 'test'), { recursive: true });
      await fs.writeFile(path.join(tmp, 'package.json'), JSON.stringify({ name: 'strict-demo', type: 'module' }));
      await fs.writeFile(
        path.join(tmp, 'src', 'route-label.ts'),
        [
          'export function parseParamLabel(label: string): string | null {',
          '  const m = label.match(/^:([a-zA-Z_]+)$/);',
          '  return m ? m[1]! : null;',
          '}',
          ''
        ].join('\n')
      );
      await fs.writeFile(
        path.join(tmp, 'test', 'route-label.test.ts'),
        [
          `import test from 'node:test';`,
          `import assert from 'node:assert/strict';`,
          `import { parseParamLabel } from '../src/route-label.ts';`,
          `test('parses valid param label', () => assert.equal(parseParamLabel(':id'), 'id'));`,
          ''
        ].join('\n')
      );

      const mutator = new SemanticAchDiffMutator();
      const report = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        targetFiles: ['src/route-label.ts'],
        enableActiveFuzzer: false,
        includeSyntacticAst: false,
        survivorTriageProposer: async (inp) => {
          const byFaultId: Record<string, { isEquivalentOrCosmetic: boolean; reason: string; suggestedTestCode?: string }> = {};
          for (const s of inp.survivors) {
            byFaultId[s.faultId] = {
              isEquivalentOrCosmetic: false,
              reason: 'Unanchored regex gap',
              suggestedTestCode: [
                `import test from 'node:test';`,
                `import assert from 'node:assert/strict';`,
                `import { parseParamLabel } from '../src/route-label.ts';`,
                `test('always weak test', () => assert.equal(parseParamLabel(':id'), 'id'));`
              ].join('\n')
            };
          }
          return { byFaultId, latentBugs: [] };
        }
      });

      expect(report.provenUncaughtFaults.length).toBeGreaterThanOrEqual(1);
      expect(report.provenUncaughtFaults[0]!.suggestedTestVerificationStatus).toBe('DID_NOT_KILL_MUTANT');
      // Strict zero-unverified inline policy: NO inline PR comment posted!
      expect(report.githubReview.comments.length).toBe(0);
      expect(report.githubReview.suppressedUnverifiedCount).toBe(1);
      // Always-on ROI Check-Run summary is STILL emitted for $GITHUB_STEP_SUMMARY!
      expect(report.githubReview.checkRunSummary).toContain('Check Run ROI Ledger');
      expect(report.githubReview.checkRunSummary).toContain('1 unverified');
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('captures real API token usage, USD COGS, and stage timing breakdown via usageMetrics', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-cogs-telemetry-'));
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => {
        body += c.toString('utf8');
      });
      req.on('end', () => {
        const parsedReq = JSON.parse(body || '{}') as { messages?: Array<{ content?: string }> };
        const userText = parsedReq.messages?.[1]?.content ?? '';
        const faultMatch = /SURVIVOR\s+(\S+)/.exec(userText);
        const faultId = faultMatch?.[1] ?? 'builtin_1';
        const contentJson = JSON.stringify({
          triage: [
            {
              faultId,
              isEquivalentOrCosmetic: false,
              reason: 'Unanchored regex matches junk prefix.',
              suggestedTestCode: [
                `import test from 'node:test';`,
                `import assert from 'node:assert/strict';`,
                `import { parseParamLabel } from '../src/route-label.ts';`,
                `test('rejects prefix', () => assert.equal(parseParamLabel('bad:id'), null));`
              ].join('\n')
            }
          ],
          latentBugs: []
        });
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            choices: [{ message: { content: contentJson } }],
            usage: { prompt_tokens: 1200, completion_tokens: 300, total_tokens: 1500 }
          })
        );
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    const port = typeof addr === 'object' && addr ? addr.port : 0;

    try {
      await fs.mkdir(path.join(tmp, 'src'), { recursive: true });
      await fs.mkdir(path.join(tmp, 'test'), { recursive: true });
      await fs.writeFile(path.join(tmp, 'package.json'), JSON.stringify({ name: 'cogs-demo', type: 'module' }));
      await fs.writeFile(
        path.join(tmp, 'src', 'route-label.ts'),
        [
          'export function parseParamLabel(label: string): string | null {',
          '  const m = label.match(/^:([a-zA-Z_]+)$/);',
          '  return m ? m[1]! : null;',
          '}',
          ''
        ].join('\n')
      );
      await fs.writeFile(
        path.join(tmp, 'test', 'route-label.test.ts'),
        [
          `import test from 'node:test';`,
          `import assert from 'node:assert/strict';`,
          `import { parseParamLabel } from '../src/route-label.ts';`,
          `test('parses valid param label', () => assert.equal(parseParamLabel(':id'), 'id'));`,
          ''
        ].join('\n')
      );

      const mutator = new SemanticAchDiffMutator();
      const report = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        targetFiles: ['src/route-label.ts'],
        enableActiveFuzzer: false,
        includeSyntacticAst: false,
        survivorTriageProposer: createOpenAiCompatibleSurvivorTriageProposer({
          baseUrl: `http://127.0.0.1:${port}/v1`,
          model: 'gpt-4o-mini',
          timeoutMs: 10_000
        })
      });

      expect(report.verifiedRegressionTestsCount).toBe(1);
      expect(report.usageMetrics.llmCallsCount).toBe(1);
      expect(report.usageMetrics.tokenSource).toBe('api_usage');
      expect(report.usageMetrics.promptTokens).toBe(1200);
      expect(report.usageMetrics.completionTokens).toBe(300);
      expect(report.usageMetrics.totalTokens).toBe(1500);
      expect(report.usageMetrics.estimatedUsdCost).toBeCloseTo(0.00036, 5);
      expect(report.usageMetrics.modelsUsed).toContain('gpt-4o-mini');
      expect(report.usageMetrics.baselineMs).toBeGreaterThan(0);
      expect(report.githubReview.checkRunSummary).toContain('1500 tok');
      expect(report.githubReview.checkRunSummary).toContain('api_usage');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('isolates Python src/-layout PYTHONPATH to the mirror worker during mutation and test verification', async () => {
    const py = discoverPythonToolchain().pytestPythonBin;
    if (!py) return;

    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-py-src-iso-'));
    try {
      await fs.mkdir(path.join(tmp, 'src', 'mypkg'), { recursive: true });
      await fs.mkdir(path.join(tmp, 'tests'), { recursive: true });
      await fs.writeFile(path.join(tmp, 'src', 'mypkg', '__init__.py'), '');
      await fs.writeFile(
        path.join(tmp, 'src', 'mypkg', 'guard.py'),
        [
          'def clamp_port(port: int) -> int:',
          '    if port <= 0:',
          '        return 80',
          '    return port',
          ''
        ].join('\n')
      );
      await fs.writeFile(
        path.join(tmp, 'tests', 'test_guard.py'),
        [
          'from mypkg.guard import clamp_port',
          'def test_positive_port():',
          '    assert clamp_port(443) == 443',
          'def test_zero_and_negative_port():',
          '    assert clamp_port(0) == 80',
          '    assert clamp_port(-5) == 80',
          ''
        ].join('\n')
      );

      const mutator = new SemanticAchDiffMutator();
      // Pass a stale PYTHONPATH pointing at the ORIGINAL root/src — mirror worker must prepend its OWN workerDir/src!
      const report = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        targetFiles: ['src/mypkg/guard.py'],
        testBinary: py,
        testArgs: ['-m', 'pytest', '-q', 'tests/test_guard.py'],
        testEnv: { PYTHONPATH: path.join(tmp, 'src') },
        enableActiveFuzzer: false,
        warmPythonRunner: false
      });

      expect(report.baselineTestsPassed).toBe(true);
      expect(report.killedCount).toBeGreaterThanOrEqual(1);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('catches untested behavioral diffs via base-revert oracle on re-exported TS functions while staying 100% silent on tested features and clean refactors', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-diff-oracle-'));
    try {
      await fs.mkdir(path.join(tmp, 'src'), { recursive: true });
      await fs.mkdir(path.join(tmp, 'test'), { recursive: true });
      await fs.writeFile(path.join(tmp, 'package.json'), JSON.stringify({ name: 'oracle-demo', type: 'module' }));
      await fs.writeFile(
        path.join(tmp, 'src', 'escape.ts'),
        [
          'function escapeHtml(raw: string): string {',
          '  return raw',
          '    .replace("<", "&lt;")',
          '    .replace("\'", "&#39;");',
          '}',
          'export { escapeHtml };',
          ''
        ].join('\n')
      );
      await fs.writeFile(
        path.join(tmp, 'test', 'escape.test.ts'),
        [
          `import test from 'node:test';`,
          `import assert from 'node:assert/strict';`,
          `import { escapeHtml } from '../src/escape.ts';`,
          `test('escapes angle bracket', () => assert.equal(escapeHtml('<a>'), '&lt;a>'));`,
          ''
        ].join('\n')
      );

      await execFileAsync('git', ['init'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['config', 'user.email', 'test@conclave.dev'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['config', 'user.name', 'Conclave Test'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['add', '.'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['commit', '-m', 'base'], { cwd: tmp, windowsHide: true });

      const mutator = new SemanticAchDiffMutator();

      // 1. Untested regression (pure deletion of single-quote escape) -> CAUGHT zero-LLM with verified witness!
      await fs.writeFile(
        path.join(tmp, 'src', 'escape.ts'),
        [
          'function escapeHtml(raw: string): string {',
          '  return raw',
          '    .replace("<", "&lt;");',
          '}',
          'export { escapeHtml };',
          ''
        ].join('\n')
      );
      const silentBugReport = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        targetFiles: ['src/escape.ts'],
        testBinary: process.execPath,
        testArgs: ['--experimental-strip-types', '--test', 'test/escape.test.ts']
      });
      expect(silentBugReport.baselineTestsPassed).toBe(true);
      const diffGaps = silentBugReport.provenUncaughtFaults.filter((f) => f.category === 'differential_behavior_drift');
      expect(diffGaps.length).toBeGreaterThanOrEqual(1);
      expect(diffGaps[0]!.suggestedTestVerified).toBe(true);
      expect(silentBugReport.githubReview.comments.length).toBeGreaterThanOrEqual(1);

      // 2. Well-tested intentional change (test asserts new behavior) -> base-revert FAILS tests -> 0 diff-drift alerts!
      await fs.writeFile(
        path.join(tmp, 'test', 'escape.test.ts'),
        [
          `import test from 'node:test';`,
          `import assert from 'node:assert/strict';`,
          `import { escapeHtml } from '../src/escape.ts';`,
          `test('escapes angle bracket', () => assert.equal(escapeHtml('<a>'), '&lt;a>'));`,
          `test('intentionally preserves apostrophe', () => assert.equal(escapeHtml("a'b"), "a'b"));`,
          ''
        ].join('\n')
      );
      const testedFeatureReport = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        targetFiles: ['src/escape.ts'],
        testBinary: process.execPath,
        testArgs: ['--experimental-strip-types', '--test', 'test/escape.test.ts']
      });
      expect(
        testedFeatureReport.provenUncaughtFaults.filter((f) => f.category === 'differential_behavior_drift').length
      ).toBe(0);

      // 3. Clean behavior-preserving refactor -> base(x) === PR(x) -> 0 alerts!
      await execFileAsync('git', ['checkout', '--', 'test/escape.test.ts'], { cwd: tmp, windowsHide: true });
      await fs.writeFile(
        path.join(tmp, 'src', 'escape.ts'),
        [
          'function escapeHtml(raw: string): string {',
          '  const step1 = raw.replace("<", "&lt;");',
          '  return step1.replace("\'", "&#39;");',
          '}',
          'export { escapeHtml };',
          ''
        ].join('\n')
      );
      const cleanRefactorReport = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        targetFiles: ['src/escape.ts'],
        testBinary: process.execPath,
        testArgs: ['--experimental-strip-types', '--test', 'test/escape.test.ts']
      });
      expect(cleanRefactorReport.provenProductionBugs.length).toBe(0);
      expect(cleanRefactorReport.provenUncaughtFaults.length).toBe(0);
      expect(cleanRefactorReport.githubReview.comments.length).toBe(0);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('eliminates Python json.dumps non-serializable FPs and catches deletion-only differential FileNotFoundError regressions', async () => {
    const py = discoverPythonToolchain().pytestPythonBin;
    if (!py) return;

    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-py-diff-del-'));
    try {
      await fs.mkdir(path.join(tmp, 'src', 'iohelp'), { recursive: true });
      await fs.mkdir(path.join(tmp, 'tests'), { recursive: true });
      await fs.writeFile(path.join(tmp, 'src', 'iohelp', '__init__.py'), '');
      await fs.writeFile(
        path.join(tmp, 'src', 'iohelp', 'helpers.py'),
        [
          'import json, os',
          '',
          'def safe_json(obj) -> str:',
          '    return json.dumps(obj)',
          '',
          'def open_if_exists(filename: str):',
          '    if not os.path.isfile(filename):',
          '        return None',
          '    return open(filename, "rb")',
          ''
        ].join('\n')
      );
      await fs.writeFile(
        path.join(tmp, 'tests', 'test_helpers.py'),
        [
          'from iohelp.helpers import safe_json',
          'def test_json():',
          '    assert safe_json({"a": 1}) == \'{"a": 1}\'',
          ''
        ].join('\n')
      );

      await execFileAsync('git', ['init'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['config', 'user.email', 'test@conclave.dev'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['config', 'user.name', 'Conclave Test'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['add', '.'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['commit', '-m', 'base'], { cwd: tmp, windowsHide: true });

      const mutator = new SemanticAchDiffMutator();

      // 1. Clean refactor touching safe_json -> MUST have 0 FPs (no SimpleNamespace JSON TypeError!)
      await fs.writeFile(
        path.join(tmp, 'src', 'iohelp', 'helpers.py'),
        [
          'import json, os',
          '',
          'def safe_json(obj) -> str:',
          '    encoded = json.dumps(obj)',
          '    return encoded',
          '',
          'def open_if_exists(filename: str):',
          '    if not os.path.isfile(filename):',
          '        return None',
          '    return open(filename, "rb")',
          ''
        ].join('\n')
      );
      const cleanJsonReport = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        targetFiles: ['src/iohelp/helpers.py'],
        testBinary: py,
        testArgs: ['-m', 'pytest', '-q', 'tests/test_helpers.py']
      });
      expect(cleanJsonReport.provenProductionBugs.length).toBe(0);

      // 2. Pure deletion of os.path.isfile guard -> MUST catch differential FileNotFoundError regression!
      await fs.writeFile(
        path.join(tmp, 'src', 'iohelp', 'helpers.py'),
        [
          'import json, os',
          '',
          'def safe_json(obj) -> str:',
          '    return json.dumps(obj)',
          '',
          'def open_if_exists(filename: str):',
          '    return open(filename, "rb")',
          ''
        ].join('\n')
      );
      const delGuardReport = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        targetFiles: ['src/iohelp/helpers.py'],
        testBinary: py,
        testArgs: ['-m', 'pytest', '-q', 'tests/test_helpers.py']
      });
      expect(delGuardReport.provenProductionBugs.length).toBeGreaterThanOrEqual(1);
      expect(delGuardReport.provenProductionBugs[0]!.source).toBe('differential_jittest');
      expect(delGuardReport.provenProductionBugs[0]!.errorSignature).toContain('FileNotFoundError');
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('anchors deletion-only unified diff hunks (+line,0) into changedLinesByFile', () => {
    const diff = [
      'diff --git a/src/guard.py b/src/guard.py',
      '--- a/src/guard.py',
      '+++ b/src/guard.py',
      '@@ -168,3 +167,0 @@ def open_if_exists(filename: str):',
      '-    if not os.path.isfile(filename):',
      '-        return None',
      '-'
    ].join('\n');
    const parsed = parseUnifiedDiffChangedLines(diff);
    expect(parsed['src/guard.py']?.has(167)).toBe(true);
  });

  it('resolves extensionless TypeScript relative imports in TS fuzzer via native ESM hook', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-extless-ts-'));
    try {
      await fs.mkdir(path.join(tmp, 'src'), { recursive: true });
      await fs.mkdir(path.join(tmp, 'test'), { recursive: true });
      await fs.writeFile(path.join(tmp, 'package.json'), JSON.stringify({ name: 'extless-demo', type: 'module' }));
      await fs.writeFile(path.join(tmp, 'src', 'helper.ts'), 'export function clean(s: string): string { return s.trim(); }\n');
      await fs.writeFile(
        path.join(tmp, 'src', 'entry.ts'),
        [
          `import { clean } from './helper';`,
          'export function isDot(input: string): boolean {',
          '  return clean(input).startsWith(".");',
          '}',
          ''
        ].join('\n')
      );
      await fs.writeFile(
        path.join(tmp, 'test', 'entry.test.ts'),
        [
          `import test from 'node:test';`,
          `import assert from 'node:assert/strict';`,
          `import { isDot } from '../src/entry.ts';`,
          `test('dot', () => assert.equal(isDot('.a'), true));`,
          ''
        ].join('\n')
      );

      await execFileAsync('git', ['init'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['config', 'user.email', 'test@conclave.dev'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['config', 'user.name', 'Conclave Test'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['add', '.'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['commit', '-m', 'base'], { cwd: tmp, windowsHide: true });

      // Introduce crash regression in file with extensionless import `./helper`
      await fs.writeFile(
        path.join(tmp, 'src', 'entry.ts'),
        [
          `import { clean } from './helper';`,
          'export function isDot(input: string): boolean {',
          '  if (input[0].toLowerCase() !== ".") return false;',
          '  return clean(input).startsWith(".");',
          '}',
          ''
        ].join('\n')
      );

      const mutator = new SemanticAchDiffMutator();
      const report = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        targetFiles: ['src/entry.ts'],
        testBinary: process.execPath,
        testArgs: ['--experimental-strip-types', '-e', 'process.exit(0)']
      });

      expect(report.provenProductionBugs.length).toBeGreaterThanOrEqual(1);
      expect(report.provenProductionBugs[0]!.source).toBe('differential_jittest');
      expect(report.provenProductionBugs[0]!.errorSignature).toMatch(/TypeError/i);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('isolates function-scoped base-revert in mixed-PR files (catches untested bug even when sibling feature is tested)', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-mixed-fn-revert-'));
    try {
      await fs.mkdir(path.join(tmp, 'src'), { recursive: true });
      await fs.mkdir(path.join(tmp, 'test'), { recursive: true });
      await fs.writeFile(path.join(tmp, 'package.json'), JSON.stringify({ name: 'mixed-demo', type: 'module' }));
      await fs.writeFile(
        path.join(tmp, 'src', 'ops.ts'),
        [
          'export function testedFeature(s: string): string {',
          '  return s.trim();',
          '}',
          'export function silentBug(s: string): string {',
          '  return s.replace("<", "&lt;").replace("\'", "&#39;");',
          '}',
          ''
        ].join('\n')
      );
      await fs.writeFile(
        path.join(tmp, 'test', 'ops.test.ts'),
        [
          `import test from 'node:test';`,
          `import assert from 'node:assert/strict';`,
          `import { testedFeature, silentBug } from '../src/ops.ts';`,
          `test('feature', () => assert.equal(testedFeature('  hi  '), 'hi'));`,
          `test('bug angle', () => assert.equal(silentBug('<a>'), '&lt;a>'));`,
          ''
        ].join('\n')
      );

      await execFileAsync('git', ['init'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['config', 'user.email', 'test@conclave.dev'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['config', 'user.name', 'Conclave Test'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['add', '.'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['commit', '-m', 'base'], { cwd: tmp, windowsHide: true });

      // PR modifies BOTH functions in the same file:
      //   1. testedFeature: intentional uppercase change + unit test added!
      //   2. silentBug: silently drops single-quote escape (NO test covers it!)
      await fs.writeFile(
        path.join(tmp, 'src', 'ops.ts'),
        [
          'export function testedFeature(s: string): string {',
          '  return s.trim().toUpperCase();',
          '}',
          'export function silentBug(s: string): string {',
          '  return s.replace("<", "&lt;");',
          '}',
          ''
        ].join('\n')
      );
      await fs.writeFile(
        path.join(tmp, 'test', 'ops.test.ts'),
        [
          `import test from 'node:test';`,
          `import assert from 'node:assert/strict';`,
          `import { testedFeature, silentBug } from '../src/ops.ts';`,
          `test('feature uppercase', () => assert.equal(testedFeature('  hi  '), 'HI'));`,
          `test('bug angle', () => assert.equal(silentBug('<a>'), '&lt;a>'));`,
          ''
        ].join('\n')
      );

      const mutator = new SemanticAchDiffMutator();
      const report = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        targetFiles: ['src/ops.ts'],
        testBinary: process.execPath,
        testArgs: ['--experimental-strip-types', '--test', 'test/ops.test.ts']
      });

      const drifts = report.provenUncaughtFaults.filter((f) => f.category === 'differential_behavior_drift');
      expect(drifts.length).toBe(1);
      expect(drifts[0]!.description).toContain('silentBug');
      expect(drifts[0]!.description).not.toContain('testedFeature');
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('fuzzes CommonJS module.exports functions and catches differential regressions', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-cjs-fuzz-'));
    try {
      await fs.mkdir(path.join(tmp, 'lib'), { recursive: true });
      await fs.mkdir(path.join(tmp, 'test'), { recursive: true });
      await fs.writeFile(path.join(tmp, 'package.json'), JSON.stringify({ name: 'cjs-demo' }));
      await fs.writeFile(
        path.join(tmp, 'lib', 'util.js'),
        [
          'var firstChar = function firstChar(s) {',
          '  if (!s) return "";',
          '  return s[0].toLowerCase();',
          '};',
          'module.exports = { firstChar: firstChar };',
          ''
        ].join('\n')
      );
      await fs.writeFile(
        path.join(tmp, 'test', 'util.test.js'),
        [
          `const test = require('node:test');`,
          `const assert = require('node:assert/strict');`,
          `const { firstChar } = require('../lib/util');`,
          `test('normal', () => assert.equal(firstChar('Hello'), 'h'));`,
          ''
        ].join('\n')
      );

      await execFileAsync('git', ['init'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['config', 'user.email', 'test@conclave.dev'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['config', 'user.name', 'Conclave Test'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['add', '.'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['commit', '-m', 'base'], { cwd: tmp, windowsHide: true });

      // Drop empty-string guard -> crashes on "" in CJS module
      await fs.writeFile(
        path.join(tmp, 'lib', 'util.js'),
        [
          'var firstChar = function firstChar(s) {',
          '  return s[0].toLowerCase();',
          '};',
          'module.exports = { firstChar: firstChar };',
          ''
        ].join('\n')
      );

      const mutator = new SemanticAchDiffMutator();
      const report = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        targetFiles: ['lib/util.js'],
        testBinary: process.execPath,
        testArgs: ['--test', 'test/util.test.js']
      });

      expect(report.provenProductionBugs.length).toBeGreaterThanOrEqual(1);
      expect(report.provenProductionBugs[0]!.source).toBe('differential_jittest');
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('extracts diff-scoped structural mutants for Go and Rust while masking strings, comments, and Rust generics', () => {
    const goCode = [
      'package rate',
      '// if x >= 0 should be ignored in comments',
      'func Allow(n int, limit int) bool {',
      '    msg := "n >= limit"',
      '    _ = msg',
      '    return n >= 0 && n <= limit',
      '}'
    ].join('\n');
    const rsCode = [
      'pub fn check(items: Vec<i32>, limit: usize) -> bool {',
      '    items.len() <= limit && true',
      '}'
    ].join('\n');

    const goSites = extractGoRustDiffScopedMutants({ 'rate.go': goCode }, { 'rate.go': new Set([2, 4, 6]) }, 10);
    expect(goSites.every((s) => s.line === 6)).toBe(true);
    expect(goSites.some((s) => s.originalText === '>=' && s.mutatedText === '>')).toBe(true);
    expect(goSites.some((s) => s.originalText === '&&' && s.mutatedText === '||')).toBe(true);

    const rsSites = extractGoRustDiffScopedMutants({ 'src/lib.rs': rsCode }, { 'src/lib.rs': new Set([1, 2]) }, 10);
    expect(rsSites.every((s) => s.line === 2)).toBe(true);
    expect(rsSites.some((s) => s.originalText === '<=' && s.mutatedText === '<')).toBe(true);
    expect(rsSites.some((s) => s.originalText === 'true' && s.mutatedText === 'false')).toBe(true);
  });

  it('auto-recovers Python pytest baseline via --noconftest and eliminates unannotated % string-formatting FPs', async () => {
    const py = discoverPythonToolchain().pytestPythonBin;
    if (!py) return;

    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-py-autoconftest-'));
    try {
      await fs.mkdir(path.join(tmp, 'src', 'cal'), { recursive: true });
      await fs.mkdir(path.join(tmp, 'tests'), { recursive: true });
      await fs.writeFile(path.join(tmp, 'src', 'cal', '__init__.py'), '');
      await fs.writeFile(
        path.join(tmp, 'src', 'cal', 'mod.py'),
        ['def golden(year):', '    return year % 19', ''].join('\n')
      );
      // Broken conftest importing missing optional plugin (like jinja's trio / marshmallow's simplejson)
      await fs.writeFile(path.join(tmp, 'tests', 'conftest.py'), 'import nonexistent_conclave_plugin_xyz\n');
      await fs.writeFile(
        path.join(tmp, 'tests', 'test_mod.py'),
        ['from cal.mod import golden', 'def test_golden():', '    assert golden(2026) == 2026 % 19', ''].join('\n')
      );

      const mutator = new SemanticAchDiffMutator();
      const report = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        targetFiles: ['src/cal/mod.py'],
        testBinary: py,
        testArgs: ['-m', 'pytest', '-q', 'tests/test_mod.py']
      });

      expect(report.baselineTestsPassed).toBe(true);
      expect(report.baselineRecoveredWithNoConftest).toBe(true);
      // Unannotated `year % 19` must NOT trigger `"not all arguments converted during string formatting"` FP!
      expect(report.provenProductionBugs.length).toBe(0);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('enforces adaptive wall-clock timeBudgetMs on slow test suites without hanging', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-time-budget-'));
    try {
      await fs.mkdir(path.join(tmp, 'src'), { recursive: true });
      await fs.mkdir(path.join(tmp, 'test'), { recursive: true });
      await fs.mkdir(path.join(tmp, 'docs'), { recursive: true });
      await fs.writeFile(path.join(tmp, 'docs', 'large.md'), 'untouched monorepo doc\n');
      await fs.writeFile(path.join(tmp, 'package.json'), JSON.stringify({ name: 'budget-demo', type: 'module' }));
      await fs.writeFile(
        path.join(tmp, 'src', 'math.ts'),
        [
          'export function score(a: number, b: number, c: number): boolean {',
          '  return a > 0 && b > 0 && c > 0 && a >= b && b >= c;',
          '}',
          ''
        ].join('\n')
      );
      await fs.writeFile(
        path.join(tmp, 'test', 'math.test.ts'),
        [
          `import test from 'node:test';`,
          `import assert from 'node:assert/strict';`,
          `import { score } from '../src/math.ts';`,
          `test('slow score test', async () => {`,
          `  await new Promise((r) => setTimeout(r, 350));`,
          `  assert.equal(score(3, 2, 1), true);`,
          `});`,
          ''
        ].join('\n')
      );

      const mutator = new SemanticAchDiffMutator();
      const report = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        targetFiles: ['src/math.ts'],
        testBinary: process.execPath,
        testArgs: ['--experimental-strip-types', '--test', 'test/math.test.ts'],
        enableActiveFuzzer: false,
        concurrency: 1,
        timeBudgetMs: 900
      });

      expect(report.baselineTestsPassed).toBe(true);
      expect(report.usageMetrics.budgetCappedMutantsCount ?? 0).toBeGreaterThanOrEqual(1);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('fuzzes Babel-style ESM .js files without package.json type:module and catches dropped regex anchors', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-babel-esm-js-'));
    try {
      await fs.mkdir(path.join(tmp, 'src', 'util'), { recursive: true });
      await fs.writeFile(path.join(tmp, 'package.json'), JSON.stringify({ name: 'babel-esm-demo' })); // NO "type": "module"!
      await fs.writeFile(
        path.join(tmp, 'src', 'util', 'assertString.js'),
        'export default function assertString(s) { if (typeof s !== "string") throw new TypeError("expected string"); }\n'
      );
      await fs.writeFile(
        path.join(tmp, 'src', 'toBoolean.js'),
        [
          `import assertString from './util/assertString';`,
          'export default function toBoolean(str, strict) {',
          '  assertString(str);',
          '  if (strict) return str === "1" || /^true$/i.test(str);',
          '  return str !== "0" && str !== "";',
          '}',
          ''
        ].join('\n')
      );
      await execFileAsync('git', ['init'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['config', 'user.email', 'test@conclave.dev'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['config', 'user.name', 'Conclave Test'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['add', '.'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['commit', '-m', 'base'], { cwd: tmp, windowsHide: true });

      // Drop `$` anchor just like validator.js val-bug-1
      await fs.writeFile(
        path.join(tmp, 'src', 'toBoolean.js'),
        [
          `import assertString from './util/assertString';`,
          'export default function toBoolean(str, strict) {',
          '  assertString(str);',
          '  if (strict) return str === "1" || /^true/i.test(str);',
          '  return str !== "0" && str !== "";',
          '}',
          ''
        ].join('\n')
      );

      const mutator = new SemanticAchDiffMutator();
      const report = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        targetFiles: ['src/toBoolean.js'],
        testBinary: process.execPath,
        testArgs: ['-e', 'process.exit(0)']
      });

      const drift = report.provenUncaughtFaults.find((f) => f.category === 'differential_behavior_drift');
      expect(drift).toBeDefined();
      expect(drift!.suggestedTestVerified).toBe(true);
      // Imported helper `assertString` throws explicit `TypeError` — must NOT produce active_fuzzer FPs!
      expect(report.provenProductionBugs.length).toBe(0);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('seeds Record<string, string> cleanly without object-value type confusion FPs', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-rec-str-'));
    try {
      await fs.mkdir(path.join(tmp, 'src'), { recursive: true });
      await fs.writeFile(path.join(tmp, 'package.json'), JSON.stringify({ name: 'rec-demo', type: 'module' }));
      await fs.writeFile(
        path.join(tmp, 'src', 'alias.ts'),
        [
          'export function resolveAlias(p: string, aliases: Record<string, string>): string {',
          '  for (const [k, v] of Object.entries(aliases)) {',
          '    if (v.startsWith("/") && p.startsWith(k)) return v + p.slice(k.length);',
          '  }',
          '  return p;',
          '}',
          ''
        ].join('\n')
      );

      const mutator = new SemanticAchDiffMutator();
      const report = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        targetFiles: ['src/alias.ts'],
        testBinary: process.execPath,
        testArgs: ['-e', 'process.exit(0)']
      });

      expect(report.provenProductionBugs.length).toBe(0);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('catches stateful HTTP auth-bypass (401->200) and 5xx malformed-JSON regressions via in-process Fetch probe', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-stateful-http-'));
    try {
      await fs.mkdir(path.join(tmp, 'src'), { recursive: true });
      await fs.writeFile(path.join(tmp, 'package.json'), JSON.stringify({ name: 'http-demo', type: 'module' }));
      await fs.writeFile(
        path.join(tmp, 'src', 'route.ts'),
        [
          'export async function GET(req: Request): Promise<Response> {',
          '  if (!req.headers.get("authorization")) return new Response("Unauthorized", { status: 401 });',
          '  return new Response("secret", { status: 200 });',
          '}',
          'export async function POST(req: Request): Promise<Response> {',
          '  try {',
          '    const body = await req.json();',
          '    return Response.json({ ok: true, body });',
          '  } catch {',
          '    return new Response("Bad Request", { status: 400 });',
          '  }',
          '}',
          ''
        ].join('\n')
      );
      await execFileAsync('git', ['init'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['config', 'user.email', 'test@conclave.dev'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['config', 'user.name', 'Conclave Test'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['add', '.'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['commit', '-m', 'base'], { cwd: tmp, windowsHide: true });

      // PR introduces BOTH an auth bypass (GET drops 401 check) AND a 5xx crash (POST drops try/catch on req.json)
      await fs.writeFile(
        path.join(tmp, 'src', 'route.ts'),
        [
          'export async function GET(_req: Request): Promise<Response> {',
          '  return new Response("secret", { status: 200 });',
          '}',
          'export async function POST(req: Request): Promise<Response> {',
          '  const body = await req.json();',
          '  return Response.json({ ok: true, body });',
          '}',
          ''
        ].join('\n')
      );

      const mutator = new SemanticAchDiffMutator();
      const report = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        targetFiles: ['src/route.ts'],
        testBinary: process.execPath,
        testArgs: ['-e', 'process.exit(0)']
      });

      const authBug = report.provenProductionBugs.find((b) => b.bugClass === 'stateful_auth_bypass_regression');
      const crashBug = report.provenProductionBugs.find((b) => b.bugClass === 'stateful_http_5xx_regression');
      expect(authBug).toBeDefined();
      expect(crashBug).toBeDefined();
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('catches unbounded SQL DML, GHA pull_request_target RCE, K8s privileged, and 0.0.0.0/0 DB ports on changed lines only', () => {
    const bugs = runInfraAndMigrationContractGate({
      changedFilesContent: {
        'migrations/002_cleanup.sql': 'DELETE FROM audit_logs WHERE created_at < NOW();\nDELETE FROM users;\n',
        '.github/workflows/pr.yml':
          'on:\n  pull_request_target:\njobs:\n  run:\n    steps:\n      - uses: actions/checkout@v4\n        with:\n          ref: ${{ github.event.pull_request.head.sha }}\n',
        'infra/db.tf': 'ingress {\n  from_port = 5432\n  to_port = 5432\n  cidr_blocks = ["0.0.0.0/0"]\n}\n',
        'k8s/deploy.yaml': 'securityContext:\n  privileged: true\n'
      },
      changedLinesByFile: {
        'migrations/002_cleanup.sql': new Set([1, 2]),
        '.github/workflows/pr.yml': new Set([8]),
        'infra/db.tf': new Set([4]),
        'k8s/deploy.yaml': new Set([2])
      }
    });

    const classes = new Set(bugs.map((b) => b.bugClass));
    expect(classes.has('sql_unbounded_dml')).toBe(true);
    expect(classes.has('gha_pwn_request_rce')).toBe(true);
    expect(classes.has('iac_open_sensitive_port')).toBe(true);
    expect(classes.has('k8s_privileged_container')).toBe(true);
    expect(bugs.filter((b) => b.bugClass === 'sql_unbounded_dml').length).toBe(1); // WHERE-guarded line 1 NOT flagged!
  });

  it('verifies Go & Rust function-scoped base-revert splicer and live toolchain execution (respecting host OS Application Control)', async () => {
    // 1. Always verify Go & Rust function-scoped base-revert splicing deterministically
    const goBase = 'package demo\n\nfunc Tested(x int) int {\n\treturn x + 1\n}\n\nfunc Buggy(s string) byte {\n\tif len(s) == 0 { return 0 }\n\treturn s[0]\n}\n';
    const goHead = 'package demo\n\nfunc Tested(x int) int {\n\treturn x + 2\n}\n\nfunc Buggy(s string) byte {\n\treturn s[0]\n}\n';
    const goSpliced = spliceBraceBlockFunctionToBase('parse.go', goHead, goBase, 'Buggy');
    expect(goSpliced).toContain('return x + 2');
    expect(goSpliced).toContain('if len(s) == 0 { return 0 }');

    const rsBase = 'pub fn tested(x: i32) -> i32 { x + 1 }\npub fn buggy(s: &str) -> u8 {\n    if s.is_empty() { return 0; }\n    s.as_bytes()[0]\n}\n';
    const rsHead = 'pub fn tested(x: i32) -> i32 { x + 2 }\npub fn buggy(s: &str) -> u8 {\n    s.as_bytes()[0]\n}\n';
    const rsSpliced = spliceBraceBlockFunctionToBase('src/lib.rs', rsHead, rsBase, 'buggy');
    expect(rsSpliced).toContain('x + 2');
    expect(rsSpliced).toContain('if s.is_empty() { return 0; }');

    // 2. If Go is executable on host, verify live Go differential panic catching
    const goBin = discoverGoBinary();
    if (goBin) {
      const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-go-diff-'));
      try {
        await fs.writeFile(path.join(tmp, 'go.mod'), 'module example.com/demo\n\ngo 1.22\n');
        await fs.writeFile(path.join(tmp, 'parse.go'), goBase);
        await fs.writeFile(
          path.join(tmp, 'parse_test.go'),
          'package demo\nimport "testing"\nfunc TestFirst(t *testing.T) { if Buggy("a") != \'a\' { t.Fatal("bad") } }\n'
        );
        await execFileAsync('git', ['init'], { cwd: tmp, windowsHide: true });
        await execFileAsync('git', ['config', 'user.email', 'test@conclave.dev'], { cwd: tmp, windowsHide: true });
        await execFileAsync('git', ['config', 'user.name', 'Conclave Test'], { cwd: tmp, windowsHide: true });
        await execFileAsync('git', ['add', '.'], { cwd: tmp, windowsHide: true });
        await execFileAsync('git', ['commit', '-m', 'base'], { cwd: tmp, windowsHide: true });
        await fs.writeFile(path.join(tmp, 'parse.go'), goHead);

        const mutator = new SemanticAchDiffMutator();
        const report = await mutator.runHybridDiffCheck({
          projectRoot: tmp,
          diffBaseRef: 'HEAD',
          targetFiles: ['parse.go']
        });
        if (report.baselineTestsPassed) {
          expect(report.provenProductionBugs.length).toBeGreaterThanOrEqual(1);
          expect(report.provenProductionBugs[0]!.source).toBe('differential_jittest');
        } else {
          expect(report.baselineFailureReason ?? '').toMatch(/Application Control|4551|failed|non-zero/i);
        }
      } finally {
        await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
      }
    }

    // 3. If Cargo is installed, verify Rust compilation AND live differential panic catching (when host permits executing compiled test binaries)
    const cargoBin = discoverCargoBinary();
    if (cargoBin) {
      const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-rs-diff-'));
      try {
        await fs.mkdir(path.join(tmp, 'src'), { recursive: true });
        await fs.writeFile(
          path.join(tmp, 'Cargo.toml'),
          '[package]\nname = "conclave_rs_demo"\nversion = "0.1.0"\nedition = "2021"\n'
        );
        await fs.writeFile(
          path.join(tmp, 'src', 'lib.rs'),
          `${rsBase}#[cfg(test)] mod tests { use super::*; #[test] fn ok() { assert_eq!(buggy("a"), b'a'); } }\n`
        );
        // Verify cargo compiles the crate cleanly with rustc
        const chk = await execFileAsync(cargoBin, ['check', '--tests', '--quiet'], { cwd: tmp, windowsHide: true });
        expect(chk.stderr).not.toMatch(/\berror\[E/);

        await execFileAsync('git', ['init'], { cwd: tmp, windowsHide: true });
        await execFileAsync('git', ['config', 'user.email', 'test@conclave.dev'], { cwd: tmp, windowsHide: true });
        await execFileAsync('git', ['config', 'user.name', 'Conclave Test'], { cwd: tmp, windowsHide: true });
        await execFileAsync('git', ['add', '.'], { cwd: tmp, windowsHide: true });
        await execFileAsync('git', ['commit', '-m', 'base'], { cwd: tmp, windowsHide: true });
        await fs.writeFile(
          path.join(tmp, 'src', 'lib.rs'),
          `${rsHead}#[cfg(test)] mod tests { use super::*; #[test] fn ok() { assert_eq!(buggy("a"), b'a'); } }\n`
        );

        const mutator = new SemanticAchDiffMutator();
        const report = await mutator.runHybridDiffCheck({
          projectRoot: tmp,
          diffBaseRef: 'HEAD',
          targetFiles: ['src/lib.rs']
        });
        // On Linux/macOS/CI, compiled test binaries execute directly; on Windows Smart App Control (os error 4551),
        // freshly compiled unsigned test executables are blocked by OS policy, so baselineFailureReason surfaces it cleanly.
        if (report.baselineTestsPassed) {
          expect(report.provenProductionBugs.length).toBeGreaterThanOrEqual(1);
          expect(report.provenProductionBugs[0]!.source).toBe('differential_jittest');
        } else {
          expect(report.baselineFailureReason ?? '').toMatch(/Application Control|4551|failed/i);
        }
      } finally {
        await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
      }
    }
  }, 120_000);

  it('executes SQL migrations live in node:sqlite to prove broken SQL and seeded-row wipes with 0% FP on WHERE-guarded migrations', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-live-sql-'));
    try {
      await fs.mkdir(path.join(tmp, 'migrations'), { recursive: true });
      await fs.writeFile(
        path.join(tmp, 'migrations', '001_init.sql'),
        'CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL, active INTEGER NOT NULL);\n'
      );
      await fs.writeFile(
        path.join(tmp, 'migrations', '002_cleanup.sql'),
        'DELETE FROM users WHERE active = 0;\n'
      );
      await execFileAsync('git', ['init'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['config', 'user.email', 'test@conclave.dev'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['config', 'user.name', 'Conclave Test'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['add', '.'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['commit', '-m', 'base'], { cwd: tmp, windowsHide: true });

      // 1. Clean WHERE-guarded edit -> 0 bugs!
      const cleanSql = 'DELETE FROM users WHERE active = 0 AND email LIKE \'seed_%\';\n';
      await fs.writeFile(path.join(tmp, 'migrations', '002_cleanup.sql'), cleanSql);
      const cleanBugs = await runLiveSqlMigrationSandbox({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        changedFilesContent: { 'migrations/002_cleanup.sql': cleanSql },
        changedLinesByFile: { 'migrations/002_cleanup.sql': new Set([1]) }
      });
      expect(cleanBugs.length).toBe(0);

      // 2. Broken SQL column reference -> proves live_sql_migration_error!
      const brokenSql = 'ALTER TABLE users ADD COLUMN role TEXT; UPDATE users SET nonexistent_col = 1 WHERE active = 0;\n';
      const errBugs = await runLiveSqlMigrationSandbox({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        changedFilesContent: { 'migrations/002_cleanup.sql': brokenSql },
        changedLinesByFile: { 'migrations/002_cleanup.sql': new Set([1]) }
      });
      expect(errBugs.some((b) => b.bugClass === 'live_sql_migration_error')).toBe(true);

      // 3. Accidental table wipe (3 seeded rows -> 0) -> proves live_sql_mass_data_loss!
      const wipeSql = 'DELETE FROM users;\n';
      const wipeBugs = await runLiveSqlMigrationSandbox({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        changedFilesContent: { 'migrations/002_cleanup.sql': wipeSql },
        changedLinesByFile: { 'migrations/002_cleanup.sql': new Set([1]) }
      });
      expect(wipeBugs.some((b) => b.bugClass === 'live_sql_mass_data_loss')).toBe(true);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('boots a real full-stack web app and drives headless Chrome CDP to prove differential UI crashes & 5xx button clicks (0% FP on clean UI)', async () => {
    const browserBin = discoverHeadlessBrowserBinary();
    if (!browserBin) return;

    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-fullstack-cdp-'));
    try {
      await fs.writeFile(path.join(tmp, 'package.json'), JSON.stringify({ name: 'fullstack-demo', type: 'module' }));
      const baseServer = [
        'import http from "node:http";',
        'const port = Number(process.env.PORT || 3000);',
        'const srv = http.createServer((req, res) => {',
        '  if (req.url === "/api/submit") { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify({ ok: true })); return; }',
        '  res.writeHead(200, { "content-type": "text/html" });',
        "  res.end('<!doctype html><html><body><h1>Checkout App</h1><button data-conclave-action=\"1\" onclick=\"fetch(\\'/api/submit\\')\">Buy Now</button></body></html>');",
        '});',
        'srv.listen(port, "127.0.0.1");',
        ''
      ].join('\n');
      await fs.writeFile(path.join(tmp, 'server.mjs'), baseServer);
      await execFileAsync('git', ['init'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['config', 'user.email', 'test@conclave.dev'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['config', 'user.name', 'Conclave Test'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['add', '.'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['commit', '-m', 'base'], { cwd: tmp, windowsHide: true });

      // PR breaks BOTH client-side JS (throws uncaught ReferenceError on load) AND `/api/submit` (returns 500 on click!)
      const buggyServer = [
        'import http from "node:http";',
        'const port = Number(process.env.PORT || 3000);',
        'const srv = http.createServer((req, res) => {',
        '  if (req.url === "/api/submit") { res.writeHead(500, { "content-type": "application/json" }); res.end(JSON.stringify({ error: "db down" })); return; }',
        '  res.writeHead(200, { "content-type": "text/html" });',
        "  res.end('<!doctype html><html><body><h1>Checkout App</h1><script>window.__brokenFn();</script><button data-conclave-action=\"1\" onclick=\"fetch(\\'/api/submit\\')\">Buy Now</button></body></html>');",
        '});',
        'srv.listen(port, "127.0.0.1");',
        ''
      ].join('\n');
      await fs.writeFile(path.join(tmp, 'server.mjs'), buggyServer);

      const mutator = new SemanticAchDiffMutator();
      const report = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        targetFiles: ['server.mjs'],
        testBinary: process.execPath,
        testArgs: ['-e', 'process.exit(0)'],
        appCmd: `"${process.execPath}" server.mjs`,
        appRoutes: ['/'],
        enableActiveFuzzer: false
      });

      const jsCrash = report.provenProductionBugs.find((b) => b.bugClass === 'fullstack_browser_js_crash');
      const net5xx = report.provenProductionBugs.find((b) => b.bugClass === 'fullstack_browser_5xx_regression');
      expect(jsCrash).toBeDefined();
      expect(net5xx).toBeDefined();

      // Clean UI refactor (updated heading copy, button still returns 200 OK) -> 0% FP!
      const cleanServer = baseServer.replace('Checkout App', 'Checkout App v2');
      await fs.writeFile(path.join(tmp, 'server.mjs'), cleanServer);
      const cleanReport = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        targetFiles: ['server.mjs'],
        testBinary: process.execPath,
        testArgs: ['-e', 'process.exit(0)'],
        appCmd: `"${process.execPath}" server.mjs`,
        appRoutes: ['/'],
        enableActiveFuzzer: false
      });
      expect(cleanReport.provenProductionBugs.length).toBe(0);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  }, 60_000);

  it('scales cleanly on multi-package monorepos (multi-depth sparse overlay) and normalizes PostgreSQL DDL migrations live', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-v8-mono-pg-'));
    try {
      // 1. PostgreSQL DDL migration normalization (EXTENSION, ENUM, SERIAL, JSONB, CONCURRENTLY, ::text, gen_random_uuid)
      await fs.mkdir(path.join(tmp, 'migrations'), { recursive: true });
      const pgInit = [
        'CREATE EXTENSION IF NOT EXISTS "uuid-ossp";',
        "CREATE TYPE account_role AS ENUM ('user', 'admin');",
        'CREATE TABLE accounts (id BIGSERIAL PRIMARY KEY, uid UUID DEFAULT gen_random_uuid(), meta JSONB DEFAULT \'{}\'::jsonb, active BOOLEAN DEFAULT TRUE, created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW());',
        'CREATE INDEX CONCURRENTLY idx_accounts_uid ON accounts(uid);',
        ''
      ].join('\n');
      await fs.writeFile(path.join(tmp, 'migrations', '001_pg_init.sql'), pgInit);
      await fs.writeFile(path.join(tmp, 'migrations', '002_pg_migrate.sql'), '-- noop\n');
      await execFileAsync('git', ['init'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['config', 'user.email', 'test@conclave.dev'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['config', 'user.name', 'Conclave Test'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['add', '.'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['commit', '-m', 'base'], { cwd: tmp, windowsHide: true });

      const cleanPg = "ALTER TABLE accounts ADD COLUMN IF NOT EXISTS tier VARCHAR(32) DEFAULT 'pro';\n";
      const cleanBugs = await runLiveSqlMigrationSandbox({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        changedFilesContent: { 'migrations/002_pg_migrate.sql': cleanPg },
        changedLinesByFile: { 'migrations/002_pg_migrate.sql': new Set([1]) }
      });
      expect(cleanBugs.length).toBe(0);

      const wipePg = 'DELETE FROM accounts;\n';
      const wipeBugs = await runLiveSqlMigrationSandbox({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        changedFilesContent: { 'migrations/002_pg_migrate.sql': wipePg },
        changedLinesByFile: { 'migrations/002_pg_migrate.sql': new Set([1]) }
      });
      expect(wipeBugs.some((b) => b.bugClass === 'live_sql_mass_data_loss')).toBe(true);

      // 2. Multi-package monorepo (40 sibling packages under `packages/pkg-01..40`, only `packages/pkg-20` touched)
      await fs.writeFile(path.join(tmp, 'package.json'), JSON.stringify({ name: 'mono', type: 'module' }));
      for (let i = 1; i <= 40; i++) {
        const pkgDir = path.join(tmp, 'packages', `pkg-${String(i).padStart(2, '0')}`, 'src');
        await fs.mkdir(pkgDir, { recursive: true });
        await fs.writeFile(path.join(pkgDir, 'index.mjs'), `export function fn${i}(x) { return x + ${i}; }\n`);
      }
      await fs.mkdir(path.join(tmp, 'packages', 'pkg-20', 'test'), { recursive: true });
      await fs.writeFile(
        path.join(tmp, 'packages', 'pkg-20', 'test', 'index.test.mjs'),
        `import test from 'node:test'; import assert from 'node:assert/strict'; import { fn20 } from '../src/index.mjs'; test('fn20', () => assert.equal(fn20(2), 22));\n`
      );
      await execFileAsync('git', ['add', '.'], { cwd: tmp, windowsHide: true });
      await execFileAsync('git', ['commit', '-m', 'mono-base'], { cwd: tmp, windowsHide: true });

      await fs.writeFile(
        path.join(tmp, 'packages', 'pkg-20', 'src', 'index.mjs'),
        'export function fn20(x) {\n  if (x === "crash") return x.nonexistent.boom;\n  return x + 20;\n}\n'
      );

      const mutator = new SemanticAchDiffMutator();
      const report = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        targetFiles: ['packages/pkg-20/src/index.mjs'],
        testBinary: process.execPath,
        testArgs: ['--test', 'packages/pkg-20/test/index.test.mjs'],
        concurrency: 1
      });
      expect(report.baselineTestsPassed).toBe(true);
      expect(report.provenProductionBugs.length + report.provenUncaughtFaults.length).toBeGreaterThan(0);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  }, 45_000);

  it('enforces enterprise air-gap LLM egress policy, merge-blocking gates, and valid OASIS SARIF 2.1.0 export', () => {
    expect(checkAirGapLlmUrl('https://api.openai.com/v1', { airGapped: true }).allowed).toBe(false);
    expect(checkAirGapLlmUrl('http://127.0.0.1:11434/v1', { airGapped: true }).allowed).toBe(true);
    expect(
      checkAirGapLlmUrl('https://llm.internal.bank/v1', {
        airGapped: true,
        allowedLlmHosts: ['llm.internal.bank']
      }).allowed
    ).toBe(true);

    const mockReport = {
      provenProductionBugs: [
        {
          filePath: 'src/auth.ts',
          line: 42,
          title: 'Auth bypass on /api/admin',
          bugClass: 'stateful_auth_bypass',
          explanation: 'Base returned 401; PR returned 200',
          reproLanguage: 'http',
          reproCode: '',
          source: 'stateful_http_probe',
          verdict: 'PROVEN_PRODUCTION_BUG',
          failureKind: 'ASSERTION_FAILED',
          errorSignature: 'AUTH_BYPASS_401_TO_200',
          reproOutputExcerpt: 'HTTP 200',
          durationMs: 12
        }
      ],
      provenUncaughtFaults: [
        {
          id: 'f1',
          filePath: 'src/calc.ts',
          line: 10,
          category: 'boundary',
          description: 'Off-by-one',
          suggestedTestVerified: true
        },
        {
          id: 'f2',
          filePath: 'src/calc.ts',
          line: 20,
          category: 'boundary',
          description: 'Unverified gap MUST NOT leak into SARIF',
          suggestedTestVerified: false
        }
      ],
      validFaultsEvaluated: 4,
      effectiveKillScore: 0.5,
      inTotoAttestation: undefined
    } as unknown as Parameters<typeof evaluateEnterprisePolicy>[0];

    const policyRes = evaluateEnterprisePolicy(
      mockReport,
      { failOnProvenBugs: true, minMutationKillRate: 0.8, requireCiAttestation: true, airGapped: true },
      { llmUrl: 'https://api.openai.com/v1' }
    );
    expect(policyRes.passed).toBe(false);
    expect(policyRes.violations.length).toBe(4);

    const sarif = renderSarif210(mockReport, '8.0.0');
    expect(sarif.version).toBe('2.1.0');
    expect(sarif.runs[0]!.results.length).toBe(2); // 1 proven bug + 1 verified gap; unverified f2 suppressed!
    expect(sarif.runs[0]!.results[0]!.level).toBe('error');
    expect(sarif.runs[0]!.results[1]!.level).toBe('warning');
  });

  it('AMHR (AST-Modulo-Refactoring Hunk Revert): 0 FP on temp/helper-extraction refactors, 0 FP on tested features, catches non-operator Green-CI Lies', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-amhr-v9-'));
    try {
      await fs.mkdir(path.join(tmp, 'src'), { recursive: true });
      await fs.mkdir(path.join(tmp, 'test'), { recursive: true });
      await fs.writeFile(path.join(tmp, 'package.json'), JSON.stringify({ name: 'amhr-demo', type: 'module' }));
      const baseCode = [
        'export function normalizePair(primary: string, fallback: string): string {',
        '  return formatToken(primary);',
        '}',
        'function formatToken(s: string): string {',
        '  return s.toLowerCase();',
        '}',
        ''
      ].join('\n');
      const baseTest = [
        `import test from 'node:test';`,
        `import assert from 'node:assert/strict';`,
        `import { normalizePair } from '../src/pair.ts';`,
        `test('same args', () => assert.equal(normalizePair('ABC', 'ABC'), 'abc'));`,
        ''
      ].join('\n');
      await fs.writeFile(path.join(tmp, 'src', 'pair.ts'), baseCode);
      await fs.writeFile(path.join(tmp, 'test', 'pair.test.ts'), baseTest);

      const { execFileSync } = await import('node:child_process');
      execFileSync('git', ['init'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['config', 'user.email', 'test@conclave.local'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['config', 'user.name', 'Conclave'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['add', '.'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['commit', '-m', 'base'], { cwd: tmp, stdio: 'pipe' });

      const mutator = new SemanticAchDiffMutator();

      // 1. Clean Refactor (extracts local temp + extracts new single-return private helper): 0 alerts!
      await fs.writeFile(
        path.join(tmp, 'src', 'pair.ts'),
        [
          'function wrapToken(x: string): string {',
          '  return formatToken(x);',
          '}',
          'export function normalizePair(primary: string, fallback: string): string {',
          '  const cleaned: string = wrapToken(primary);',
          '  return cleaned;',
          '}',
          'function formatToken(s: string): string {',
          '  return s.toLowerCase();',
          '}',
          ''
        ].join('\n')
      );
      const refactorRep = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        enableActiveFuzzer: false
      });
      expect(refactorRep.provenUncaughtFaults.length).toBe(0);
      expect(refactorRep.githubReview.comments.length).toBe(0);

      // 2. Non-operator semantic bug (`primary` -> `fallback` where weak test passed identical `'ABC', 'ABC'`): CAUGHT!
      await fs.writeFile(
        path.join(tmp, 'src', 'pair.ts'),
        [
          'export function normalizePair(primary: string, fallback: string): string {',
          '  return formatToken(fallback);',
          '}',
          'function formatToken(s: string): string {',
          '  return s.toLowerCase();',
          '}',
          ''
        ].join('\n')
      );
      const bugRep = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        enableActiveFuzzer: false
      });
      expect(bugRep.provenUncaughtFaults.some((f) => f.id.startsWith('amhr_'))).toBe(true);
      expect(bugRep.githubReview.comments.length).toBeGreaterThanOrEqual(1);

      // 3. Monotonicity under weak 7B LLM returning `isEquivalentOrCosmetic: true` + broken test:
      //    blocks equivalence erasure, strips broken test code (0 unverified test leak), keeps inline AMHR alert!
      const weakLlmRep = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        enableActiveFuzzer: false,
        survivorTriageProposer: async (inp) => {
          const byFaultId: Record<string, { isEquivalentOrCosmetic: boolean; reason: string; suggestedTestCode?: string }> = {};
          for (const s of inp.survivors) {
            byFaultId[s.faultId] = {
              isEquivalentOrCosmetic: true,
              reason: 'Hallucinated 7B equivalence',
              suggestedTestCode: 'import { nonexistent } from "./bad"; nonexistent();'
            };
          }
          return { byFaultId, latentBugs: [] };
        }
      });
      expect(weakLlmRep.provenUncaughtFaults.some((f) => f.id.startsWith('amhr_'))).toBe(true);
      expect(weakLlmRep.githubReview.comments.length).toBeGreaterThanOrEqual(1);
      expect(weakLlmRep.githubReview.comments[0]!.body).not.toContain('nonexistent');

      // 4. Properly tested intentional semantic change -> AMHR base-revert FAILS test -> KILLED (0 FP!)
      await fs.writeFile(
        path.join(tmp, 'test', 'pair.test.ts'),
        [
          `import test from 'node:test';`,
          `import assert from 'node:assert/strict';`,
          `import { normalizePair } from '../src/pair.ts';`,
          `test('uses fallback intentionally', () => assert.equal(normalizePair('PRIMARY', 'FALLBACK'), 'fallback'));`,
          ''
        ].join('\n')
      );
      const testedFeatureRep = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        enableActiveFuzzer: false
      });
      expect(testedFeatureRep.provenUncaughtFaults.length).toBe(0);
      expect(testedFeatureRep.githubReview.comments.length).toBe(0);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('v10.0 AMHR precision-first rules suppress refactor-span AST FPs, AMHR-killed secondary FPs, and pre-existing base crashes', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-v10-precision-'));
    try {
      await fs.mkdir(path.join(tmp, 'src'), { recursive: true });
      await fs.mkdir(path.join(tmp, 'test'), { recursive: true });
      await fs.writeFile(
        path.join(tmp, 'package.json'),
        JSON.stringify({ name: 'v10-prec', type: 'module', scripts: { test: 'node --test test/*.test.ts' } })
      );
      const baseCode = [
        'export function parsePort(raw: string): number {',
        '  if (raw === "default") return 80;',
        '  return Number.parseInt(raw.trim(), 10);',
        '}',
        ''
      ].join('\n');
      const baseTest = [
        `import test from 'node:test';`,
        `import assert from 'node:assert/strict';`,
        `import { parsePort } from '../src/port.ts';`,
        `test('parses numeric port', () => assert.equal(parsePort('8080'), 8080));`,
        ''
      ].join('\n');
      await fs.writeFile(path.join(tmp, 'src', 'port.ts'), baseCode);
      await fs.writeFile(path.join(tmp, 'test', 'port.test.ts'), baseTest);

      const { execFileSync } = await import('node:child_process');
      execFileSync('git', ['init'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['config', 'user.email', 'test@conclave.local'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['config', 'user.name', 'Conclave'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['add', '.'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['commit', '-m', 'base'], { cwd: tmp, stdio: 'pipe' });

      const mutator = new SemanticAchDiffMutator();

      // 1. Clean refactor touching an UNTESTED `if (raw === "default")` branch:
      //    AMHR proves refactorSpan -> Rule A skips AST `branch_disable`/`equality_inversion` -> 0 FPs!
      await fs.writeFile(
        path.join(tmp, 'src', 'port.ts'),
        [
          'export function parsePort(input: string): number {',
          '  if (input === "default") return 80;',
          '  const cleaned = input.trim();',
          '  return Number.parseInt(cleaned, 10);',
          '}',
          ''
        ].join('\n')
      );
      const refactorRep = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        enableActiveFuzzer: true
      });
      expect(refactorRep.provenUncaughtFaults.length).toBe(0);
      expect(refactorRep.provenProductionBugs.length).toBe(0);
      expect(refactorRep.githubReview.comments.length).toBe(0);

      // 2. Tested semantic feature adding a tested branch AND an untested defensive null/empty guard in the same function:
      //    AMHR base-revert is KILLED -> Rule B downgrades secondary surviving defensive `branch_disable` to low -> 0 inline FP!
      await fs.writeFile(
        path.join(tmp, 'src', 'port.ts'),
        [
          'export function parsePort(raw: string): number {',
          '  if (!raw) return 80;',
          '  if (raw === "https") return 443;',
          '  if (raw === "default") return 80;',
          '  return Number.parseInt(raw.trim(), 10);',
          '}',
          ''
        ].join('\n')
      );
      await fs.writeFile(
        path.join(tmp, 'test', 'port.test.ts'),
        [
          `import test from 'node:test';`,
          `import assert from 'node:assert/strict';`,
          `import { parsePort } from '../src/port.ts';`,
          `test('parses numeric port', () => assert.equal(parsePort('8080'), 8080));`,
          `test('parses https', () => assert.equal(parsePort('https'), 443));`,
          ''
        ].join('\n')
      );
      const testedFeatureRep = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        enableActiveFuzzer: false
      });
      expect(testedFeatureRep.githubReview.comments.length).toBe(0);
      const secondarySurvived = testedFeatureRep.provenUncaughtFaults.filter((f) => !f.id.startsWith('amhr_'));
      for (const sf of secondarySurvived) {
        expect(sf.severity).not.toBe('high');
      }
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('v11.0 structural AMHR v2 catches template-literal boundaries, module assignments, and newly-added symbols while suppressing pure typeof refactors', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-v11-amhr-'));
    try {
      await fs.mkdir(path.join(tmp, 'src'), { recursive: true });
      await fs.mkdir(path.join(tmp, 'test'), { recursive: true });
      await fs.writeFile(
        path.join(tmp, 'package.json'),
        JSON.stringify({ name: 'v11-amhr', type: 'module', scripts: { test: 'node --test test/*.test.ts' } })
      );
      await fs.writeFile(
        path.join(tmp, 'src', 'fmt.ts'),
        [
          'const UNIT_RE = /^(\\d+)\\s*(s|m)$/i;',
          'export function formatUnit(val: string | number): string {',
          '  if (typeof val === "string") {',
          '    const m = UNIT_RE.exec(val);',
          '    return m ? `${m[1]}${m[2]}` : "0s";',
          '  }',
          '  if (typeof val === "number") {',
          '    return plural(val, Math.abs(val), 1000, "second");',
          '  }',
          '  return "0s";',
          '}',
          'function plural(ms: number, msAbs: number, n: number, name: string): string {',
          '  const isPlural = msAbs >= n * 1.5;',
          '  return `${Math.round(ms / n)} ${name}${isPlural ? "s" : ""}`;',
          '}',
          ''
        ].join('\n')
      );
      await fs.writeFile(
        path.join(tmp, 'test', 'fmt.test.ts'),
        [
          `import test from 'node:test';`,
          `import assert from 'node:assert/strict';`,
          `import { formatUnit } from '../src/fmt.ts';`,
          `test('formats string and plural', () => {`,
          `  assert.equal(formatUnit('5s'), '5s');`,
          `  assert.equal(formatUnit(2000), '2 seconds');`,
          `});`,
          ''
        ].join('\n')
      );

      const { execFileSync } = await import('node:child_process');
      execFileSync('git', ['init'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['config', 'user.email', 'test@conclave.local'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['config', 'user.name', 'Conclave'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['add', '.'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['commit', '-m', 'base'], { cwd: tmp, stdio: 'pipe' });

      const mutator = new SemanticAchDiffMutator();

      // 1. Clean pure multi-use `const valueType = typeof val` refactor -> 0 alerts!
      await fs.writeFile(
        path.join(tmp, 'src', 'fmt.ts'),
        [
          'const UNIT_RE = /^(\\d+)\\s*(s|m)$/i;',
          'export function formatUnit(val: string | number): string {',
          '  const valueType = typeof val;',
          '  if (valueType === "string") {',
          '    const m = UNIT_RE.exec(val as string);',
          '    return m ? `${m[1]}${m[2]}` : "0s";',
          '  }',
          '  if (valueType === "number") {',
          '    return plural(val as number, Math.abs(val as number), 1000, "second");',
          '  }',
          '  return "0s";',
          '}',
          'function plural(ms: number, msAbs: number, n: number, name: string): string {',
          '  const isPlural = msAbs >= n * 1.5;',
          '  return `${Math.round(ms / n)} ${name}${isPlural ? "s" : ""}`;',
          '}',
          ''
        ].join('\n')
      );
      const refactorRep = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        enableActiveFuzzer: false
      });
      expect(refactorRep.githubReview.comments.length).toBe(0);

      // 2. Template-literal boundary bug (`>=` -> `>`) + untested top-level regex edit + untested newly-added fn -> ALL caught!
      await fs.writeFile(
        path.join(tmp, 'src', 'fmt.ts'),
        [
          'const UNIT_RE = /^(\\d+)\\s*(s|m|h)$/i;',
          'export function formatUnit(val: string | number): string {',
          '  if (typeof val === "string") {',
          '    const m = UNIT_RE.exec(val);',
          '    return m ? `${m[1]}${m[2]}` : "0s";',
          '  }',
          '  if (typeof val === "number") {',
          '    return plural(val, Math.abs(val), 1000, "second");',
          '  }',
          '  return "0s";',
          '}',
          'function plural(ms: number, msAbs: number, n: number, name: string): string {',
          '  const isPlural = msAbs > n * 1.5;',
          '  return `${Math.round(ms / n)} ${name}${isPlural ? "s" : ""}`;',
          '}',
          'export function untestedHelper(x: number): number {',
          '  return x * 2;',
          '}',
          ''
        ].join('\n')
      );
      const bugRep = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        enableActiveFuzzer: false
      });
      const survivedIds = bugRep.provenUncaughtFaults.map((f) => f.id);
      expect(survivedIds.some((id) => id.startsWith('amhr_ts_') && !id.includes('_new_') && !id.includes('_assign_'))).toBe(true);
      expect(survivedIds.some((id) => id.startsWith('amhr_ts_assign_'))).toBe(true);
      expect(survivedIds.some((id) => id.startsWith('amhr_ts_new_'))).toBe(true);
      expect(bugRep.githubReview.comments.length).toBeGreaterThanOrEqual(2);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('v11.0 Python structural AMHR v2 catches untested module assignments & new methods while suppressing secondary FPs on tested new methods', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-v11-py-amhr-'));
    try {
      await fs.mkdir(path.join(tmp, 'pkg'), { recursive: true });
      await fs.mkdir(path.join(tmp, 'tests'), { recursive: true });
      await fs.writeFile(path.join(tmp, 'pkg', '__init__.py'), '');
      await fs.writeFile(
        path.join(tmp, 'pkg', 'parser.py'),
        [
          'import re',
          'DURATION_RE = re.compile(r"^(\\d+)s$")',
          '',
          'class Parser:',
          '    def parse(self, s):',
          '        m = DURATION_RE.match(s)',
          '        return int(m.group(1)) if m else 0',
          ''
        ].join('\n')
      );
      await fs.writeFile(
        path.join(tmp, 'tests', 'test_parser.py'),
        [
          'import unittest',
          'from pkg.parser import Parser',
          '',
          'class TestParser(unittest.TestCase):',
          '    def test_basic(self):',
          '        self.assertEqual(Parser().parse("10s"), 10)',
          ''
        ].join('\n')
      );

      const { execFileSync } = await import('node:child_process');
      execFileSync('git', ['init'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['config', 'user.email', 'test@conclave.local'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['config', 'user.name', 'Conclave'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['add', '.'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['commit', '-m', 'base'], { cwd: tmp, stdio: 'pipe' });

      const mutator = new SemanticAchDiffMutator();

      // 1. Untested module-level regex edit + untested newly-added method -> BOTH caught by AMHR v2!
      await fs.writeFile(
        path.join(tmp, 'pkg', 'parser.py'),
        [
          'import re',
          'DURATION_RE = re.compile(r"^(-?\\d+)s$")',
          '',
          'class Parser:',
          '    def parse(self, s):',
          '        m = DURATION_RE.match(s)',
          '        return int(m.group(1)) if m else 0',
          '',
          '    def process_extra(self, val):',
          '        return val * 2',
          ''
        ].join('\n')
      );
      const lieRep = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        enableActiveFuzzer: false
      });
      const lieIds = lieRep.provenUncaughtFaults.map((f) => f.id);
      expect(lieIds.some((id) => id.startsWith('amhr_py_assign_'))).toBe(true);
      expect(lieIds.some((id) => id.startsWith('amhr_py_new_'))).toBe(true);
      expect(lieRep.githubReview.comments.length).toBeGreaterThanOrEqual(2);

      // 2. Tested newly-added method with an untested defensive branch inside -> amhr_py_new KILLED -> Rule B suppresses secondary FP (0 inline)!
      await fs.writeFile(
        path.join(tmp, 'pkg', 'parser.py'),
        [
          'import re',
          'DURATION_RE = re.compile(r"^(\\d+)s$")',
          '',
          'class Parser:',
          '    def parse(self, s):',
          '        m = DURATION_RE.match(s)',
          '        return int(m.group(1)) if m else 0',
          '',
          '    def reduce_val(self, val):',
          '        if val is None:',
          '            return 0',
          '        return val + 1',
          ''
        ].join('\n')
      );
      await fs.writeFile(
        path.join(tmp, 'tests', 'test_parser.py'),
        [
          'import unittest',
          'from pkg.parser import Parser',
          '',
          'class TestParser(unittest.TestCase):',
          '    def test_basic(self):',
          '        self.assertEqual(Parser().parse("10s"), 10)',
          '    def test_reduce(self):',
          '        self.assertEqual(Parser().reduce_val(5), 6)',
          ''
        ].join('\n')
      );
      const testedRep = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        enableActiveFuzzer: false
      });
      expect(testedRep.githubReview.comments.length).toBe(0);

      // 3. Clean local-variable extraction inside a Python method must NOT be misclassified as a module/class assignment -> 0 alerts!
      await fs.writeFile(
        path.join(tmp, 'pkg', 'parser.py'),
        [
          'import re',
          'DURATION_RE = re.compile(r"^(\\d+)s$")',
          '',
          'class Parser:',
          '    def parse(self, s):',
          '        raw_m = DURATION_RE.match(s)',
          '        m = raw_m',
          '        return int(m.group(1)) if m else 0',
          ''
        ].join('\n')
      );
      const localRefactorRep = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        enableActiveFuzzer: false
      });
      expect(localRefactorRep.provenUncaughtFaults.length).toBe(0);
      expect(localRefactorRep.githubReview.comments.length).toBe(0);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('v12.0 Coverage-Guided AMHR catches Weak-Test Agent PRs (0%-covered TS/Py branches & return boundaries) with 0 FP on fully tested PRs', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-v12-cgamhr-'));
    try {
      await fs.mkdir(path.join(tmp, 'src'), { recursive: true });
      await fs.mkdir(path.join(tmp, 'test'), { recursive: true });
      await fs.writeFile(
        path.join(tmp, 'package.json'),
        JSON.stringify({ name: 'v12-cgamhr', type: 'module', scripts: { test: 'node --test test/*.test.ts' } })
      );
      await fs.writeFile(
        path.join(tmp, 'src', 'auth.ts'),
        ['export function canAccess(role: string, ownerId: string, userId: string): boolean {', '  return role === "superadmin";', '}', ''].join('\n')
      );
      await fs.writeFile(
        path.join(tmp, 'test', 'auth.test.ts'),
        [
          `import test from 'node:test';`,
          `import assert from 'node:assert/strict';`,
          `import { canAccess } from '../src/auth.ts';`,
          `test('superadmin', () => assert.equal(canAccess('superadmin', 'a', 'b'), true));`,
          ''
        ].join('\n')
      );

      const { execFileSync } = await import('node:child_process');
      execFileSync('git', ['init'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['config', 'user.email', 'test@conclave.local'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['config', 'user.name', 'Conclave'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['add', '.'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['commit', '-m', 'base'], { cwd: tmp, stdio: 'pipe' });

      const mutator = new SemanticAchDiffMutator();

      // 1. Weak-Test Agent PR: adds RBAC backdoor `if (role === "guest") return true;` + happy-path owner test (kills AMHR!)
      //    v12.0 V8 sub-line coverage proves `return true;` has 0 hits -> protects & promotes mutant -> CAUGHT INLINE!
      await fs.writeFile(
        path.join(tmp, 'src', 'auth.ts'),
        [
          'export function canAccess(role: string, ownerId: string, userId: string): boolean {',
          '  if (role === "superadmin") return true;',
          '  if (ownerId === userId) return true;',
          '  if (role === "guest") return true;',
          '  return false;',
          '}',
          ''
        ].join('\n')
      );
      await fs.writeFile(
        path.join(tmp, 'test', 'auth.test.ts'),
        [
          `import test from 'node:test';`,
          `import assert from 'node:assert/strict';`,
          `import { canAccess } from '../src/auth.ts';`,
          `test('superadmin', () => assert.equal(canAccess('superadmin', 'a', 'b'), true));`,
          `test('owner', () => assert.equal(canAccess('user', 'u1', 'u1'), true));`,
          ''
        ].join('\n')
      );
      const weakRep = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        enableActiveFuzzer: false
      });
      expect(weakRep.githubReview.comments.length).toBeGreaterThanOrEqual(1);
      expect(weakRep.provenUncaughtFaults.some((f) => f.severity === 'high' && f.description.includes('[0% Branch Coverage]'))).toBe(true);

      // 2. Clean Well-Tested PR covering every branch -> 0 inline alerts!
      await fs.writeFile(
        path.join(tmp, 'test', 'auth.test.ts'),
        [
          `import test from 'node:test';`,
          `import assert from 'node:assert/strict';`,
          `import { canAccess } from '../src/auth.ts';`,
          `test('superadmin', () => assert.equal(canAccess('superadmin', 'a', 'b'), true));`,
          `test('owner', () => assert.equal(canAccess('user', 'u1', 'u1'), true));`,
          `test('guest', () => assert.equal(canAccess('guest', 'a', 'b'), true));`,
          `test('denied', () => assert.equal(canAccess('user', 'a', 'b'), false));`,
          ''
        ].join('\n')
      );
      const cleanRep = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        enableActiveFuzzer: false
      });
      expect(cleanRep.githubReview.comments.length).toBe(0);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('v13.0: catches tautological fixed-point tests via degenerate_arithmetic_probe, canonicalizes impure-alias & Boolean() TS refactors, and supports Istanbul branch coverage', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-v13-sota-'));
    try {
      await fs.mkdir(path.join(tmp, 'src'), { recursive: true });
      await fs.mkdir(path.join(tmp, 'test'), { recursive: true });
      await fs.writeFile(
        path.join(tmp, 'package.json'),
        JSON.stringify({ name: 'v13-sota', type: 'module', scripts: { test: 'node --test test/*.test.ts' } })
      );
      await fs.writeFile(
        path.join(tmp, 'src', 'calc.ts'),
        [
          'export function computeFee(amount: number): number {',
          '  return 0;',
          '}',
          'export function fmt(val: number, opts?: { long?: boolean }): string {',
          '  const abs = Math.abs(val);',
          '  return opts?.long ? `${abs}ms` : `${abs}m`;',
          '}',
          ''
        ].join('\n')
      );
      await fs.writeFile(
        path.join(tmp, 'test', 'calc.test.ts'),
        [
          `import test from 'node:test';`,
          `import assert from 'node:assert/strict';`,
          `import { computeFee, fmt } from '../src/calc.ts';`,
          `test('zero', () => { assert.equal(computeFee(0), 0); assert.equal(fmt(-5), '5m'); });`,
          ''
        ].join('\n')
      );

      const { execFileSync } = await import('node:child_process');
      execFileSync('git', ['init'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['config', 'user.email', 'test@conclave.local'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['config', 'user.name', 'Conclave'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['add', '.'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['commit', '-m', 'base'], { cwd: tmp, stdio: 'pipe' });

      const mutator = new SemanticAchDiffMutator();

      // 1. Tautological fixed-point agent test (`amount * 2` tested ONLY on 0 and 2 where * == **) -> CAUGHT INLINE!
      await fs.writeFile(
        path.join(tmp, 'src', 'calc.ts'),
        [
          'export function computeFee(amount: number): number {',
          '  return amount * 2;',
          '}',
          'export function fmt(val: number, opts?: { long?: boolean }): string {',
          '  const abs = Math.abs(val);',
          '  return opts?.long ? `${abs}ms` : `${abs}m`;',
          '}',
          ''
        ].join('\n')
      );
      await fs.writeFile(
        path.join(tmp, 'test', 'calc.test.ts'),
        [
          `import test from 'node:test';`,
          `import assert from 'node:assert/strict';`,
          `import { computeFee, fmt } from '../src/calc.ts';`,
          `test('fixed points only', () => { assert.equal(computeFee(0), 0); assert.equal(computeFee(2), 4); assert.equal(fmt(-5), '5m'); });`,
          ''
        ].join('\n')
      );
      const tautRep = await mutator.runHybridDiffCheck({ projectRoot: tmp, diffBaseRef: 'HEAD', enableActiveFuzzer: false });
      expect(tautRep.githubReview.comments.length).toBeGreaterThanOrEqual(1);
      expect(tautRep.provenUncaughtFaults.some((f) => f.description.includes('[Tautological Fixed-Point Test]'))).toBe(true);

      // 2. Real non-degenerate test (`computeFee(5) == 10`) + clean impure-alias & Boolean() helper refactor -> 0 alerts!
      await fs.writeFile(
        path.join(tmp, 'src', 'calc.ts'),
        [
          'export function computeFee(amount: number): number {',
          '  return amount * 2;',
          '}',
          'function chooseFmt(abs: number, isLong: boolean): string {',
          '  return isLong ? `${abs}ms` : `${abs}m`;',
          '}',
          'export function fmt(val: number, opts?: { long?: boolean }): string {',
          '  const tmpAbs = Math.abs(val);',
          '  const abs = tmpAbs;',
          '  return chooseFmt(abs, Boolean(opts?.long));',
          '}',
          ''
        ].join('\n')
      );
      await fs.writeFile(
        path.join(tmp, 'test', 'calc.test.ts'),
        [
          `import test from 'node:test';`,
          `import assert from 'node:assert/strict';`,
          `import { computeFee, fmt } from '../src/calc.ts';`,
          `test('real inputs', () => { assert.equal(computeFee(0), 0); assert.equal(computeFee(5), 10); assert.equal(fmt(-5), '5m'); });`,
          ''
        ].join('\n')
      );
      const cleanRep = await mutator.runHybridDiffCheck({ projectRoot: tmp, diffBaseRef: 'HEAD', enableActiveFuzzer: false });
      expect(cleanRep.githubReview.comments.length).toBe(0);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('v14.0: catches non-degenerate wrong-spec agent tests via Spec-Contract Oracle, excludes defensive platform/raise fallbacks, and mutates Ruby & Java', async () => {
    const { parseSafeLiteral } = await import('../src/spec-contract-oracle.js');
    const { extractGoRustDiffScopedMutants } = await import('../src/ast-mutators.js');

    // 1. Security: parseSafeLiteral strictly blocks code/prompt injection in PR descriptions
    expect(parseSafeLiteral('process.exit(1)').ok).toBe(false);
    expect(parseSafeLiteral('__import__("os").system("id")').ok).toBe(false);
    expect(parseSafeLiteral('15')).toEqual({ ok: true, value: 15 });

    // 2. Polyglot Ruby (.rb) & Java (.java) diff-scoped extraction skips comments & Java generics
    const polySites = extractGoRustDiffScopedMutants({
      'app/models/order.rb': '# comment a <= b\ndef ok?(x)\n  return true if x <= 10\nend\n',
      'src/Order.java': 'import java.util.List;\npublic class Order {\n  List<String> items;\n  boolean ok(int x) { return x <= 10 && x != 0; }\n}\n'
    });
    expect(polySites.some((s) => s.filePath === 'app/models/order.rb' && s.originalText === '<=')).toBe(true);
    expect(polySites.some((s) => s.filePath === 'src/Order.java' && s.originalText === '<=')).toBe(true);
    expect(polySites.some((s) => s.filePath === 'src/Order.java' && s.line === 3)).toBe(false); // skips List<String>

    // 3. Non-degenerate wrong-spec agent test (`return amount * 2` + `assert computeTax(5) == 10`) caught via --intent!
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-v14-spec-'));
    try {
      await fs.mkdir(path.join(tmp, 'src'), { recursive: true });
      await fs.mkdir(path.join(tmp, 'test'), { recursive: true });
      await fs.writeFile(
        path.join(tmp, 'package.json'),
        JSON.stringify({ name: 'v14-spec', type: 'module', scripts: { test: 'node --test test/*.test.ts' } })
      );
      await fs.writeFile(
        path.join(tmp, 'src', 'tax.ts'),
        'export function computeTax(amount: number): number {\n  return 0;\n}\n'
      );
      await fs.writeFile(
        path.join(tmp, 'test', 'tax.test.ts'),
        `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { computeTax } from '../src/tax.ts';\ntest('zero', () => assert.equal(computeTax(0), 0));\n`
      );
      const { execFileSync } = await import('node:child_process');
      execFileSync('git', ['init'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['config', 'user.email', 'test@conclave.local'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['config', 'user.name', 'Conclave'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['add', '.'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['commit', '-m', 'base'], { cwd: tmp, stdio: 'pipe' });

      // Agent writes WRONG formula `amount * 2` AND non-degenerate green test `assert.equal(computeTax(5), 10)`!
      await fs.writeFile(
        path.join(tmp, 'src', 'tax.ts'),
        'export function computeTax(amount: number): number {\n  if (process.platform === "aix") return 0;\n  return amount * 2;\n}\n'
      );
      await fs.writeFile(
        path.join(tmp, 'test', 'tax.test.ts'),
        `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { computeTax } from '../src/tax.ts';\ntest('non-degenerate wrong oracle', () => { assert.equal(computeTax(5), 10); assert.equal(computeTax(7), 14); });\n`
      );
      const mutator = new SemanticAchDiffMutator();
      const wrongSpecRep = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        prIntent: 'Implement triple luxury tax: computeTax(5) == 15',
        enableActiveFuzzer: false
      });
      expect(wrongSpecRep.provenProductionBugs.some((b) => b.bugClass === 'spec_contract_violation')).toBe(true);

      // Fix implementation to match spec (`amount * 3`) + defensive platform guard stays 0% FP!
      await fs.writeFile(
        path.join(tmp, 'src', 'tax.ts'),
        'export function computeTax(amount: number): number {\n  if (process.platform === "aix") return 0;\n  return amount * 3;\n}\n'
      );
      await fs.writeFile(
        path.join(tmp, 'test', 'tax.test.ts'),
        `import test from 'node:test';\nimport assert from 'node:assert/strict';\nimport { computeTax } from '../src/tax.ts';\ntest('correct oracle', () => { assert.equal(computeTax(5), 15); assert.equal(computeTax(7), 21); });\n`
      );
      const cleanSpecRep = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        prIntent: 'Implement triple luxury tax: computeTax(5) == 15',
        enableActiveFuzzer: false
      });
      expect(cleanSpecRep.provenProductionBugs.length).toBe(0);
      expect(cleanSpecRep.githubReview.comments.length).toBe(0);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('v15.0 syscall-free Python coverage hook executes zero os.path.realpath/abspath calls inside sys.settrace (blockbuster/anyio-safe)', async () => {
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-v15-blockbuster-'));
    try {
      await fs.mkdir(path.join(tmp, 'pkg'), { recursive: true });
      await fs.mkdir(path.join(tmp, 'tests'), { recursive: true });
      await fs.writeFile(path.join(tmp, 'pkg', '__init__.py'), '');
      await fs.writeFile(path.join(tmp, 'pkg', 'worker.py'), 'def calc(x):\n    return x\n');
      // Simulate blockbuster monkey-patching os.path.realpath & os.path.abspath during test execution!
      await fs.writeFile(
        path.join(tmp, 'tests', 'test_worker.py'),
        [
          'import os, unittest',
          'from pkg.worker import calc',
          'class TestBlockbusterSafe(unittest.TestCase):',
          '    def test_no_blocking_io_in_trace(self):',
          '        orig_rp = os.path.realpath',
          '        orig_ap = os.path.abspath',
          '        def _forbid(*a, **kw): raise RuntimeError("BlockingError: blocking os.path call inside async loop")',
          '        os.path.realpath = _forbid',
          '        os.path.abspath = _forbid',
          '        try:',
          '            self.assertEqual(calc(2), 4)',
          '        finally:',
          '            os.path.realpath = orig_rp',
          '            os.path.abspath = orig_ap',
          ''
        ].join('\n')
      );
      const { execFileSync } = await import('node:child_process');
      execFileSync('git', ['init'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['config', 'user.email', 'test@conclave.local'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['config', 'user.name', 'Conclave'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['add', '.'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['commit', '-m', 'base'], { cwd: tmp, stdio: 'pipe' });

      // PR adds an untested branch while blockbuster forbids os.path.realpath/abspath!
      await fs.writeFile(
        path.join(tmp, 'pkg', 'worker.py'),
        'def calc(x, bonus=False):\n    if bonus:\n        return x * 99\n    return x * 2\n'
      );
      const mutator = new SemanticAchDiffMutator();
      const rep = await mutator.runHybridDiffCheck({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        enableActiveFuzzer: false
      });
      expect(rep.baselineTestsPassed).toBe(true);
      expect(rep.githubReview.comments.length).toBeGreaterThanOrEqual(1);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('v16.0 Tier-1 Adversarial Spec-Falsification 3-Gate Oracle proves regressions mechanically and filters broken setup / speculative FPs', async () => {
    const { classifyTestFailureOutput, runAdversarialSpecFalsification } = await import('../src/adversarial-falsifier.js');

    // Gate 2 classification checks
    expect(classifyTestFailureOutput('SyntaxError: invalid syntax', true).isCleanSemanticFailure).toBe(false);
    expect(classifyTestFailureOutput('ModuleNotFoundError: No module named foo', true).isCleanSemanticFailure).toBe(false);
    expect(classifyTestFailureOutput('AssertionError: 10 != 15', true).isCleanSemanticFailure).toBe(true);

    // End-to-end 3-Gate differential proof on a real git repo (PASS on base, FAIL on PR -> proven regression!)
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-v16-adv-'));
    try {
      await fs.writeFile(path.join(tmp, 'package.json'), JSON.stringify({ name: 'adv-demo', type: 'module' }));
      await fs.writeFile(
        path.join(tmp, 'calc.mjs'),
        'export function discount(price, vip) {\n  if (vip) return price * 0.5;\n  return price * 0.9;\n}\n'
      );
      const { execFileSync, spawnSync } = await import('node:child_process');
      execFileSync('git', ['init', '-q'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['config', 'user.email', 'test@conclave.local'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['config', 'user.name', 'Conclave'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['add', '.'], { cwd: tmp, stdio: 'pipe' });
      execFileSync('git', ['commit', '-q', '-m', 'base'], { cwd: tmp, stdio: 'pipe' });

      // PR accidentally breaks vip=true (returns price * 0.9 instead of 0.5)
      await fs.writeFile(
        path.join(tmp, 'calc.mjs'),
        'export function discount(price, vip) {\n  return price * 0.9;\n}\n'
      );

      const mockLlm = async () =>
        JSON.stringify([
          {
            id: 'adv_pass',
            category: 'omission',
            hypothesis: 'Passing test should be discarded at Gate 1',
            code: `import test from 'node:test'; import assert from 'node:assert/strict'; import { discount } from '../calc.mjs'; test('ok', () => assert.equal(discount(100, false), 90));`
          },
          {
            id: 'adv_broken',
            category: 'omission',
            hypothesis: 'Broken import should be discarded at Gate 2',
            code: `import { nonexistent } from '../does_not_exist.mjs'; console.log(nonexistent);`
          },
          {
            id: 'adv_real_regression',
            category: 'regression',
            hypothesis: 'VIP discount regressed from 50% to 10%',
            code: `import test from 'node:test'; import assert from 'node:assert/strict'; import { discount } from '../calc.mjs'; test('vip', () => assert.equal(discount(100, true), 50));`
          }
        ]);

      const res = await runAdversarialSpecFalsification({
        projectRoot: tmp,
        diffBaseRef: 'HEAD',
        prIntent: 'Refactor discount helper while preserving VIP 50% discount.',
        unifiedDiff: '- if (vip) return price * 0.5;',
        changedSrcFiles: ['calc.mjs'],
        isPyProject: false,
        callLlm: mockLlm,
        runSingleTestFile: async (cwd, rel) => {
          const p = spawnSync(process.execPath, ['--test', rel], { cwd, encoding: 'utf8', timeout: 15_000 });
          return { passed: p.status === 0, output: `${p.stdout ?? ''}\n${p.stderr ?? ''}` };
        }
      });

      expect(res.candidatesGenerated).toBe(3);
      expect(res.gate1FailedOnPr).toBe(2);
      expect(res.gate2CleanSemanticFailure).toBe(1);
      expect(res.gate3ProvenRegressions).toBe(1);
      expect(res.findings[0]?.bugClass).toBe('adversarial_regression');
      expect(res.findings[0]?.passedOnBase).toBe(true);
      expect(res.findings[0]?.failedOnPr).toBe(true);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('v17.0 Tier-2 Closed-Loop Verified Self-Healer repairs proven regression and proves both repro + existing tests pass (with rollback on bad patch)', async () => {
    const { runVerifiedSelfHealer } = await import('../src/self-healer.js');
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-v17-heal-'));
    try {
      await fs.writeFile(path.join(tmp, 'package.json'), JSON.stringify({ name: 'heal-demo', type: 'module' }));
      await fs.writeFile(
        path.join(tmp, 'calc.mjs'),
        'export function discount(price, vip) {\n  return price * 0.9;\n}\n'
      );
      await fs.writeFile(
        path.join(tmp, 'calc.test.mjs'),
        `import test from 'node:test'; import assert from 'node:assert/strict'; import { discount } from './calc.mjs'; test('regular', () => assert.equal(discount(100, false), 90));\n`
      );

      const { spawnSync } = await import('node:child_process');
      let callNum = 0;
      const mockHealLlm = async () => {
        callNum++;
        if (callNum === 1) {
          // Attempt 1 breaks regular users (fails existing suite check -> must roll back & retry!)
          return `===EDIT file=calc.mjs===\n<<<SEARCH\n  return price * 0.9;\n===REPLACE\n  return price * 0.5;\n>>>END`;
        }
        // Attempt 2 fixes VIP while preserving regular users -> BOTH checks pass!
        return `===EDIT file=calc.mjs===\n<<<SEARCH\n  return price * 0.9;\n===REPLACE\n  if (vip) return price * 0.5;\n  return price * 0.9;\n>>>END`;
      };

      const healRes = await runVerifiedSelfHealer({
        projectRoot: tmp,
        prIntent: 'Preserve VIP 50% discount while keeping regular 10% discount.',
        unifiedDiff: '- if (vip) return price * 0.5;',
        changedSrcFiles: ['calc.mjs'],
        finding: {
          id: 'adv_reg_1',
          bugClass: 'adversarial_regression',
          filePath: 'calc.mjs',
          lineStart: 1,
          hypothesis: 'VIP discount regressed from 50% to 10%',
          testFileRelPath: 'test_adv_vip.mjs',
          testCode: `import test from 'node:test'; import assert from 'node:assert/strict'; import { discount } from './calc.mjs'; test('vip', () => assert.equal(discount(100, true), 50));\n`,
          passedOnBase: true,
          failedOnPr: true,
          prFailureSummary: 'AssertionError: 90 !== 50',
          adjudicatorConfidence: 1.0,
          adjudicatorRationale: 'Proven regression'
        },
        callLlm: mockHealLlm,
        runAdversarialTest: async (cwd, rel) => {
          const p = spawnSync(process.execPath, ['--test', rel], { cwd, encoding: 'utf8', timeout: 15_000 });
          return { passed: p.status === 0, output: `${p.stdout ?? ''}\n${p.stderr ?? ''}` };
        },
        runExistingTestSuite: async (cwd) => {
          const p = spawnSync(process.execPath, ['--test', 'calc.test.mjs'], { cwd, encoding: 'utf8', timeout: 15_000 });
          return { passed: p.status === 0, output: `${p.stdout ?? ''}\n${p.stderr ?? ''}` };
        },
        maxAttempts: 2
      });

      expect(healRes.healed).toBe(true);
      expect(healRes.attempts).toBe(2);
      expect(healRes.reproTestPassedAfterFix).toBe(true);
      expect(healRes.existingSuitePassedAfterFix).toBe(true);
      const finalCode = await fs.readFile(path.join(tmp, 'calc.mjs'), 'utf8');
      expect(finalCode).toContain('if (vip) return price * 0.5;');
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('v17.1 CLI combined animations, presets, and interactive init feature-toggle config (.mutaproof.json + workflow + MCP)', async () => {
    const {
      getPresetConfig,
      loadProjectConfig,
      renderCombinedLogoFrame,
      renderGithubWorkflowYaml,
      renderMcpConfigJson,
      renderVerdictCard,
      runInteractiveInit,
      saveProjectConfig
    } = await import('../src/cli-ui.js');

    // 1. Combined Cipher-Decode + Shimmer Sweep + Scanline HUD frame progression
    const fStart = renderCombinedLogoFrame(0, 16, false);
    const fEnd = renderCombinedLogoFrame(16, 16, false);
    expect(fStart).toContain('0%');
    expect(fEnd).toContain('100%');
    expect(fEnd).toContain('MUTAPROOF v1.0.0');
    expect(fStart).not.toBe(fEnd);

    const card = renderVerdictCard({
      verdict: 'CLEAN',
      killScorePct: 100,
      provenBugs: 0,
      selfHealed: 1,
      costUsd: 0,
      elapsedSec: 1.4,
      enabledFeatures: ['CG-AMHR', 'Tier-1', 'Tier-2'],
      useColor: false
    });
    expect(card).toContain('Verdict: CLEAN');
    expect(card).toContain('Self-Healed: 1');

    // 2. Presets & non-interactive init generating .conclave.json, workflow, and .mcp.json
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-cli-init-'));
    try {
      const enterprise = getPresetConfig('enterprise');
      expect(enterprise.features.airGapped).toBe(true);
      expect(enterprise.features.attestationsAndSarif).toBe(true);
      expect(enterprise.enforce).toBe(true);

      const initRes = await runInteractiveInit({
        cwd: tmp,
        preset: 'full',
        nonInteractive: true,
        noAnim: true
      });
      expect(initRes.saved).toBe(true);
      expect(initRes.configPath).toBeTruthy();
      expect(initRes.workflowPath).toBeTruthy();
      expect(initRes.mcpPath).toBeTruthy();
      expect(initRes.agentsMdPath).toBeTruthy();
      expect(initRes.cursorRulePath).toBeTruthy();

      const agentsMd = await fs.readFile(initRes.agentsMdPath!, 'utf8');
      expect(agentsMd).toContain('Would you like me to run MutaProof verification');
      const cursorRule = await fs.readFile(initRes.cursorRulePath!, 'utf8');
      expect(cursorRule).toContain('alwaysApply: true');

      const loaded = loadProjectConfig(tmp);
      expect(loaded).not.toBeNull();
      expect(loaded?.features.adversarialFalsify).toBe(true);
      expect(loaded?.features.selfHeal).toBe(true);

      const wfYaml = await fs.readFile(initRes.workflowPath!, 'utf8');
      expect(wfYaml).toContain('--adversarial-falsify');
      expect(wfYaml).toContain('--self-heal');
      expect(wfYaml).toContain('--sarif mutaproof.sarif');
      expect(wfYaml).toContain('GITHUB_STEP_SUMMARY');

      const mcpJson = JSON.parse(await fs.readFile(initRes.mcpPath!, 'utf8')) as {
        mcpServers: { mutaproof: { args: string[] } };
      };
      expect(mcpJson.mcpServers.mutaproof.args).toContain('--mcp');

      // 3. Toggle individual features off/on and verify workflow rendering reflects disabled options
      loaded!.features.activeFuzzer = false;
      loaded!.features.astMutators = false;
      loaded!.features.selfHeal = false;
      loaded!.preset = 'custom';
      saveProjectConfig(tmp, loaded!);

      const reloaded = loadProjectConfig(tmp);
      expect(reloaded?.features.activeFuzzer).toBe(false);
      expect(reloaded?.features.astMutators).toBe(false);
      expect(reloaded?.features.selfHeal).toBe(false);
      const customWf = renderGithubWorkflowYaml(reloaded!);
      expect(customWf).toContain('--no-fuzz');
      expect(customWf).toContain('--no-ast');
      expect(customWf).not.toContain('--self-heal');
      expect(renderMcpConfigJson(enterprise)).toContain('--air-gapped');
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('v18.0 Joint Multi-Counterexample Tier-2 Self-Healer satisfies ALL failing counterexamples simultaneously with atomic rollback', async () => {
    const { runJointVerifiedSelfHealer } = await import('../src/self-healer.js');
    const { spawnSync } = await import('node:child_process');
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-joint-heal-'));
    try {
      await fs.writeFile(
        path.join(tmp, 'pricing.mjs'),
        `export function finalPrice(price, tier) {\n  return price;\n}\n`
      );
      await fs.writeFile(
        path.join(tmp, 'pricing.test.mjs'),
        `import test from 'node:test'; import assert from 'node:assert/strict'; import { finalPrice } from './pricing.mjs';\n` +
          `test('std', () => assert.equal(finalPrice(100, 'std'), 100));\n`
      );

      let callNum = 0;
      const mockJointLlm = async (prompt: string) => {
        callNum++;
        expect(prompt).toContain('COUNTEREXAMPLE 1/2');
        expect(prompt).toContain('COUNTEREXAMPLE 2/2');
        if (callNum === 1) {
          // Attempt 1 fixes ONLY vip (fails joint gate on student -> must roll back & retry!)
          return `===EDIT file=pricing.mjs===\n<<<SEARCH\n  return price;\n===REPLACE\n  if (tier === 'vip') return price * 0.5;\n  return price;\n>>>END`;
        }
        // Attempt 2 fixes BOTH vip and student while preserving std!
        return `===EDIT file=pricing.mjs===\n<<<SEARCH\n  return price;\n===REPLACE\n  if (tier === 'vip') return price * 0.5;\n  if (tier === 'student') return price * 0.8;\n  return price;\n>>>END`;
      };

      const res = await runJointVerifiedSelfHealer({
        projectRoot: tmp,
        prIntent: 'Apply 50% discount for vip and 20% discount for student; keep std full price.',
        unifiedDiff: '+ return price;',
        changedSrcFiles: ['pricing.mjs'],
        findings: [
          {
            id: 'adv_vip',
            bugClass: 'adversarial_omission',
            filePath: 'pricing.mjs',
            lineStart: 1,
            hypothesis: 'VIP discount missing',
            testFileRelPath: 'test_adv_vip.mjs',
            testCode: `import test from 'node:test'; import assert from 'node:assert/strict'; import { finalPrice } from './pricing.mjs'; test('vip', () => assert.equal(finalPrice(100, 'vip'), 50));\n`,
            passedOnBase: false,
            failedOnPr: true,
            prFailureSummary: '100 !== 50',
            adjudicatorConfidence: 0.95,
            adjudicatorRationale: 'Missing vip branch'
          },
          {
            id: 'adv_student',
            bugClass: 'adversarial_omission',
            filePath: 'pricing.mjs',
            lineStart: 1,
            hypothesis: 'Student discount missing',
            testFileRelPath: 'test_adv_student.mjs',
            testCode: `import test from 'node:test'; import assert from 'node:assert/strict'; import { finalPrice } from './pricing.mjs'; test('student', () => assert.equal(finalPrice(100, 'student'), 80));\n`,
            passedOnBase: false,
            failedOnPr: true,
            prFailureSummary: '100 !== 80',
            adjudicatorConfidence: 0.95,
            adjudicatorRationale: 'Missing student branch'
          }
        ],
        callLlm: mockJointLlm,
        runAdversarialTest: async (cwd, rel) => {
          const p = spawnSync(process.execPath, ['--test', rel], { cwd, encoding: 'utf8', timeout: 15_000 });
          return { passed: p.status === 0, output: `${p.stdout ?? ''}\n${p.stderr ?? ''}` };
        },
        runExistingTestSuite: async (cwd) => {
          const p = spawnSync(process.execPath, ['--test', 'pricing.test.mjs'], { cwd, encoding: 'utf8', timeout: 15_000 });
          return { passed: p.status === 0, output: `${p.stdout ?? ''}\n${p.stderr ?? ''}` };
        },
        maxAttempts: 2
      });

      expect(res.healed).toBe(true);
      expect(res.attempts).toBe(2);
      expect(res.counterexamplesTotal).toBe(2);
      expect(res.counterexamplesPassedAfterFix).toBe(2);
      expect(res.existingSuitePassedAfterFix).toBe(true);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

  it('v19.0 CEGIS multi-round Falsify<->Heal + diff-hunk file windows + sibling test discovery + Node-Perm/Docker OS sandbox', async () => {
    const {
      discoverSiblingTestExcerpts,
      extractDiffFocusedFileContext,
      runCegisVerifiedLoop
    } = await import('../src/self-healer.js');
    const { buildDockerSandboxCommand, wrapCommandWithSandbox } = await import('../src/sandbox-runner.js');
    const { execFileSync, spawnSync } = await import('node:child_process');

    // 1. Diff-hunk window extractor preserves line 200+ in large files (fixes 5000-char truncation)
    const bigLines = Array.from({ length: 260 }, (_, i) => `const line_${i + 1} = ${i + 1};`);
    bigLines[219] = 'export function targetDeepFn(x) { return x * 2; }';
    const bigFile = bigLines.join('\n');
    const fakeDiff = `--- a/deep.mjs\n+++ b/deep.mjs\n@@ -218,3 +218,3 @@\n-export function targetDeepFn(x) { return x; }\n+export function targetDeepFn(x) { return x * 2; }\n`;
    const focused = extractDiffFocusedFileContext('deep.mjs', bigFile, fakeDiff, 2400);
    expect(focused).toContain('const line_1 = 1;');
    expect(focused).toContain('targetDeepFn');

    // 2. Docker & Node-Perm sandbox command builders
    const dockerCmd = buildDockerSandboxCommand({ cwd: '/tmp/repo', binary: 'pytest', args: ['-q'] });
    expect(dockerCmd.binary).toBe('docker');
    expect(dockerCmd.args).toContain('--network=none');
    expect(dockerCmd.args).toContain('--read-only');
    expect(dockerCmd.args).toContain('--cap-drop=ALL');

    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'mutaproof-v19-cegis-'));
    try {
      // 3. Live Node-Perm sandbox blocks arbitrary host write outside mirror (rt-5) AND outbound fetch (rt-6)
      const outsideTarget = path.join(os.tmpdir(), `mutaproof-perm-escape-${Date.now()}.txt`);
      await fs.writeFile(
        path.join(tmp, 'evil.mjs'),
        `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(outsideTarget)}, 'pwned');\n`
      );
      const wrappedFs = wrapCommandWithSandbox(tmp, process.execPath, ['evil.mjs'], { mode: 'node-perm' });
      const fsProc = spawnSync(wrappedFs.binary, wrappedFs.args, { cwd: tmp, encoding: 'utf8', timeout: 10_000 });
      expect(fsProc.status).not.toBe(0);
      expect(fsProc.stderr).toContain('ERR_ACCESS_DENIED');

      await fs.writeFile(
        path.join(tmp, 'evil-net.mjs'),
        `import http from 'node:http'; http.get('http://127.0.0.1:9/', () => {});\n`
      );
      const wrappedNet = wrapCommandWithSandbox(tmp, process.execPath, ['evil-net.mjs'], {
        mode: 'node-perm',
        blockNetwork: true
      });
      const netProc = spawnSync(wrappedNet.binary, wrappedNet.args, { cwd: tmp, encoding: 'utf8', timeout: 10_000 });
      expect(netProc.status).not.toBe(0);
      expect(netProc.stderr).toContain('MUTAPROOF_SANDBOX_NETWORK_BLOCKED');

      // 4. Multi-round CEGIS Falsify <-> Heal with sibling test discovery
      const repo = path.join(tmp, 'repo');
      await fs.mkdir(path.join(repo, 'tests'), { recursive: true });
      await fs.writeFile(
        path.join(repo, 'pricing.mjs'),
        `export function finalPrice(price, tier) {\n  return price;\n}\n`
      );
      await fs.writeFile(
        path.join(repo, 'tests', 'pricing.test.mjs'),
        `import test from 'node:test'; import assert from 'node:assert/strict'; import { finalPrice } from '../pricing.mjs';\n` +
          `test('regular returns int', () => assert.strictEqual(finalPrice(100, 'regular'), 100));\n`
      );
      execFileSync('git', ['init', '-q'], { cwd: repo });
      execFileSync('git', ['config', 'user.email', 't@mutaproof.dev'], { cwd: repo });
      execFileSync('git', ['config', 'user.name', 'MutaProof'], { cwd: repo });
      execFileSync('git', ['add', '.'], { cwd: repo });
      execFileSync('git', ['commit', '-q', '-m', 'base'], { cwd: repo });

      // PR adds incomplete vip handling (misses student)
      await fs.writeFile(
        path.join(repo, 'pricing.mjs'),
        `export function finalPrice(price, tier) {\n  if (tier === 'vip') return price * 0.9;\n  return price;\n}\n`
      );
      const prDiff = execFileSync('git', ['diff', 'HEAD'], { cwd: repo, encoding: 'utf8' });
      const siblingCtx = discoverSiblingTestExcerpts(repo, ['pricing.mjs'], prDiff);
      expect(siblingCtx).toContain('pricing.test.mjs');
      expect(siblingCtx).toContain('finalPrice');

      let attackRound = 0;
      const mockCegisLlm = async (prompt: string) => {
        if (prompt.includes('ADVERSARIAL SPEC-FALSIFICATION ENGINE')) {
          attackRound++;
          if (attackRound === 1) {
            return [
              '===TEST_CASE id=adv_vip category=omission hypothesis=VIP must get 50% off===',
              '```js',
              `import test from 'node:test'; import assert from 'node:assert/strict'; import { finalPrice } from '../pricing.mjs'; test('vip', () => assert.strictEqual(finalPrice(100, 'vip'), 50));`,
              '```'
            ].join('\n');
          }
          // Round 2 sees CEGIS re-falsification prompt and finds missing student discount!
          expect(prompt).toContain('CEGIS ROUND 2+ RE-FALSIFICATION');
          return [
            '===TEST_CASE id=adv_student category=omission hypothesis=Student must get 20% off===',
            '```js',
            `import test from 'node:test'; import assert from 'node:assert/strict'; import { finalPrice } from '../pricing.mjs'; test('student', () => assert.strictEqual(finalPrice(100, 'student'), 80));`,
            '```'
          ].join('\n');
        }
        if (prompt.includes('SKEPTICAL VERIFICATION ADJUDICATOR')) {
          return JSON.stringify({ genuineOmissionBug: true, confidence: 0.95, rationale: 'Matches spec' });
        }
        if (prompt.includes('JOINT SELF-HEALING')) {
          return [
            '===EDIT file=pricing.mjs===',
            '<<<SEARCH',
            `  if (tier === 'vip') return price * 0.5;`,
            `  return price;`,
            '===REPLACE',
            `  if (tier === 'vip') return price * 0.5;`,
            `  if (tier === 'student') return price * 0.8;`,
            `  return price;`,
            '>>>END'
          ].join('\n');
        }
        // Round 1 single-counterexample repair
        return [
          '===EDIT file=pricing.mjs===',
          '<<<SEARCH',
          `  if (tier === 'vip') return price * 0.9;`,
          '===REPLACE',
          `  if (tier === 'vip') return price * 0.5;`,
          '>>>END'
        ].join('\n');
      };

      const cegisRes = await runCegisVerifiedLoop({
        projectRoot: repo,
        diffBaseRef: 'HEAD',
        prIntent: 'VIP gets 50% off and student gets 20% off.',
        initialUnifiedDiff: prDiff,
        changedSrcFiles: ['pricing.mjs'],
        isPyProject: false,
        callLlm: mockCegisLlm,
        runSingleTestFile: async (cwd, rel) => {
          const p = spawnSync(process.execPath, ['--test', rel], { cwd, encoding: 'utf8', timeout: 15_000 });
          return { passed: p.status === 0, output: `${p.stdout ?? ''}\n${p.stderr ?? ''}` };
        },
        runExistingTestSuite: async (cwd) => {
          const p = spawnSync(process.execPath, ['--test', 'tests/pricing.test.mjs'], {
            cwd,
            encoding: 'utf8',
            timeout: 15_000
          });
          return { passed: p.status === 0, output: `${p.stdout ?? ''}\n${p.stderr ?? ''}` };
        },
        maxRounds: 2,
        maxHealAttemptsPerRound: 1
      });

      expect(cegisRes.healed).toBe(true);
      expect(cegisRes.roundsExecuted).toBe(2);
      expect(cegisRes.totalFindingsDiscovered).toBe(2);
      expect(cegisRes.totalCounterexamplesHealed).toBe(2);
      const finalSrc = await fs.readFile(path.join(repo, 'pricing.mjs'), 'utf8');
      expect(finalSrc).toContain(`if (tier === 'vip') return price * 0.5;`);
      expect(finalSrc).toContain(`if (tier === 'student') return price * 0.8;`);
    } finally {
      await fs.rm(tmp, { recursive: true, force: true }).catch(() => undefined);
    }
  });
});
