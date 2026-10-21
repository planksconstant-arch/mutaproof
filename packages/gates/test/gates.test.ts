import { describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { ScriptedWorkerAdapter } from '@conclave/adapters';
import { PaperclipControlPlane } from '@conclave/paperclip-bridge';
import { WorktreeSandboxManager } from '@conclave/sandbox';
import { DeterministicGateRunner, Phase1Orchestrator } from '../src/index.js';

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
