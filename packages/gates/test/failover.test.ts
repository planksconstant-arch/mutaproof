import { describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { ScriptedWorkerAdapter } from '@conclave/adapters';
import { BudgetLedger, HashChainedAuditLog, LearnedRouter } from '@conclave/core';
import { PaperclipControlPlane } from '@conclave/paperclip-bridge';
import { WorktreeSandboxManager } from '@conclave/sandbox';
import {
  DeterministicGateRunner,
  FailoverOrchestrator,
  verifyPreservedFileSyntax,
  verifyZeroRawTranscriptLeakage
} from '../src/index.js';

const execFileAsync = promisify(execFile);

describe('@conclave/gates — Phase 4 SOTA Zero-Transcript Task-Boundary Failover (ADR-0009 & ADR-0015)', () => {
  it('preserves intact partial worktree files on 429 rate-limit, quarantines & rolls back torn mid-write syntax errors, scrubs rogue out-of-bounds files, and completes with zero transcript leakage', async () => {
    const tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-p4-failover-'));
    const repoDir = path.join(tmpBase, 'repo');
    await fs.mkdir(repoDir, { recursive: true });

    try {
      await execFileAsync('git', ['init'], { cwd: repoDir });
      await execFileAsync('git', ['config', 'user.name', 'Test'], { cwd: repoDir });
      await execFileAsync('git', ['config', 'user.email', 'test@conclave.local'], { cwd: repoDir });
      await fs.writeFile(
        path.join(repoDir, 'package.json'),
        JSON.stringify({ name: 'failover-test', type: 'module' }, null, 2),
        'utf8'
      );
      await execFileAsync('git', ['add', '-A'], { cwd: repoDir });
      await execFileAsync('git', ['commit', '-m', 'init'], { cwd: repoDir });

      const controlPlane = new PaperclipControlPlane();
      const router = new LearnedRouter();

      const rawSecretClaudeTranscript =
        'RAW_CLAUDE_CHAIN_OF_THOUGHT_TRANSCRIPT_DO_NOT_LEAK_TO_BACKUP_MODEL_998877';

      // Primary worker (claude_local) writes:
      // 1) src/part1.mjs (100% syntactically intact)
      // 2) src/part2.mjs (truncated mid-write with broken syntax when HTTP 429 hits!)
      // 3) rogue/out_of_bounds.txt (outside writeGlobs)
      const claudeAdapter = new ScriptedWorkerAdapter({
        adapterKey: 'claude_local',
        displayName: 'Claude Primary',
        family: 'anthropic',
        handler: async () => ({
          filesToWrite: {
            'src/part1.mjs': 'export function stepOne(x) { return x * 2; }\n',
            'src/part2.mjs': 'export function pipeline(x) { return stepOne(x) + /* TRUNCATED BY 429',
            'rogue/out_of_bounds.txt': 'should be scrubbed before handoff\n'
          },
          exitCode: 429,
          stdoutMessage: rawSecretClaudeTranscript,
          stderrMessage: 'HTTP 429 Too Many Requests (Retry-After: 60)',
          inputTokens: 900,
          outputTokens: 300
        })
      });

      // Backup worker (codex_local) receives the compact SemanticHandoffNote, verifies src/part1.mjs is preserved
      // AND verifies that the broken torn file src/part2.mjs was automatically rolled back before handoff!
      let backupReceivedPrompt = '';
      const codexAdapter = new ScriptedWorkerAdapter({
        adapterKey: 'codex_local',
        displayName: 'Codex Backup',
        family: 'openai',
        handler: async (input) => {
          backupReceivedPrompt = input.prompt;
          const part1Exists = await fs
            .stat(path.join(input.workingDirectory, 'src/part1.mjs'))
            .then(() => true)
            .catch(() => false);
          if (!part1Exists) {
            throw new Error('Lost work! Intact src/part1.mjs was not preserved in worktree');
          }
          const tornExists = await fs
            .stat(path.join(input.workingDirectory, 'src/part2.mjs'))
            .then(() => true)
            .catch(() => false);
          if (tornExists) {
            throw new Error('Torn file src/part2.mjs was not quarantined/rolled back before handoff');
          }
          return {
            filesToWrite: {
              'src/part2.mjs':
                'import { stepOne } from "./part1.mjs";\nexport function pipeline(x) { return stepOne(x) + 10; }\n',
              'test/pipeline.test.mjs':
                'import test from "node:test";\nimport assert from "node:assert/strict";\nimport { pipeline } from "../src/part2.mjs";\ntest("pipeline preserves stepOne", () => { assert.equal(pipeline(5), 20); });\n'
            },
            inputTokens: 1100,
            outputTokens: 450
          };
        }
      });

      controlPlane.registerAdapter(claudeAdapter);
      controlPlane.registerAdapter(codexAdapter);
      router.registerAdapter({ adapterKey: 'claude_local', family: 'anthropic' });
      router.registerAdapter({ adapterKey: 'codex_local', family: 'openai' });

      const claudeBucketBefore = { ...router.getOrCreateBucket('claude_local', 'core_logic') };

      const sandboxManager = new WorktreeSandboxManager(repoDir, path.join(tmpBase, 'worktrees'));
      const baseSha = await sandboxManager.initialize();
      const contractCommit = await sandboxManager.commitContractFiles('run_fo_1', baseSha, {
        'contract/pipeline.d.ts':
          'export declare function stepOne(x: number): number;\nexport declare function pipeline(x: number): number;\n'
      });

      const wtHandle = await sandboxManager.createWorkerWorktree(
        'run_fo_1',
        'task_pipe',
        'att_pipe',
        contractCommit.contractSha
      );

      const budget = new BudgetLedger();
      budget.createRootBudget('run_fo_1', {
        maxTokens: 100_000,
        maxCostUsd: 2.0,
        maxWallClockMs: 60_000,
        maxDepth: 3,
        maxFanout: 4
      });

      const orchestrator = new FailoverOrchestrator(
        controlPlane,
        sandboxManager,
        new DeterministicGateRunner(),
        new HashChainedAuditLog()
      );

      const outcome = await orchestrator.executeTaskWithFailover({
        runId: 'run_fo_1',
        task: {
          id: 'task_pipe',
          title: 'Implement two-stage pipeline',
          prompt: 'Implement src/part1.mjs and src/part2.mjs plus test/pipeline.test.mjs',
          type: 'core_logic',
          depth: 1,
          writeGlobs: ['src/**', 'test/**'],
          readOnlyGlobs: ['contract/**'],
          deps: []
        },
        candidateAdapterKeys: ['claude_local', 'codex_local'],
        contractCommitSha: contractCommit.contractSha,
        contractFiles: {
          'contract/pipeline.d.ts':
            'export declare function stepOne(x: number): number;\nexport declare function pipeline(x: number): number;\n'
        },
        gateCommands: [
          {
            gateName: 'test',
            command: 'node --test test/pipeline.test.mjs'
          }
        ],
        worktreeHandle: wtHandle,
        router,
        budgetLedger: budget,
        nowEpochMs: 10_000
      });

      expect(outcome.succeeded).toBe(true);
      expect(outcome.failoverOccurred).toBe(true);
      expect(outcome.hopCount).toBe(2);
      expect(outcome.initialAdapterKey).toBe('claude_local');
      expect(outcome.finalAdapterKey).toBe('codex_local');
      expect(outcome.zeroLostWorkVerified).toBe(true);
      expect(outcome.zeroTranscriptLeakageVerified).toBe(true);
      expect(outcome.preservedFilesFromInterruptedHops).toEqual(['src/part1.mjs']);
      expect(outcome.tornWriteFilesQuarantined).toEqual(['src/part2.mjs']);
      expect(outcome.finalFilesTouched).toEqual([
        'src/part1.mjs',
        'src/part2.mjs',
        'test/pipeline.test.mjs'
      ]);

      // Verify SemanticHandoffNote properties and zero transcript leakage
      const note = outcome.handoffNotes[0]!;
      expect(note.rawTranscriptIncluded).toBe(false);
      expect(note.tornWriteFilesRolledBack).toEqual(['src/part2.mjs']);
      expect(note.estimatedTokenCount).toBeLessThan(1000);
      expect(backupReceivedPrompt).not.toContain(rawSecretClaudeTranscript);
      expect(
        verifyZeroRawTranscriptLeakage(backupReceivedPrompt, note, rawSecretClaudeTranscript).valid
      ).toBe(true);

      // Verify syntax check helper directly on intact vs torn file
      const intactCheck = await verifyPreservedFileSyntax(wtHandle.worktreePath, 'src/part1.mjs');
      expect(intactCheck.intact).toBe(true);

      // Verify Causal-Blame Attribution: claude_local's quality Beta posterior was NOT penalized for the 429!
      const claudeBucketAfter = router.getOrCreateBucket('claude_local', 'core_logic');
      expect(claudeBucketAfter.beta).toBe(claudeBucketBefore.beta);
      expect(router.getQuotaState('claude_local').cooldownUntilEpochMs).toBeGreaterThan(10_000);

      await sandboxManager.destroyAll();
    } finally {
      await fs.rm(tmpBase, { recursive: true, force: true }).catch(() => {});
    }
  });
});
