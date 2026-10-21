import { describe, expect, it } from 'vitest';
import { ScriptedWorkerAdapter } from '@conclave/adapters';
import { PaperclipControlPlane } from '../src/index.js';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs/promises';

describe('@conclave/paperclip-bridge — Paperclip Adapter & Control Plane Integration', () => {
  it('registers a Conclave ProviderAdapter as a Paperclip ServerAdapterModule and tracks org chart & issue spend', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-pc-test-'));
    try {
      const controlPlane = new PaperclipControlPlane();
      const workerAdapter = new ScriptedWorkerAdapter({
        adapterKey: 'claude_local',
        displayName: 'Claude Code Local',
        family: 'anthropic',
        handler: async () => ({
          filesToWrite: { 'src/hello.ts': 'export const x = 1;\n' },
          inputTokens: 1000,
          outputTokens: 500,
          stdoutMessage: 'Completed with token sk-ant-secret1234567890abcdef'
        })
      });

      const serverMod = controlPlane.registerAdapter(workerAdapter);
      expect(serverMod.typeKey).toBe('claude_local');

      const diag = await serverMod.test();
      expect(diag.ok).toBe(true);

      controlPlane.registerOrgAgent({
        id: 'agent_worker_1',
        companyId: 'comp_conclave',
        name: 'Worker 1 (Claude)',
        role: 'worker',
        adapterType: 'claude_local',
        adapterConfig: {},
        monthlyBudgetUsd: 50,
        spentUsd: 0
      });

      const issue = controlPlane.createIssue({
        id: 'iss_1',
        companyId: 'comp_conclave',
        title: 'Build hello.ts',
        description: 'Write export const x = 1',
        assignedAgentId: 'agent_worker_1',
        status: 'in_progress'
      });

      const logs: string[] = [];
      let capturedMetaCost = 0;

      const execRes = await serverMod.execute({
        runId: 'run_test_1',
        agent: controlPlane.getOrgAgent('agent_worker_1')!,
        runtime: {
          sessionId: 'att_1',
          issueId: issue.id,
          workingDirectory: tmpDir,
          prompt: 'Write hello.ts'
        },
        config: {},
        context: {},
        onLog: async (_stream, chunk) => {
          logs.push(chunk);
        },
        onMeta: async (meta) => {
          capturedMetaCost = meta.costUsd;
        }
      });

      expect(execRes.status).toBe('success');
      expect(execRes.filesTouched).toEqual(['src/hello.ts']);
      // Verify secret redaction in stdout
      expect(execRes.stdout).toContain('[REDACTED_SECRET]');
      expect(capturedMetaCost).toBeGreaterThan(0);

      controlPlane.updateIssueStatus('iss_1', 'done', execRes.costUsd);
      expect(controlPlane.getOrgAgent('agent_worker_1')!.spentUsd).toBeCloseTo(execRes.costUsd, 6);
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });
});
