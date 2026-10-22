/**
 * @conclave/sandbox — Hermetic Git Worktree, Ephemeral DB & Container Sandbox Manager
 * Implements ADR-0005, ADR-0006, and ADR-0007:
 * - Creates isolated git worktrees per attempt on branch `conclave/<run>/<task>/<attempt>`
 * - Disables git hooks (`core.hooksPath` pointing to an empty directory)
 * - Recursively locks `contract/**` files read-only inside worker worktrees
 * - Provisions an isolated per-worktree ephemeral database excluded from git diffs
 * - Builds hardened Docker container execution arguments (`--network=none`, `--pids-limit`, `:ro` contract mount)
 * - Creates throwaway verification worktrees for Phase 2 CEGAR critic evidence execution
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
  ephemeralDbPath: string;
  ephemeralDbUrl: string;
}

export interface ContainerSandboxOptions {
  image?: string;
  cpus?: number;
  memoryMb?: number;
  pidsLimit?: number;
  networkMode?: 'none' | 'bridge';
}

export class WorktreeSandboxManager {
  private readonly repoPath: string;
  private readonly worktreesRootDir: string;
  private readonly emptyHooksDir: string;
  private nextPortBase = 41000;
  private repoLockChain: Promise<unknown> = Promise.resolve();

  public constructor(repoPath: string, worktreesRootDir?: string) {
    this.repoPath = path.resolve(repoPath);
    this.worktreesRootDir =
      worktreesRootDir ??
      path.join(
        path.dirname(this.repoPath),
        `.conclave-worktrees-${path.basename(this.repoPath)}`
      );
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

    // Recursively lock contract/** directory files read-only inside the worker worktree
    await this.setContractDirectoryReadOnly(worktreePath, true);

    // Provision isolated per-worktree ephemeral SQLite database outside git tracking
    const ephemeralDir = path.join(worktreePath, '.conclave-ephemeral');
    await fs.mkdir(ephemeralDir, { recursive: true });
    const ephemeralDbPath = path.join(ephemeralDir, `${taskId}-${attemptId}.sqlite`);
    await fs.writeFile(ephemeralDbPath, '', 'utf8');
    await this.addWorktreeGitExclude(worktreePath, [
      '.conclave-ephemeral/',
      '__conclave_critic_*'
    ]);

    const portStart = this.nextPortBase;
    this.nextPortBase += 10;

    return {
      runId,
      taskId,
      attemptId,
      branchName,
      worktreePath,
      allocatedPortRange: [portStart, portStart + 9],
      ephemeralDbPath,
      ephemeralDbUrl: `sqlite://${normalizePath(ephemeralDbPath)}`
    };
  }

  /**
   * Creates an isolated throwaway worktree detached at `candidateSha` specifically for
   * Phase 2 mechanical critic evidence verification (ADR-0007).
   */
  public async createCriticVerificationWorktree(
    runId: string,
    taskId: string,
    round: number,
    candidateShaOrRef: string
  ): Promise<string> {
    const verifyDir = path.join(
      this.worktreesRootDir,
      runId,
      `critic-verify-${taskId}-r${round}-${Date.now()}`
    );
    await fs.mkdir(path.dirname(verifyDir), { recursive: true });
    await this.git(this.repoPath, [
      'worktree',
      'add',
      '--detach',
      verifyDir,
      candidateShaOrRef
    ]);
    await this.setContractDirectoryReadOnly(verifyDir, true);
    return verifyDir;
  }

  /**
   * Builds hardened Docker container execution arguments for running untrusted worker commands
   * inside a container sandbox with resource limits, no network egress, and read-only contract mount.
   */
  public buildDockerSandboxArgs(
    handle: WorktreeHandle,
    options: ContainerSandboxOptions = {}
  ): string[] {
    const image = options.image ?? 'node:24-alpine';
    const cpus = options.cpus ?? 2;
    const memoryMb = options.memoryMb ?? 2048;
    const pidsLimit = options.pidsLimit ?? 256;
    const networkMode = options.networkMode ?? 'none';
    const contractDir = path.join(handle.worktreePath, 'contract');

    return [
      'run',
      '--rm',
      `--network=${networkMode}`,
      `--cpus=${cpus}`,
      `--memory=${memoryMb}m`,
      `--pids-limit=${pidsLimit}`,
      '--security-opt=no-new-privileges',
      '-e',
      `CONCLAVE_PORT_MIN=${handle.allocatedPortRange[0]}`,
      '-e',
      `CONCLAVE_PORT_MAX=${handle.allocatedPortRange[1]}`,
      '-e',
      'CONCLAVE_EPHEMERAL_DB_URL=sqlite:///workspace/.conclave-ephemeral/task.sqlite',
      '-v',
      `${handle.worktreePath}:/workspace:rw`,
      '-v',
      `${contractDir}:/workspace/contract:ro`,
      '-w',
      '/workspace',
      image
    ];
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
      .map(normalizePath)
      .filter(
        (f) => !f.startsWith('.conclave-ephemeral/') && !f.startsWith('__conclave_critic_')
      );

    const { stdout: unifiedDiff } = await this.git(handle.worktreePath, [
      'diff',
      baseRef,
      '--',
      '.',
      ':(exclude).conclave-ephemeral',
      ':(exclude)__conclave_critic_*'
    ]);

    return { filesTouched, unifiedDiff };
  }

  /**
   * Reads the contents of touched files inside a worktree for mechanical boundary inspection.
   */
  public async readTouchedFileContents(
    worktreePath: string,
    filesTouched: string[]
  ): Promise<Record<string, string>> {
    const result: Record<string, string> = {};
    for (const rel of filesTouched) {
      const fullPath = path.join(worktreePath, rel);
      try {
        const stat = await fs.stat(fullPath);
        if (stat.isFile()) {
          result[normalizePath(rel)] = await fs.readFile(fullPath, 'utf8');
        }
      } catch {
        // Deleted or unreadable file
      }
    }
    return result;
  }

  /**
   * Commits validated worker changes onto its attempt branch.
   */
  public async commitWorkerAttempt(
    handle: WorktreeHandle,
    commitMessage: string
  ): Promise<string> {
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

  private async addWorktreeGitExclude(worktreePath: string, patterns: string[]): Promise<void> {
    try {
      const { stdout } = await this.git(worktreePath, ['rev-parse', '--git-path', 'info/exclude']);
      const excludeFile = path.resolve(worktreePath, stdout.trim());
      await fs.mkdir(path.dirname(excludeFile), { recursive: true });
      let existing = '';
      try {
        existing = await fs.readFile(excludeFile, 'utf8');
      } catch {
        // File may not exist in linked worktree yet
      }
      const additions = patterns.filter((p) => !existing.includes(p)).join('\n');
      if (additions.length > 0) {
        await fs.writeFile(
          excludeFile,
          `${existing.trimEnd()}\n${additions}\n`,
          'utf8'
        );
      }
    } catch {
      // Fallback: ignore if git-path info/exclude is unavailable
    }
  }

  private async setContractDirectoryReadOnly(
    worktreePath: string,
    readOnly: boolean
  ): Promise<void> {
    const contractDir = path.join(worktreePath, 'contract');
    await this.setModeRecursive(contractDir, readOnly ? 0o444 : 0o666);
  }

  private async setModeRecursive(dir: string, fileMode: number): Promise<void> {
    try {
      const stat = await fs.stat(dir);
      if (!stat.isDirectory()) return;
      const entries = await fs.readdir(dir, { withFileTypes: true });
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await this.setModeRecursive(full, fileMode);
        } else if (entry.isFile()) {
          await fs.chmod(full, fileMode).catch(() => {});
        }
      }
    } catch {
      // Directory does not exist
    }
  }

  private async setAllFilesWritableRecursive(dir: string): Promise<void> {
    await this.setModeRecursive(dir, 0o666);
  }

  private withRepoAdminLock<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.repoLockChain.then(fn, fn);
    this.repoLockChain = next.then(
      () => undefined,
      () => undefined
    );
    return next;
  }

  private async git(cwd: string, args: string[]): Promise<{ stdout: string; stderr: string }> {
    const runGit = () =>
      execFileAsync('git', ['-c', `core.hooksPath=${this.emptyHooksDir}`, ...args], {
        cwd,
        maxBuffer: 16 * 1024 * 1024
      });
    // Serialize administrative git worktree / branch creation commands on the shared .git dir
    // so parallel Promise.all workers never collide on .git/worktrees/*/commondir on Windows NTFS.
    if (cwd === this.repoPath || args[0] === 'worktree') {
      return this.withRepoAdminLock(runGit);
    }
    return runGit();
  }
}
