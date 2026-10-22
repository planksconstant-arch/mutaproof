import { describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { WorktreeSandboxManager } from '../src/index.js';

const execFileAsync = promisify(execFile);

describe('@conclave/sandbox — Hermetic Git Worktrees, Ephemeral DB & Container Protection', () => {
  it('creates isolated worktrees, disables git hooks, locks nested contract/** read-only, provisions ephemeral DB without polluting git diff, and builds hardened Docker args', async () => {
    const tmpBase = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-sandbox-test-'));
    const repoDir = path.join(tmpBase, 'repo');
    await fs.mkdir(repoDir, { recursive: true });

    try {
      await execFileAsync('git', ['init'], { cwd: repoDir });
      await execFileAsync('git', ['config', 'user.name', 'Test'], { cwd: repoDir });
      await execFileAsync('git', ['config', 'user.email', 'test@conclave.local'], { cwd: repoDir });

      await fs.writeFile(path.join(repoDir, 'README.md'), '# Test Repo\n', 'utf8');
      await execFileAsync('git', ['add', '-A'], { cwd: repoDir });
      await execFileAsync('git', ['commit', '-m', 'init'], { cwd: repoDir });

      // Plant a malicious post-commit hook in .git/hooks to prove Conclave disables it
      const hookMarker = path.join(tmpBase, 'hook-pwned.txt');
      const hookPath = path.join(repoDir, '.git', 'hooks', 'post-commit');
      await fs.writeFile(hookPath, `#!/bin/sh\necho pwned > "${hookMarker.replace(/\\/g, '/')}"\n`, {
        mode: 0o755
      });

      const manager = new WorktreeSandboxManager(repoDir, path.join(tmpBase, 'worktrees'));
      const baseSha = await manager.initialize();

      const contractCommit = await manager.commitContractFiles('run_1', baseSha, {
        'contract/types.ts': 'export interface User { id: string; }\n',
        'contract/nested/schema.json': '{"type":"object"}\n'
      });

      const wt1 = await manager.createWorkerWorktree(
        'run_1',
        'task_a',
        'att_1',
        contractCommit.contractSha
      );
      const wt2 = await manager.createWorkerWorktree(
        'run_1',
        'task_b',
        'att_1',
        contractCommit.contractSha
      );

      // Verify distinct port ranges & ephemeral DB URLs allocated
      expect(wt1.allocatedPortRange[0]).not.toBe(wt2.allocatedPortRange[0]);
      expect(wt1.ephemeralDbUrl).toMatch(/^sqlite:\/\//);
      expect(wt1.ephemeralDbPath).not.toBe(wt2.ephemeralDbPath);

      // Verify hardened Docker sandbox arguments
      const dockerArgs = manager.buildDockerSandboxArgs(wt1);
      expect(dockerArgs).toContain('--network=none');
      expect(dockerArgs).toContain('--security-opt=no-new-privileges');
      expect(dockerArgs.some((a) => a.endsWith(':/workspace/contract:ro'))).toBe(true);

      // Write non-overlapping files concurrently in both worktrees
      await fs.mkdir(path.join(wt1.worktreePath, 'src'), { recursive: true });
      await fs.writeFile(path.join(wt1.worktreePath, 'src', 'a.ts'), 'export const a = 1;\n', 'utf8');

      await fs.mkdir(path.join(wt2.worktreePath, 'src'), { recursive: true });
      await fs.writeFile(path.join(wt2.worktreePath, 'src', 'b.ts'), 'export const b = 2;\n', 'utf8');

      // Verify ephemeral DB does NOT pollute inspectWorktreeChanges
      const diff1 = await manager.inspectWorktreeChanges(wt1, contractCommit.contractSha);
      expect(diff1.filesTouched).toEqual(['src/a.ts']);

      await manager.commitWorkerAttempt(wt1, 'feat: add a.ts');
      await manager.commitWorkerAttempt(wt2, 'feat: add b.ts');

      // Verify the planted git hook NEVER ran
      const hookRan = await fs
        .stat(hookMarker)
        .then(() => true)
        .catch(() => false);
      expect(hookRan).toBe(false);

      // Integrate both branches in DAG order
      const integrated = await manager.integrateBranches('run_1', contractCommit.contractSha, [
        wt1.branchName,
        wt2.branchName
      ]);

      expect(integrated.combinedUnifiedDiff).toContain('export const a = 1;');
      expect(integrated.combinedUnifiedDiff).toContain('export const b = 2;');

      await manager.destroyAll();
    } finally {
      await fs.rm(tmpBase, { recursive: true, force: true }).catch(() => {});
    }
  });
});
