/**
 * @conclave/sandbox — Hermetic Git Worktree & Sandbox Manager
 * Implements ADR-0005 and ADR-0006:
 * - Creates isolated git worktrees per attempt on branch `conclave/<run>/<task>/<attempt>`
 * - Disables git hooks (`core.hooksPath` pointing to an empty directory)
 * - Mounts/marks `contract/` files read-only inside worker worktrees
 * - Computes mechanical file diffs and merges accepted worker branches in topological DAG order
 */

import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { normalizePath } from '@conclave/core';

const execFileAsync = promisify(execFile);

export interface WorktreeHandle {
  runId: string;
  taskId: string;
  attemptId: string;
  branchName: string;
  worktreePath: string;
  allocatedPortRange: [number, number];
}

export class WorktreeSandboxManager {
  private readonly repoPath: string;
  private readonly worktreesRootDir: string;
  private readonly emptyHooksDir: string;
  private nextPortBase = 41000;

  public constructor(repoPath: string, worktreesRootDir?: string) {
    this.repoPath = path.resolve(repoPath);
    this.worktreesRootDir =
      worktreesRootDir ?? path.join(path.dirname(this.repoPath), `.conclave-worktrees-${path.basename(this.repoPath)}`);
    this.emptyHooksDir = path.join(this.worktreesRootDir, '.empty-git-hooks');
  }

  public async initialize(): Promise<string> {
    await fs.mkdir(this.worktreesRootDir, { recursive: true });
    await fs.mkdir(this.emptyHooksDir, { recursive: true });

    // Disable git hooks across the repository so untrusted repo hooks never execute
    await this.git(this.repoPath, ['config', 'core.hooksPath', this.emptyHooksDir]);

    const { stdout } = await this.git(this.repoPath, ['rev-parse', 'HEAD']);
    return stdout.trim();
  }

  /**
   * Commits the Planner's contract files onto a dedicated contract base branch
   * before any worker worktree is forked.
   */
  public async commitContractFiles(
    runId: string,
    baseSha: string,
    contractFiles: Record<string, string>
  ): Promise<{ contractBranch: string; contractSha: string; contractWorktreePath: string }> {
    const contractBranch = `conclave/${runId}/contract`;
    const contractWorktreePath = path.join(this.worktreesRootDir, runId, 'contract-base');
    await fs.mkdir(path.dirname(contractWorktreePath), { recursive: true });

    await this.git(this.repoPath, [
      'worktree',
      'add',
      '-B',
      contractBranch,
      contractWorktreePath,
      baseSha
    ]);

    for (const [relPath, content] of Object.entries(contractFiles)) {
      const target = path.join(contractWorktreePath, relPath);
      await fs.mkdir(path.dirname(target), { recursive: true });
      await fs.writeFile(target, content, 'utf8');
    }

    await this.git(contractWorktreePath, ['add', '-A']);
    const status = await this.git(contractWorktreePath, ['status', '--porcelain']);
    if (status.stdout.trim().length > 0) {
      await this.git(contractWorktreePath, [
        '-c',
        'user.name=Conclave Planner',
        '-c',
        'user.email=planner@conclave.local',
        'commit',
        '-m',
        `chore(contract): commit contract stubs for run ${runId}`
      ]);
    }

    const { stdout } = await this.git(contractWorktreePath, ['rev-parse', 'HEAD']);
    return {
      contractBranch,
      contractSha: stdout.trim(),
      contractWorktreePath
    };
  }

  /**
   * Creates an isolated worker git worktree branched from the contract commit (or latest upstream wave SHA).
   */
  public async createWorkerWorktree(
    runId: string,
    taskId: string,
    attemptId: string,
    baseRef: string
  ): Promise<WorktreeHandle> {
    const branchName = `conclave/${runId}/${taskId}/${attemptId}`;
    const worktreePath = path.join(this.worktreesRootDir, runId, `${taskId}-${attemptId}`);
    await fs.mkdir(path.dirname(worktreePath), { recursive: true });

    await this.git(this.repoPath, [
      'worktree',
      'add',
      '-B',
      branchName,
      worktreePath,
      baseRef
    ]);

    // Lock contract/ directory files read-only inside the worker worktree
    await this.setContractDirectoryReadOnly(worktreePath, true);

    const portStart = this.nextPortBase;
    this.nextPortBase += 10;

    return {
      runId,
      taskId,
      attemptId,
      branchName,
      worktreePath,
      allocatedPortRange: [portStart, portStart + 9]
    };
  }

  /**
   * Computes modified and untracked files plus unified diff in the worker's worktree.
   */
  public async inspectWorktreeChanges(
    handle: WorktreeHandle,
    baseRef: string
  ): Promise<{ filesTouched: string[]; unifiedDiff: string }> {
    await this.git(handle.worktreePath, ['add', '-N', '.']);
    const { stdout: nameOnly } = await this.git(handle.worktreePath, [
      'diff',
      '--name-only',
      baseRef
    ]);
    const filesTouched = nameOnly
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0)
      .map(normalizePath);

    const { stdout: unifiedDiff } = await this.git(handle.worktreePath, [
      'diff',
      baseRef
    ]);

    return { filesTouched, unifiedDiff };
  }

  /**
   * Commits validated worker changes onto its attempt branch.
   */
  public async commitWorkerAttempt(handle: WorktreeHandle, commitMessage: string): Promise<string> {
    await this.git(handle.worktreePath, ['add', '-A']);
    const { stdout: status } = await this.git(handle.worktreePath, ['status', '--porcelain']);
    if (status.trim().length > 0) {
      await this.git(handle.worktreePath, [
        '-c',
        'user.name=Conclave Worker',
        '-c',
        'user.email=worker@conclave.local',
        'commit',
        '-m',
        commitMessage
      ]);
    }
    const { stdout: sha } = await this.git(handle.worktreePath, ['rev-parse', 'HEAD']);
    return sha.trim();
  }

  /**
   * Integrates accepted attempt branches in topological order into an integration worktree.
   */
  public async integrateBranches(
    runId: string,
    contractRef: string,
    branchNamesInOrder: string[]
  ): Promise<{
    integrationWorktreePath: string;
    integratedSha: string;
    combinedUnifiedDiff: string;
  }> {
    const integrationBranch = `conclave/${runId}/integrated`;
    const integrationWorktreePath = path.join(this.worktreesRootDir, runId, 'integrated');
    await fs.mkdir(path.dirname(integrationWorktreePath), { recursive: true });

    await this.git(this.repoPath, [
      'worktree',
      'add',
      '-B',
      integrationBranch,
      integrationWorktreePath,
      contractRef
    ]);

    for (const branch of branchNamesInOrder) {
      await this.git(integrationWorktreePath, [
        '-c',
        'user.name=Conclave Integrator',
        '-c',
        'user.email=integrator@conclave.local',
        'merge',
        '--no-edit',
        branch
      ]);
    }

    const { stdout: sha } = await this.git(integrationWorktreePath, ['rev-parse', 'HEAD']);
    const { stdout: combinedUnifiedDiff } = await this.git(integrationWorktreePath, [
      'diff',
      contractRef,
      'HEAD'
    ]);

    return {
      integrationWorktreePath,
      integratedSha: sha.trim(),
      combinedUnifiedDiff
    };
  }

  public async cleanupRunWorktrees(runId: string): Promise<void> {
    const runDir = path.join(this.worktreesRootDir, runId);
    try {
      await this.setAllFilesWritableRecursive(runDir);
      await fs.rm(runDir, { recursive: true, force: true });
      await this.git(this.repoPath, ['worktree', 'prune']);
    } catch {
      // Ignore cleanup errors on already-removed worktrees
    }
  }

  public async destroyAll(): Promise<void> {
    try {
      await this.setAllFilesWritableRecursive(this.worktreesRootDir);
      await fs.rm(this.worktreesRootDir, { recursive: true, force: true });
      await this.git(this.repoPath, ['worktree', 'prune']);
    } catch {
      // Ignore cleanup errors
    }
  }

  private async setContractDirectoryReadOnly(
    worktreePath: string,
    readOnly: boolean
  ): Promise<void> {
    const contractDir = path.join(worktreePath, 'contract');
    try {
      const stat = await fs.stat(contractDir);
      if (!stat.isDirectory()) return;
      const mode = readOnly ? 0o444 : 0o666;
      const entries = await fs.readdir(contractDir, { withFileTypes: true });
      for (const entry of entries) {
        if (entry.isFile()) {
          await fs.chmod(path.join(contractDir, entry.name), mode);
        }
      }
    } catch {
      // No contract/ directory present yet
    }
  }

  private async setAllFilesWritableRecursive(dir: string): Promise<void> {
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await this.setAllFilesWritableRecursive(full);
        } else if (entry.isFile()) {
          await fs.chmod(full, 0o666).catch(() => {});
        }
      }
    } catch {
      // Directory does not exist
    }
  }

  private async git(cwd: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
    return execFileAsync('git', ['-c', `core.hooksPath=${this.emptyHooksDir}`, ...args], {
      cwd,
      maxBuffer: 16 * 1024 * 1024
    });
  }
}
