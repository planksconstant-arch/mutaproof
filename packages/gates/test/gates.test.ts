import { describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { ScriptedWorkerAdapter } from '@conclave/adapters';
import { PaperclipControlPlane } from '@conclave/paperclip-bridge';
import { WorktreeSandboxManager } from '@conclave/sandbox';
import {
  CriticPrecisionTracker,
  DeterministicGateRunner,
  Phase1Orchestrator,
  selectCrossFamilyCriticAdapter,
  verifyEvidenceTargetsCandidate
} from '../src/index.js';

const execFileAsync = promisify(execFile);

describe('@conclave/gates — Credential Scrubbing & Phase 1 Walking Skeleton Orchestrator', () => {
  it('scrubs all model API keys from the deterministic gate execution environment', () => {
    const runner = new DeterministicGateRunner();
    const env = runner.buildCredentialFreeEnv({
      PATH: process.env.PATH,
      ANTHROPIC_API_KEY: 'sk-ant-secret',
      CODEX_API_KEY: 'sk-proj-secret',
      GEMINI_API_KEY: 'AIzaSySecret',
      XAI_API_KEY: 'xai-secret',
      MODEL_API_KEY: 'meta-secret',
      SAFE_VAR: 'allowed'
    });

    expect(env.ANTHROPIC_API_KEY).toBeUndefined();
    expect(env.CODEX_API_KEY).toBeUndefined();
    expect(env.GEMINI_API_KEY).toBeUndefined();
    expect(env.XAI_API_KEY).toBeUndefined();
    expect(env.MODEL_API_KEY).toBeUndefined();
    expect(env.SAFE_VAR).toBe('allowed');
    expect(env.TZ).toBe('UTC');
  });

  it('executes a full Phase 1 Walking Skeleton run (Contract -> 2 Parallel Workers -> Gates -> Integrated Diff)', async () => {
    const tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-p1-orch-'));
    const repoDir = path.join(tmpBase, 'repo');
    await fs.mkdir(repoDir, { recursive: true });

    try {
      await execFileAsync('git', ['init'], { cwd: repoDir });
      await execFileAsync('git', ['config', 'user.name', 'Test'], { cwd: repoDir });
      await execFileAsync('git', ['config', 'user.email', 'test@conclave.local'], { cwd: repoDir });

      await fs.writeFile(path.join(repoDir, 'README.md'), '# Target Repo\n', 'utf8');
      await execFileAsync('git', ['add', '-A'], { cwd: repoDir });
      await execFileAsync('git', ['commit', '-m', 'initial'], { cwd: repoDir });

      const controlPlane = new PaperclipControlPlane();

      const workerClaude = new ScriptedWorkerAdapter({
        adapterKey: 'claude_local',
        displayName: 'Claude Code Worker',
        family: 'anthropic',
        handler: async (input) => {
          if (input.taskId === 'task_math') {
            return {
              filesToWrite: {
                'src/math.mjs': 'export const add = (a, b) => a + b;\n'
              },
              inputTokens: 1200,
              outputTokens: 600
            };
          }
          return { filesToWrite: {} };
        }
      });

      const workerAgy = new ScriptedWorkerAdapter({
        adapterKey: 'agy_local',
        displayName: 'Antigravity Worker',
        family: 'google',
        handler: async (input) => {
          if (input.taskId === 'task_format') {
            return {
              filesToWrite: {
                'src/format.mjs': 'export const formatSum = (n) => `Sum=${n}`;\n'
              },
              inputTokens: 1100,
              outputTokens: 550
            };
          }
          return { filesToWrite: {} };
        }
      });

      controlPlane.registerAdapter(workerClaude);
      controlPlane.registerAdapter(workerAgy);

      const sandboxManager = new WorktreeSandboxManager(repoDir, path.join(tmpBase, 'worktrees'));
      const orchestrator = new Phase1Orchestrator(controlPlane, sandboxManager);

      const outcome = await orchestrator.executeRun({
        runId: 'run_skeleton_test',
        contractFiles: {
          'contract/spec.json': JSON.stringify({ version: 1, modules: ['math', 'format'] })
        },
        contractCheckCommand: `node -e "JSON.parse(require('fs').readFileSync('contract/spec.json','utf8'))"`,
        tasks: [
          {
            id: 'task_math',
            title: 'Implement math module',
            prompt: 'Write src/math.mjs',
            type: 'core_logic',
            depth: 1,
            writeGlobs: ['src/math.mjs'],
            readOnlyGlobs: ['contract/**'],
            preferredAdapter: 'claude_local',
            deps: []
          },
          {
            id: 'task_format',
            title: 'Implement format module',
            prompt: 'Write src/format.mjs',
            type: 'ui',
            depth: 1,
            writeGlobs: ['src/format.mjs'],
            readOnlyGlobs: ['contract/**'],
            preferredAdapter: 'agy_local',
            deps: []
          }
        ],
        workerAdapters: ['claude_local', 'agy_local'],
        gateCommands: [
          {
            gateName: 'test',
            command: `node -e "const fs = require('fs'); if (!fs.existsSync('contract/spec.json')) process.exit(1);"`
          }
        ]
      });

      expect(outcome.report.status).toBe('done');
      expect(outcome.report.contractCompiledCleanly).toBe(true);
      expect(outcome.report.taskSummaries).toHaveLength(2);
      expect(outcome.report.combinedUnifiedDiff).toContain('export const add');
      expect(outcome.report.combinedUnifiedDiff).toContain('export const formatSum');
      expect(outcome.auditLog.verifyIntegrity().valid).toBe(true);

      await sandboxManager.destroyAll();
    } finally {
      await fs.rm(tmpBase, { recursive: true, force: true }).catch(() => {});
    }
  });
});

describe('@conclave/gates — Phase 2 SOTA Evidence-Bound Cross-Family Critic Pipeline (ADR-0007)', () => {
  it('enforces cross-family critic selection, ranks critics by empirical Bayesian precision, and rejects tautological tests', () => {
    const controlPlane = new PaperclipControlPlane();
    const claude1 = new ScriptedWorkerAdapter({
      adapterKey: 'claude_1',
      displayName: 'Claude 1',
      family: 'anthropic',
      handler: async () => ({ filesToWrite: {} })
    });
    const claude2 = new ScriptedWorkerAdapter({
      adapterKey: 'claude_2',
      displayName: 'Claude 2',
      family: 'anthropic',
      handler: async () => ({ filesToWrite: {} })
    });
    const agyCritic = new ScriptedWorkerAdapter({
      adapterKey: 'agy_critic',
      displayName: 'Gemini/Agy Critic',
      family: 'google',
      handler: async () => ({ filesToWrite: {} })
    });
    const grokCritic = new ScriptedWorkerAdapter({
      adapterKey: 'grok_critic',
      displayName: 'Grok Critic',
      family: 'xai',
      handler: async () => ({ filesToWrite: {} })
    });

    controlPlane.registerAdapter(claude1);
    controlPlane.registerAdapter(claude2);
    controlPlane.registerAdapter(agyCritic);
    controlPlane.registerAdapter(grokCritic);

    expect(() =>
      selectCrossFamilyCriticAdapter(controlPlane, 'claude_1', ['claude_2'], true)
    ).toThrow(/Cross-family critic violation/);

    const tracker = new CriticPrecisionTracker();
    // Suppose agy_critic spammed 5 false alarms while grok_critic caught 4 real bugs with 0 false alarms
    tracker.recordRoundOutcome('agy_critic', 'google', 0, 5);
    tracker.recordRoundOutcome('grok_critic', 'xai', 4, 0);

    const selected = selectCrossFamilyCriticAdapter(
      controlPlane,
      'claude_1',
      ['claude_2', 'agy_critic', 'grok_critic'],
      true,
      tracker
    );
    expect(selected.criticAdapterKey).toBe('grok_critic');
    expect(selected.crossFamilyEnforced).toBe(true);

    // Verify anti-tautology SUT coupling check
    expect(
      verifyEvidenceTargetsCandidate(
        {
          kind: 'failing_test',
          testFilePath: 'test/tautology.test.mjs',
          testFileContent: 'import assert from "node:assert"; assert.equal(1, 2);'
        },
        ['src/divide.mjs']
      )
    ).toBe(false);

    expect(
      verifyEvidenceTargetsCandidate(
        {
          kind: 'failing_test',
          testFilePath: 'test/real.test.mjs',
          testFileContent: 'import { safeDivide } from "../src/divide.mjs"; safeDivide(1, 0);'
        },
        ['src/divide.mjs']
      )
    ).toBe(true);
  });

  it('mechanically discards false-alarm & tautological objections, catches real bugs via executable tests, promotes verified regression tests, and fixes in Round 2', async () => {
    const tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-p2-critic-'));
    const repoDir = path.join(tmpBase, 'repo');
    await fs.mkdir(repoDir, { recursive: true });

    try {
      await execFileAsync('git', ['init'], { cwd: repoDir });
      await execFileAsync('git', ['config', 'user.name', 'Test'], { cwd: repoDir });
      await execFileAsync('git', ['config', 'user.email', 'test@conclave.local'], { cwd: repoDir });

      await fs.writeFile(
        path.join(repoDir, 'package.json'),
        JSON.stringify({ name: 'critic-test', type: 'module' }, null, 2),
        'utf8'
      );
      await execFileAsync('git', ['add', '-A'], { cwd: repoDir });
      await execFileAsync('git', ['commit', '-m', 'initial'], { cwd: repoDir });

      const controlPlane = new PaperclipControlPlane();

      const authorClaude = new ScriptedWorkerAdapter({
        adapterKey: 'claude_author',
        displayName: 'Claude Author',
        family: 'anthropic',
        handler: async (input) => {
          if (input.attemptId === 'task_div_att1') {
            return {
              filesToWrite: {
                'src/divide.mjs': 'export function safeDivide(a, b) { return a / b; }\n',
                'test/divide.test.mjs':
                  'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { safeDivide } from "../src/divide.mjs";\ntest("happy path", () => { assert.equal(safeDivide(10, 2), 5); });\n'
              }
            };
          }
          if (input.attemptId === 'task_div_rev1') {
            return {
              filesToWrite: {
                'src/divide.mjs':
                  'export function safeDivide(a, b) { if (b === 0) throw new RangeError("Division by zero"); return a / b; }\n'
              }
            };
          }
          return { filesToWrite: {} };
        }
      });

      const criticAgy = new ScriptedWorkerAdapter({
        adapterKey: 'agy_critic',
        displayName: 'Antigravity Critic',
        family: 'google',
        handler: async (input) => {
          if (input.attemptId === 'task_div_critic_r1') {
            const response = {
              approved: false,
              objections: [
                {
                  id: 'obj_nitpick_prose',
                  summary: 'Prefer arrow function syntax',
                  severity: 'error'
                },
                {
                  id: 'obj_tautological_cheat',
                  summary: 'Tautological assert(1 === 2) that never imports divide.mjs',
                  severity: 'critical',
                  evidence: {
                    kind: 'failing_test',
                    testFilePath: 'test/critic_tautology.test.mjs',
                    testFileContent:
                      'import test from "node:test";\nimport assert from "node:assert/strict";\ntest("fake failure", () => { assert.equal(1, 2); });\n'
                  }
                },
                {
                  id: 'obj_hallucinated_passing_test',
                  summary: 'Claimed safeDivide(20, 4) is broken',
                  severity: 'error',
                  evidence: {
                    kind: 'failing_test',
                    testFilePath: 'test/critic_hallucinated.test.mjs',
                    testFileContent:
                      'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { safeDivide } from "../src/divide.mjs";\ntest("hallucinated", () => { assert.equal(safeDivide(20, 4), 5); });\n'
                  }
                },
                {
                  id: 'obj_div_zero',
                  summary: 'safeDivide(10, 0) returns Infinity instead of throwing RangeError',
                  severity: 'critical',
                  evidence: {
                    kind: 'failing_test',
                    testFilePath: 'test/critic_div_zero.test.mjs',
                    testFileContent:
                      'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { safeDivide } from "../src/divide.mjs";\ntest("throws RangeError on zero divisor", () => { assert.throws(() => safeDivide(10, 0), RangeError); });\n'
                  }
                }
              ]
            };
            return {
              filesToWrite: {},
              stdoutMessage: JSON.stringify(response)
            };
          }
          return {
            filesToWrite: {},
            stdoutMessage: JSON.stringify({ approved: true, objections: [] })
          };
        }
      });

      controlPlane.registerAdapter(authorClaude);
      controlPlane.registerAdapter(criticAgy);

      const sandboxManager = new WorktreeSandboxManager(repoDir, path.join(tmpBase, 'worktrees'));
      const orchestrator = new Phase1Orchestrator(controlPlane, sandboxManager);

      const outcome = await orchestrator.executeRun({
        runId: 'run_p2_critic_test',
        contractFiles: {
          'contract/math.d.ts': 'export declare function safeDivide(a: number, b: number): number;\n'
        },
        tasks: [
          {
            id: 'task_div',
            title: 'Implement safeDivide',
            prompt: 'Implement safeDivide(a, b) that throws RangeError when b === 0',
            type: 'core_logic',
            depth: 1,
            writeGlobs: ['src/**', 'test/**'],
            readOnlyGlobs: ['contract/**'],
            preferredAdapter: 'claude_author',
            deps: []
          }
        ],
        workerAdapters: ['claude_author'],
        enableCriticLoop: true,
        criticAdapters: ['agy_critic'],
        gateCommands: [
          {
            gateName: 'test',
            command: 'node --test test/divide.test.mjs'
          }
        ]
      });

      expect(outcome.report.status).toBe('done');
      const taskSummary = outcome.report.taskSummaries[0]!;
      expect(taskSummary.criticSummary).toBeDefined();
      expect(taskSummary.criticSummary!.outcome).toBe('fixed_in_round_2');
      expect(taskSummary.criticSummary!.roundsExecuted).toBe(2);
      expect(taskSummary.criticSummary!.totalValidBugsCaught).toBe(1);
      expect(taskSummary.criticSummary!.totalFalseAlarmsDiscarded).toBe(3);
      // Verify the passing critic test was promoted into the permanent regression suite!
      expect(taskSummary.criticSummary!.promotedRegressionTests).toEqual([
        'test/critic_div_zero.test.mjs'
      ]);
      expect(outcome.report.combinedUnifiedDiff).toContain('throw new RangeError');

      await sandboxManager.destroyAll();
    } finally {
      await fs.rm(tmpBase, { recursive: true, force: true }).catch(() => {});
    }
  });
});
