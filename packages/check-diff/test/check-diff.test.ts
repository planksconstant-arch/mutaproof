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
});
