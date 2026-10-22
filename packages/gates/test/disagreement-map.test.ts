import { describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { ScriptedWorkerAdapter } from '@conclave/adapters';
import { BudgetLedger, HashChainedAuditLog, type TaskNode } from '@conclave/core';
import { PaperclipControlPlane } from '@conclave/paperclip-bridge';
import { WorktreeSandboxManager } from '@conclave/sandbox';
import {
  canonicalizeExecutionValue,
  computeInputComplexityScore,
  DeterministicGateRunner,
  DisagreementMapEngine,
  synthesizeInputsFromContract,
  verifyDomainSuitabilityForDisagreementMap
} from '../src/index.js';

const execFileAsync = promisify(execFile);

describe('@conclave/gates — Phase 3 Disagreement Map: N-Version Differential Testing (ADR-0013)', () => {
  it('canonicalizes key order, -0, IEEE-754 floats, volatile fields, and exception classes to prevent false divergence', () => {
    const outA = canonicalizeExecutionValue({
      kind: 'return',
      value: { b: 0.1 + 0.2, a: -0, timestamp: 111 }
    });
    const outB = canonicalizeExecutionValue({
      kind: 'return',
      value: { a: 0, b: 0.3, timestamp: 999 }
    });
    expect(outA.equivalenceKey).toBe(outB.equivalenceKey);

    // Different error prose with same error class name should match by default
    const errA = canonicalizeExecutionValue({
      kind: 'throw',
      errorName: 'RangeError',
      message: 'Division by zero is not allowed'
    });
    const errB = canonicalizeExecutionValue({
      kind: 'throw',
      errorName: 'RangeError',
      message: 'Cannot divide by 0'
    });
    expect(errA.equivalenceKey).toBe(errB.equivalenceKey);
  });

  it('rejects UI aesthetic tasks from Disagreement Map execution', () => {
    const uiTask: TaskNode = {
      id: 'task_ui_hero',
      title: 'Style hero section',
      prompt: 'Make hero gradient',
      type: 'ui',
      depth: 1,
      writeGlobs: ['src/ui/**'],
      readOnlyGlobs: [],
      deps: []
    };
    expect(() => verifyDomainSuitabilityForDisagreementMap(uiTask)).toThrow(
      /forbidden on UI aesthetic tasks/
    );
  });

  it('automatically synthesizes boundary + seeded property-fuzz inputs from .d.ts contracts and ranks minimal counterexamples first', () => {
    const synthesized = synthesizeInputsFromContract(
      {
        'contract/calc.d.ts': 'export declare function computeFee(amount: number, tier: string): number;\n'
      },
      'computeFee',
      42
    );
    expect(synthesized.length).toBeGreaterThanOrEqual(10);
    for (const item of synthesized) {
      expect(item.args).toHaveLength(2);
      expect(typeof item.args[0]).toBe('number');
      expect(typeof item.args[1]).toBe('string');
    }

    // Minimal complexity score prefers simpler counterexamples (e.g. [0] over [[1000, -999, "long_string"]])
    const smallScore = computeInputComplexityScore([0]);
    const largeScore = computeInputComplexityScore([[1000, -999, 'long_string_payload']]);
    expect(smallScore).toBeLessThan(largeScore);
  });

  it('detects divergence across 4 model families and selects a 1-of-4 minority-correct voter via Tiebreaker adjudication', async () => {
    const tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-dmap-test-'));
    const repoDir = path.join(tmpBase, 'repo');
    await fs.mkdir(repoDir, { recursive: true });

    try {
      await execFileAsync('git', ['init'], { cwd: repoDir });
      await execFileAsync('git', ['config', 'user.name', 'Test'], { cwd: repoDir });
      await execFileAsync('git', ['config', 'user.email', 'test@conclave.local'], { cwd: repoDir });
      await fs.writeFile(
        path.join(repoDir, 'package.json'),
        JSON.stringify({ name: 'dmap-test', type: 'module' }, null, 2),
        'utf8'
      );
      await execFileAsync('git', ['add', '-A'], { cwd: repoDir });
      await execFileAsync('git', ['commit', '-m', 'init'], { cwd: repoDir });

      const controlPlane = new PaperclipControlPlane();

      // Scenario: "Majority Can Be Wrong"
      // 3 voters (Claude, Codex, Muse) use `Math.round(x)` (half-to- +Infinity: 2.5 -> 3, 3.5 -> 4),
      // while 1 minority voter (Grok Build) correctly implements Banker's Rounding (round half to even: 2.5 -> 2, 3.5 -> 4)!
      const buggyHalfUpCode =
        'export function bankersRound(x) { return Math.round(x); }\n';
      const correctBankersCode = [
        'export function bankersRound(x) {',
        '  const floor = Math.floor(x);',
        '  const diff = x - floor;',
        '  if (Math.abs(diff - 0.5) < 1e-9) {',
        '    return floor % 2 === 0 ? floor : floor + 1;',
        '  }',
        '  return Math.round(x);',
        '}'
      ].join('\n');

      for (const [key, family, code] of [
        ['claude_voter', 'anthropic', buggyHalfUpCode],
        ['codex_voter', 'openai', buggyHalfUpCode],
        ['muse_voter', 'meta', buggyHalfUpCode],
        ['grok_voter', 'xai', correctBankersCode]
      ] as const) {
        controlPlane.registerAdapter(
          new ScriptedWorkerAdapter({
            adapterKey: key,
            displayName: key,
            family,
            handler: async () => ({
              filesToWrite: { 'src/round.mjs': code },
              inputTokens: 1000,
              outputTokens: 400
            })
          })
        );
      }

      // Tiebreaker (Google family) inspects the divergence on input 2.5 (3 vs 2) and selects grok_voter!
      controlPlane.registerAdapter(
        new ScriptedWorkerAdapter({
          adapterKey: 'agy_tiebreaker',
          displayName: 'Antigravity Tiebreaker',
          family: 'google',
          handler: async () => ({
            filesToWrite: {},
            stdoutMessage: JSON.stringify({
              winningAdapterKey: 'grok_voter',
              reasoning:
                'Contract specifies IEEE-754 round-half-to-even (Bankers rounding): 2.5 must round to 2 (even), whereas majority returned 3.',
              verificationAssertionScript:
                'import assert from "node:assert/strict"; import { bankersRound } from "./src/round.mjs"; assert.equal(bankersRound(2.5), 2); assert.equal(bankersRound(3.5), 4);'
            }),
            inputTokens: 1200,
            outputTokens: 350
          })
        })
      );

      const sandboxManager = new WorktreeSandboxManager(repoDir, path.join(tmpBase, 'worktrees'));
      const baseSha = await sandboxManager.initialize();
      const gateRunner = new DeterministicGateRunner();
      const auditLog = new HashChainedAuditLog();
      const engine = new DisagreementMapEngine(controlPlane, sandboxManager, gateRunner, auditLog);

      const budget = new BudgetLedger();
      budget.createRootBudget('run_dmap_1', {
        maxTokens: 100_000,
        maxCostUsd: 2.0,
        maxWallClockMs: 60_000,
        maxDepth: 3,
        maxFanout: 4
      });

      const outcome = await engine.executeDisagreementMap({
        runId: 'run_dmap_1',
        task: {
          id: 'task_round',
          title: 'Implement IEEE-754 Bankers Rounding',
          prompt: 'Implement bankersRound(x) using round-half-to-even',
          type: 'core_logic',
          depth: 1,
          writeGlobs: ['src/**'],
          readOnlyGlobs: ['contract/**'],
          deps: []
        },
        voterAdapterKeys: ['claude_voter', 'codex_voter', 'muse_voter', 'grok_voter'],
        tiebreakerAdapterKey: 'agy_tiebreaker',
        contractFiles: {
          'contract/round.d.ts': 'export declare function bankersRound(x: number): number;\n'
        },
        gateCommands: [],
        baseRef: baseSha,
        targetModuleRelPath: 'src/round.mjs',
        targetExportName: 'bankersRound',
        customInputs: [
          { description: 'integer 2', args: [2] },
          { description: 'half-way 3.5 (even is 4)', args: [3.5] },
          { description: 'half-way 2.5 (even is 2)', args: [2.5] }
        ],
        budgetLedger: budget
      });

      expect(outcome.report.voterCount).toBe(4);
      expect(outcome.report.divergentInputCount).toBe(1);
      expect(outcome.report.minimalDivergentInputArgsJson).toBe('[2.5]');
      expect(outcome.report.confidenceLabel).toBe('TIEBREAKER_RESOLVED_DIVERGENCE');
      expect(outcome.report.winningAdapterKey).toBe('grok_voter');
      expect(outcome.report.winningWasMinorityVoter).toBe(true);

      await sandboxManager.destroyAll();
    } finally {
      await fs.rm(tmpBase, { recursive: true, force: true }).catch(() => {});
    }
  });

  it('supports Tiebreaker Hybrid Patch Synthesis when all voters have partial bugs on disjoint inputs', async () => {
    const tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-dmap-synth-'));
    const repoDir = path.join(tmpBase, 'repo');
    await fs.mkdir(repoDir, { recursive: true });

    try {
      await execFileAsync('git', ['init'], { cwd: repoDir });
      await execFileAsync('git', ['config', 'user.name', 'Test'], { cwd: repoDir });
      await execFileAsync('git', ['config', 'user.email', 'test@conclave.local'], { cwd: repoDir });
      await fs.writeFile(
        path.join(repoDir, 'package.json'),
        JSON.stringify({ name: 'dmap-synth', type: 'module' }, null, 2),
        'utf8'
      );
      await execFileAsync('git', ['add', '-A'], { cwd: repoDir });
      await execFileAsync('git', ['commit', '-m', 'init'], { cwd: repoDir });

      const controlPlane = new PaperclipControlPlane();

      // Voter A handles negative numbers properly but forgets upper clamp > 100
      // Voter B handles upper clamp > 100 properly but forgets negative numbers
      // Voter C forgets both
      controlPlane.registerAdapter(
        new ScriptedWorkerAdapter({
          adapterKey: 'claude_voter',
          displayName: 'Claude Voter',
          family: 'anthropic',
          handler: async () => ({
            filesToWrite: {
              'src/clamp.mjs': 'export function clampPct(x) { return x < 0 ? 0 : x; }\n'
            }
          })
        })
      );
      controlPlane.registerAdapter(
        new ScriptedWorkerAdapter({
          adapterKey: 'codex_voter',
          displayName: 'Codex Voter',
          family: 'openai',
          handler: async () => ({
            filesToWrite: {
              'src/clamp.mjs': 'export function clampPct(x) { return x > 100 ? 100 : x; }\n'
            }
          })
        })
      );
      controlPlane.registerAdapter(
        new ScriptedWorkerAdapter({
          adapterKey: 'grok_voter',
          displayName: 'Grok Voter',
          family: 'xai',
          handler: async () => ({
            filesToWrite: {
              'src/clamp.mjs': 'export function clampPct(x) { return x; }\n'
            }
          })
        })
      );

      // Tiebreaker synthesizes a hybrid patch combining both bounds and verifies it!
      controlPlane.registerAdapter(
        new ScriptedWorkerAdapter({
          adapterKey: 'agy_tiebreaker',
          displayName: 'Antigravity Tiebreaker',
          family: 'google',
          handler: async () => ({
            filesToWrite: {},
            stdoutMessage: JSON.stringify({
              winningAdapterKey: 'TIEBREAKER_SYNTHESIZED',
              reasoning:
                'claude_voter clamped lower bound (<0) while codex_voter clamped upper bound (>100); synthesized combined clamp [0, 100].',
              synthesizedPatchFiles: {
                'src/clamp.mjs':
                  'export function clampPct(x) { return Math.min(100, Math.max(0, x)); }\n'
              },
              verificationAssertionScript:
                'import assert from "node:assert/strict"; import { clampPct } from "./src/clamp.mjs"; assert.equal(clampPct(-5), 0); assert.equal(clampPct(150), 100); assert.equal(clampPct(42), 42);'
            })
          })
        })
      );

      const sandboxManager = new WorktreeSandboxManager(repoDir, path.join(tmpBase, 'worktrees'));
      const baseSha = await sandboxManager.initialize();
      const engine = new DisagreementMapEngine(
        controlPlane,
        sandboxManager,
        new DeterministicGateRunner(),
        new HashChainedAuditLog()
      );
      const budget = new BudgetLedger();
      budget.createRootBudget('run_dmap_synth', {
        maxTokens: 100_000,
        maxCostUsd: 2.0,
        maxWallClockMs: 60_000,
        maxDepth: 3,
        maxFanout: 4
      });

      const outcome = await engine.executeDisagreementMap({
        runId: 'run_dmap_synth',
        task: {
          id: 'task_clamp',
          title: 'Clamp percentage to [0, 100]',
          prompt: 'Implement clampPct(x)',
          type: 'core_logic',
          depth: 1,
          writeGlobs: ['src/**'],
          readOnlyGlobs: ['contract/**'],
          deps: []
        },
        voterAdapterKeys: ['claude_voter', 'codex_voter', 'grok_voter'],
        tiebreakerAdapterKey: 'agy_tiebreaker',
        contractFiles: {
          'contract/clamp.d.ts': 'export declare function clampPct(x: number): number;\n'
        },
        gateCommands: [],
        baseRef: baseSha,
        targetModuleRelPath: 'src/clamp.mjs',
        targetExportName: 'clampPct',
        customInputs: [
          { description: 'neg', args: [-5] },
          { description: 'over', args: [150] }
        ],
        budgetLedger: budget
      });

      expect(outcome.report.confidenceLabel).toBe('TIEBREAKER_RESOLVED_DIVERGENCE');
      expect(outcome.report.tiebreakerSynthesizedFix).toBe(true);
      expect(outcome.report.winningAdapterKey).toBe('agy_tiebreaker');
      expect(outcome.winningUnifiedDiff).toContain('Math.min(100, Math.max(0, x))');

      await sandboxManager.destroyAll();
    } finally {
      await fs.rm(tmpBase, { recursive: true, force: true }).catch(() => {});
    }
  });
});
