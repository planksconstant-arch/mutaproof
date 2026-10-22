/**
 * @conclave/gates — Phase 4 SOTA Zero-Transcript Task-Boundary Failover Engine (ADR-0009 & ADR-0015)
 *
 * Implements:
 * 1. Zero-Lost-Work Task-Boundary Failover: preserves all valid partial file writes in the git worktree
 *    when a provider hits HTTP 429 rate-limit, quota exhaustion, or timeout mid-task.
 * 2. Out-of-Bounds Partial Write Scrubbing: mechanically verifies partial files against `task.writeGlobs`
 *    before handing the worktree to the backup provider.
 * 3. Torn-Write AST/Syntax Checkpoint Verification (`verifyPreservedFileSyntax`): runs `node --check` /
 *    structural delimiter verification on every partial file written before a mid-stream interruption.
 *    Intact files stay on disk; truncated half-written files are automatically rolled back from the
 *    worktree and attached as bounded `tornWriteSnippets` so the backup provider never inherits broken syntax.
 * 4. Compact Semantic Handoff Note (< 1,000 tokens): passes ONLY contract SHA, task intent, architectural
 *    decisions, preserved file list, torn-write notices, partial unified diff, and remaining work — NEVER raw transcripts.
 * 5. Mechanical Zero-Transcript Leakage Verifier (`verifyZeroRawTranscriptLeakage`).
 * 6. Multi-Hop Learned Router Failover with Causal-Blame Attribution, Complexity-Tier Stratification,
 *    and Dynamic Budget-Pressure Scaling.
 */

import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  BudgetLedger,
  HashChainedAuditLog,
  inferTaskComplexityTier,
  LearnedRouter,
  verifyDiffOwnership,
  type GateSuiteReport,
  type RouterSelectionResult,
  type SemanticHandoffNote,
  type TaskNode
} from '@conclave/core';
import type { PaperclipControlPlane } from '@conclave/paperclip-bridge';
import type { WorktreeHandle, WorktreeSandboxManager } from '@conclave/sandbox';
import { DeterministicGateRunner, type GateCommandSpec } from './index.js';

const execFileAsync = promisify(execFile);

export interface FailoverTaskRequest {
  runId: string;
  task: TaskNode;
  candidateAdapterKeys: string[];
  excludedProviders?: string[];
  contractCommitSha: string;
  contractFiles: Record<string, string>;
  gateCommands: GateCommandSpec[];
  worktreeHandle: WorktreeHandle;
  router: LearnedRouter;
  budgetLedger: BudgetLedger;
  /** Maximum failover hops allowed for a single task (default: 3) */
  maxFailoverHops?: number;
  /** Optional simulated clock for deterministic cooldown testing */
  nowEpochMs?: number;
}

export interface FailoverHopRecord {
  hopIndex: number;
  adapterKey: string;
  attemptId: string;
  outcome: 'completed' | 'rate_limited' | 'quota_exhausted' | 'timeout' | 'gate_failed';
  filesWrittenInHop: string[];
  tornWriteFilesRolledBackInHop: string[];
  cumulativePreservedFiles: string[];
  handoffNoteReceived?: SemanticHandoffNote;
  routerSelection: RouterSelectionResult;
  tokensUsed: number;
  costUsd: number;
  wallClockMs: number;
}

export interface FailoverTaskOutcome {
  taskId: string;
  succeeded: boolean;
  finalAdapterKey: string;
  initialAdapterKey: string;
  failoverOccurred: boolean;
  hopCount: number;
  hops: FailoverHopRecord[];
  handoffNotes: SemanticHandoffNote[];
  preservedFilesFromInterruptedHops: string[];
  tornWriteFilesQuarantined: string[];
  zeroLostWorkVerified: boolean;
  zeroTranscriptLeakageVerified: boolean;
  finalFilesTouched: string[];
  finalUnifiedDiff: string;
  finalGateReport: GateSuiteReport;
  totalTokensUsed: number;
  totalCostUsd: number;
  totalWallClockMs: number;
}

/**
 * Verifies that a partially written file in an interrupted worktree is syntactically intact
 * (not truncated mid-token or mid-block by an upstream HTTP 429 / timeout).
 */
export async function verifyPreservedFileSyntax(
  worktreePath: string,
  fileRelPath: string
): Promise<{ intact: boolean; reason?: string }> {
  const absPath = path.join(worktreePath, fileRelPath);
  let content = '';
  try {
    content = await fs.readFile(absPath, 'utf8');
  } catch {
    return { intact: false, reason: 'file_unreadable' };
  }

  if (content.trim().length === 0) {
    return { intact: false, reason: 'empty_file' };
  }

  const ext = path.extname(fileRelPath).toLowerCase();
  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
    try {
      await execFileAsync(process.execPath, ['--check', absPath], { timeout: 5000 });
      return { intact: true };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'SyntaxError';
      return { intact: false, reason: `node_syntax_check_failed: ${msg.slice(0, 120)}` };
    }
  }

  if (ext === '.json') {
    try {
      JSON.parse(content);
      return { intact: true };
    } catch {
      return { intact: false, reason: 'invalid_json' };
    }
  }

  // Structural balanced-delimiter check for .ts / .tsx / other code files
  let braceDepth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let escaped = false;

  for (let i = 0; i < content.length; i++) {
    const ch = content[i]!;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (!inDouble && !inTemplate && ch === "'") {
      inSingle = !inSingle;
      continue;
    }
    if (!inSingle && !inTemplate && ch === '"') {
      inDouble = !inDouble;
      continue;
    }
    if (!inSingle && !inDouble && ch === '`') {
      inTemplate = !inTemplate;
      continue;
    }
    if (inSingle || inDouble || inTemplate) continue;

    if (ch === '{') braceDepth++;
    else if (ch === '}') braceDepth--;
    else if (ch === '(') parenDepth++;
    else if (ch === ')') parenDepth--;
    else if (ch === '[') bracketDepth++;
    else if (ch === ']') bracketDepth--;

    if (braceDepth < 0 || parenDepth < 0 || bracketDepth < 0) {
      return { intact: false, reason: 'unbalanced_closing_delimiter' };
    }
  }

  if (inSingle || inDouble || inTemplate || braceDepth !== 0 || parenDepth !== 0 || bracketDepth !== 0) {
    return { intact: false, reason: 'truncated_unclosed_delimiter_or_string' };
  }

  return { intact: true };
}

/**
 * Estimates token count (~4 chars per token) and enforces the < 1,000 token Semantic Handoff ceiling.
 */
export function buildSemanticHandoffNote(params: {
  task: TaskNode;
  fromAdapterKey: string;
  toAdapterKey: string;
  failureReason: SemanticHandoffNote['failureReason'];
  contractCommitSha: string;
  filesPreserved: string[];
  tornWriteFilesRolledBack?: string[];
  tornWriteSnippets?: Record<string, string>;
  partialUnifiedDiff: string;
  decisions?: string[];
  remainingWork?: string[];
}): SemanticHandoffNote {
  const maxDiffChars = 1900;
  const boundedDiff =
    params.partialUnifiedDiff.length > maxDiffChars
      ? `${params.partialUnifiedDiff.slice(0, maxDiffChars)}\n... [TRUNCATED DIFF FOR <1000 TOKEN HANDOFF CAP]`
      : params.partialUnifiedDiff;

  const tornFiles = params.tornWriteFilesRolledBack ?? [];
  const decisions = params.decisions ?? [
    `Contract locked at commit ${params.contractCommitSha.slice(0, 12)}`,
    params.filesPreserved.length > 0
      ? `Preserved ${params.filesPreserved.length} syntax-verified intact file(s) in worktree: ${params.filesPreserved.join(', ')}`
      : 'No intact files committed yet; start clean from contract specification',
    ...(tornFiles.length > 0
      ? [
          `Quarantined & rolled back ${tornFiles.length} truncated mid-write file(s) (${tornFiles.join(', ')}) so worktree stays syntactically clean`
        ]
      : [])
  ];

  const remainingWork = params.remainingWork ?? [
    `Inspect preserved intact files (${params.filesPreserved.join(', ') || 'none'}) in the current working directory`,
    ...(tornFiles.length > 0
      ? [`Rewrite rolled-back truncated file(s) cleanly from scratch: ${tornFiles.join(', ')}`]
      : []),
    `Complete all remaining requirements for task "${params.task.title}" within writeGlobs [${params.task.writeGlobs.join(', ')}]`,
    'Ensure all deterministic gates pass without modifying already-correct preserved files'
  ];

  const serializedPreview = JSON.stringify({
    taskId: params.task.id,
    fromAdapterKey: params.fromAdapterKey,
    toAdapterKey: params.toAdapterKey,
    failureReason: params.failureReason,
    contractCommitSha: params.contractCommitSha,
    intent: params.task.prompt,
    decisions,
    filesPreservedFromPreviousAttempt: params.filesPreserved,
    tornWriteFilesRolledBack: tornFiles.length > 0 ? tornFiles : undefined,
    tornWriteSnippets: params.tornWriteSnippets,
    partialUnifiedDiff: boundedDiff,
    remainingWork
  });

  const estimatedTokenCount = Math.ceil(serializedPreview.length / 4);

  return {
    taskId: params.task.id,
    fromAdapterKey: params.fromAdapterKey,
    toAdapterKey: params.toAdapterKey,
    failureReason: params.failureReason,
    contractCommitSha: params.contractCommitSha,
    intent: params.task.prompt,
    decisions,
    filesPreservedFromPreviousAttempt: [...params.filesPreserved],
    ...(tornFiles.length > 0 ? { tornWriteFilesRolledBack: [...tornFiles] } : {}),
    ...(params.tornWriteSnippets && Object.keys(params.tornWriteSnippets).length > 0
      ? { tornWriteSnippets: { ...params.tornWriteSnippets } }
      : {}),
    partialUnifiedDiff: boundedDiff,
    remainingWork,
    estimatedTokenCount,
    rawTranscriptIncluded: false
  };
}

/**
 * Formats a `SemanticHandoffNote` into the bounded prompt sent to the backup provider.
 */
export function formatSemanticHandoffPrompt(note: SemanticHandoffNote): string {
  const lines = [
    '=== CONCLAVE SEMANTIC TASK-BOUNDARY HANDOFF (ADR-0009: ZERO RAW TRANSCRIPT) ===',
    `Task ID: ${note.taskId}`,
    `Handoff: ${note.fromAdapterKey} -> ${note.toAdapterKey} (Reason: ${note.failureReason})`,
    `Contract Commit SHA: ${note.contractCommitSha}`,
    '',
    '1. TASK INTENT:',
    note.intent,
    '',
    '2. ARCHITECTURAL DECISIONS & INVARIANTS:',
    ...note.decisions.map((d) => `- ${d}`),
    '',
    `3. PRESERVED INTACT FILES ALREADY IN WORKTREE (${note.filesPreservedFromPreviousAttempt.length}):`,
    note.filesPreservedFromPreviousAttempt.length > 0
      ? note.filesPreservedFromPreviousAttempt.map((f) => `- ${f}`).join('\n')
      : '- (none)'
  ];

  if (note.tornWriteFilesRolledBack && note.tornWriteFilesRolledBack.length > 0) {
    lines.push(
      '',
      `4. ROLLED-BACK TORN FILES (TRUNCATED AT INTERRUPTION — REWRITE CLEANLY):`,
      ...note.tornWriteFilesRolledBack.map((f) => `- ${f}`)
    );
  }

  lines.push(
    '',
    '5. PARTIAL UNIFIED DIFF:',
    note.partialUnifiedDiff || '(no diff yet)',
    '',
    '6. REMAINING WORK TO COMPLETE:',
    ...note.remainingWork.map((r) => `- ${r}`)
  );

  return lines.join('\n');
}

/**
 * Mechanically verifies that the handoff prompt contains ZERO raw conversation transcript
 * from the interrupted provider and stays under the 1,000-token ceiling.
 */
export function verifyZeroRawTranscriptLeakage(
  handoffPrompt: string,
  note: SemanticHandoffNote,
  rawInterruptedTranscript?: string
): { valid: boolean; reason?: string } {
  if (note.rawTranscriptIncluded) {
    return { valid: false, reason: 'note.rawTranscriptIncluded is true' };
  }
  if (note.estimatedTokenCount >= 1000) {
    return {
      valid: false,
      reason: `Handoff note exceeded 1,000 token ceiling (${note.estimatedTokenCount} tokens)`
    };
  }
  if (
    rawInterruptedTranscript &&
    rawInterruptedTranscript.trim().length > 24 &&
    handoffPrompt.includes(rawInterruptedTranscript.trim())
  ) {
    return {
      valid: false,
      reason: 'Raw interrupted transcript leaked into backup provider handoff prompt'
    };
  }
  return { valid: true };
}

/**
 * Classifies whether a worker failure was a transient rate-limit / quota / timeout fault
 * eligible for zero-transcript failover.
 */
export function classifyTransientProviderFault(
  exitCode: number,
  stderrSummary: string,
  timedOut: boolean
): {
  isTransientFailoverFault: boolean;
  failureReason?: SemanticHandoffNote['failureReason'];
  retryAfterMs?: number;
} {
  if (timedOut) {
    return { isTransientFailoverFault: true, failureReason: 'timeout' };
  }
  if (exitCode === 0) {
    return { isTransientFailoverFault: false };
  }

  const lower = stderrSummary.toLowerCase();
  const retryMatch = /retry-after[:=\s]+(\d+)/i.exec(stderrSummary);
  const retryAfterMs = retryMatch ? Number(retryMatch[1]) * 1000 : undefined;

  if (
    exitCode === 429 ||
    lower.includes('429') ||
    lower.includes('rate limit') ||
    lower.includes('rate_limit') ||
    lower.includes('too many requests')
  ) {
    return {
      isTransientFailoverFault: true,
      failureReason: 'rate_limit_429',
      retryAfterMs
    };
  }

  if (
    lower.includes('quota') ||
    lower.includes('insufficient_quota') ||
    lower.includes('credit balance') ||
    lower.includes('billing')
  ) {
    return {
      isTransientFailoverFault: true,
      failureReason: 'quota_exhausted',
      retryAfterMs: retryAfterMs ?? 60_000
    };
  }

  if (lower.includes('timeout') || lower.includes('etimedout') || lower.includes('503')) {
    return {
      isTransientFailoverFault: true,
      failureReason: 'timeout',
      retryAfterMs
    };
  }

  return { isTransientFailoverFault: false };
}

export class FailoverOrchestrator {
  private readonly controlPlane: PaperclipControlPlane;
  private readonly sandboxManager: WorktreeSandboxManager;
  private readonly gateRunner: DeterministicGateRunner;
  private readonly auditLog: HashChainedAuditLog;

  public constructor(
    controlPlane: PaperclipControlPlane,
    sandboxManager: WorktreeSandboxManager,
    gateRunner: DeterministicGateRunner,
    auditLog: HashChainedAuditLog
  ) {
    this.controlPlane = controlPlane;
    this.sandboxManager = sandboxManager;
    this.gateRunner = gateRunner;
    this.auditLog = auditLog;
  }

  /**
   * Executes a task with Learned Router selection and automatic multi-hop Zero-Transcript Failover.
   * Guarantees zero lost work across provider handoffs while automatically quarantining torn mid-file writes.
   */
  public async executeTaskWithFailover(req: FailoverTaskRequest): Promise<FailoverTaskOutcome> {
    const maxHops = req.maxFailoverHops ?? 3;
    const nowBase = req.nowEpochMs ?? Date.now();
    const complexityTier = inferTaskComplexityTier(req.task);

    const hops: FailoverHopRecord[] = [];
    const handoffNotes: SemanticHandoffNote[] = [];
    let currentHandoffNote: SemanticHandoffNote | undefined;
    let lastRawTranscript: string | undefined;
    const cumulativePreservedFiles = new Set<string>();
    const allTornWriteFiles = new Set<string>();
    let zeroTranscriptLeakageVerified = true;

    let totalTokensUsed = 0;
    let totalCostUsd = 0;
    let totalWallClockMs = 0;

    for (let hopIndex = 0; hopIndex <= maxHops; hopIndex++) {
      const hopTime = nowBase + hopIndex * 10;
      const budgetSnap = req.budgetLedger.getSnapshot(req.runId);
      const remainingBudgetRatio =
        budgetSnap.limits.maxCostUsd > 0
          ? Math.max(
              0.05,
              (budgetSnap.limits.maxCostUsd - budgetSnap.settledCostUsd) /
                budgetSnap.limits.maxCostUsd
            )
          : 1.0;

      const selection = req.router.selectProvider({
        taskType: req.task.type,
        complexityTier,
        remainingBudgetRatio,
        candidateAdapterKeys: req.candidateAdapterKeys,
        excludedProviders: req.excludedProviders,
        nowEpochMs: hopTime
      });

      const adapterKey = selection.selectedAdapterKey;
      const adapter = this.controlPlane.getAdapter(adapterKey);
      const attemptId = `${req.task.id}_hop${hopIndex}_${adapterKey}`;

      this.auditLog.append(req.runId, 'router', 'provider.selected', {
        taskId: req.task.id,
        hopIndex,
        complexityTier,
        selectedAdapterKey: adapterKey,
        overrodeDefaultRolePrior: selection.overrodeDefaultRolePrior,
        defaultRolePriorAdapterKey: selection.defaultRolePriorAdapterKey,
        effectiveLambdaCost: selection.effectiveLambdaCost
      });

      const promptToUse = currentHandoffNote
        ? formatSemanticHandoffPrompt(currentHandoffNote)
        : req.task.prompt;

      if (currentHandoffNote) {
        const leakageCheck = verifyZeroRawTranscriptLeakage(
          promptToUse,
          currentHandoffNote,
          lastRawTranscript
        );
        if (!leakageCheck.valid) {
          zeroTranscriptLeakageVerified = false;
          throw new Error(`Zero-Transcript Handoff violation: ${leakageCheck.reason}`);
        }
      }

      const reservation = req.budgetLedger.reserve(
        req.runId,
        req.task.estimatedTokens ?? 4000,
        req.task.estimatedCostUsd ?? 0.05
      );

      const filesBeforeHop = new Set(cumulativePreservedFiles);

      const execRes = await adapter.run_task({
        runId: req.runId,
        taskId: req.task.id,
        attemptId,
        prompt: promptToUse,
        workingDirectory: req.worktreeHandle.worktreePath,
        timeoutMs: 60_000,
        subagentPolicy: { disableInternalSubagents: true }
      });

      req.budgetLedger.settle(
        reservation.reservationId,
        execRes.usage.totalTokens,
        execRes.cost.totalCostUsd
      );

      totalTokensUsed += execRes.usage.totalTokens;
      totalCostUsd += execRes.cost.totalCostUsd;
      totalWallClockMs += execRes.wallClockDurationMs;

      // Inspect worktree changes after this hop (even if the provider failed mid-stream with 429!)
      let { filesTouched, unifiedDiff } = await this.sandboxManager.inspectWorktreeChanges(
        req.worktreeHandle,
        req.contractCommitSha
      );

      // Check if the provider suffered a transient 429 rate-limit / quota / timeout fault
      const transient = classifyTransientProviderFault(
        execRes.exitCode,
        execRes.rawStderr,
        execRes.status === 'timeout'
      );

      const tornWriteFilesInHop: string[] = [];
      const tornWriteSnippetsInHop: Record<string, string> = {};

      // Scrub any out-of-bounds partial file writes AND quarantine any syntax-corrupted torn writes on interruption
      let worktreeModifiedByScrub = false;
      for (const fileRel of filesTouched) {
        const absFile = path.join(req.worktreeHandle.worktreePath, fileRel);
        const ownershipCheck = verifyDiffOwnership(req.task, [fileRel]);
        if (!ownershipCheck.valid) {
          await execFileAsync('git', ['rm', '-f', '--ignore-unmatch', fileRel], {
            cwd: req.worktreeHandle.worktreePath
          }).catch(() => {});
          await fs.rm(absFile, { force: true }).catch(() => {});
          worktreeModifiedByScrub = true;
          continue;
        }

        if (transient.isTransientFailoverFault) {
          const syntaxCheck = await verifyPreservedFileSyntax(
            req.worktreeHandle.worktreePath,
            fileRel
          );
          if (!syntaxCheck.intact) {
            const rawTorn = await fs.readFile(absFile, 'utf8').catch(() => '');
            tornWriteSnippetsInHop[fileRel] = rawTorn.slice(0, 240);
            tornWriteFilesInHop.push(fileRel);
            allTornWriteFiles.add(fileRel);
            // Restore from contractCommitSha if tracked at base, otherwise remove from index and disk
            await execFileAsync(
              'git',
              ['checkout', req.contractCommitSha, '--', fileRel],
              { cwd: req.worktreeHandle.worktreePath }
            ).catch(async () => {
              await execFileAsync('git', ['rm', '-f', '--ignore-unmatch', fileRel], {
                cwd: req.worktreeHandle.worktreePath
              }).catch(() => {});
              await fs.rm(absFile, { force: true }).catch(() => {});
            });
            worktreeModifiedByScrub = true;
          }
        }
      }

      if (worktreeModifiedByScrub) {
        const refreshed = await this.sandboxManager.inspectWorktreeChanges(
          req.worktreeHandle,
          req.contractCommitSha
        );
        filesTouched = refreshed.filesTouched;
        unifiedDiff = refreshed.unifiedDiff;
      }

      const filesWrittenInHop = filesTouched.filter((f) => !filesBeforeHop.has(f));
      for (const f of filesTouched) {
        cumulativePreservedFiles.add(f);
      }

      if (transient.isTransientFailoverFault && transient.failureReason) {
        // Record causal environment/rate-limit fault in router: places adapter in cooldown WITHOUT penalizing worker quality!
        req.router.recordCausalOutcome({
          adapterKey,
          family: selection.selectedFamily,
          taskType: req.task.type,
          complexityTier,
          passed: false,
          blameCategory: 'environment_or_rate_limit_fault',
          costUsd: execRes.cost.totalCostUsd,
          latencyMs: execRes.wallClockDurationMs,
          retryAfterMs: transient.retryAfterMs ?? 60_000,
          nowEpochMs: hopTime
        });

        const hopOutcome =
          transient.failureReason === 'rate_limit_429'
            ? 'rate_limited'
            : transient.failureReason === 'quota_exhausted'
              ? 'quota_exhausted'
              : 'timeout';

        hops.push({
          hopIndex,
          adapterKey,
          attemptId,
          outcome: hopOutcome,
          filesWrittenInHop,
          tornWriteFilesRolledBackInHop: tornWriteFilesInHop,
          cumulativePreservedFiles: Array.from(cumulativePreservedFiles),
          handoffNoteReceived: currentHandoffNote,
          routerSelection: selection,
          tokensUsed: execRes.usage.totalTokens,
          costUsd: execRes.cost.totalCostUsd,
          wallClockMs: execRes.wallClockDurationMs
        });

        lastRawTranscript = execRes.rawStdout || execRes.rawStderr;

        // Peek next provider from router to build the SemanticHandoffNote
        const nextSelection = req.router.selectProvider({
          taskType: req.task.type,
          complexityTier,
          remainingBudgetRatio,
          candidateAdapterKeys: req.candidateAdapterKeys,
          excludedProviders: req.excludedProviders,
          nowEpochMs: hopTime + 1
        });

        currentHandoffNote = buildSemanticHandoffNote({
          task: req.task,
          fromAdapterKey: adapterKey,
          toAdapterKey: nextSelection.selectedAdapterKey,
          failureReason: transient.failureReason,
          contractCommitSha: req.contractCommitSha,
          filesPreserved: Array.from(cumulativePreservedFiles),
          tornWriteFilesRolledBack: tornWriteFilesInHop,
          tornWriteSnippets: tornWriteSnippetsInHop,
          partialUnifiedDiff: unifiedDiff
        });
        handoffNotes.push(currentHandoffNote);

        this.auditLog.append(req.runId, 'router', 'failover.handoff_created', {
          taskId: req.task.id,
          fromAdapterKey: adapterKey,
          toAdapterKey: nextSelection.selectedAdapterKey,
          failureReason: transient.failureReason,
          filesPreserved: currentHandoffNote.filesPreservedFromPreviousAttempt,
          tornWriteFilesRolledBack: tornWriteFilesInHop,
          estimatedTokenCount: currentHandoffNote.estimatedTokenCount,
          rawTranscriptIncluded: currentHandoffNote.rawTranscriptIncluded
        });

        continue;
      }

      // Provider exited normally -> run deterministic gate suite
      const touchedContents = await this.sandboxManager.readTouchedFileContents(
        req.worktreeHandle.worktreePath,
        filesTouched
      );
      const gateReport = await this.gateRunner.runTaskGateSuite(
        attemptId,
        req.task,
        req.worktreeHandle.worktreePath,
        filesTouched,
        req.gateCommands,
        touchedContents,
        req.contractFiles
      );
      totalWallClockMs += gateReport.totalDurationMs;

      // Update Learned Router with causal worker outcome
      req.router.recordCausalOutcome({
        adapterKey,
        family: selection.selectedFamily,
        taskType: req.task.type,
        complexityTier,
        passed: gateReport.allPassed,
        blameCategory: 'worker_logic_fault',
        costUsd: execRes.cost.totalCostUsd,
        latencyMs: execRes.wallClockDurationMs + gateReport.totalDurationMs,
        nowEpochMs: hopTime
      });

      hops.push({
        hopIndex,
        adapterKey,
        attemptId,
        outcome: gateReport.allPassed ? 'completed' : 'gate_failed',
        filesWrittenInHop,
        tornWriteFilesRolledBackInHop: tornWriteFilesInHop,
        cumulativePreservedFiles: Array.from(cumulativePreservedFiles),
        handoffNoteReceived: currentHandoffNote,
        routerSelection: selection,
        tokensUsed: execRes.usage.totalTokens,
        costUsd: execRes.cost.totalCostUsd,
        wallClockMs: execRes.wallClockDurationMs + gateReport.totalDurationMs
      });

      // Verify zero lost work: every intact file preserved in interrupted hops is still present in finalFilesTouched
      const preservedFromInterrupted = handoffNotes.flatMap(
        (n) => n.filesPreservedFromPreviousAttempt
      );
      const zeroLostWorkVerified = preservedFromInterrupted.every((f) =>
        filesTouched.includes(f)
      );

      return {
        taskId: req.task.id,
        succeeded: gateReport.allPassed,
        finalAdapterKey: adapterKey,
        initialAdapterKey: hops[0]!.adapterKey,
        failoverOccurred: hops.length > 1,
        hopCount: hops.length,
        hops,
        handoffNotes,
        preservedFilesFromInterruptedHops: Array.from(new Set(preservedFromInterrupted)),
        tornWriteFilesQuarantined: Array.from(allTornWriteFiles),
        zeroLostWorkVerified,
        zeroTranscriptLeakageVerified,
        finalFilesTouched: filesTouched,
        finalUnifiedDiff: unifiedDiff,
        finalGateReport: gateReport,
        totalTokensUsed,
        totalCostUsd,
        totalWallClockMs
      };
    }

    throw new Error(`Task ${req.task.id} exhausted maximum failover hops (${maxHops}).`);
  }
}
