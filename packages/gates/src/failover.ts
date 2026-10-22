/**
 * @conclave/gates — Phase 4 SOTA Zero-Transcript Task-Boundary Failover Engine (ADR-0009 & ADR-0015)
 *
 * Implements:
 * 1. Zero-Lost-Work Task-Boundary Failover: preserves all valid partial file writes in the git worktree
 *    when a provider hits HTTP 429 rate-limit, quota exhaustion, or timeout mid-task.
 * 2. Out-of-Bounds Partial Write Scrubbing: mechanically verifies partial files against `task.writeGlobs`
 *    before handing the worktree to the backup provider.
 * 3. Compact Semantic Handoff Note (< 1,000 tokens): passes ONLY contract SHA, task intent, architectural
 *    decisions, preserved file list, partial unified diff, and remaining work — NEVER raw transcripts.
 * 4. Mechanical Zero-Transcript Leakage Verifier (`verifyZeroRawTranscriptLeakage`).
 * 5. Multi-Hop Learned Router Failover with Causal-Blame Attribution (`environment_or_rate_limit_fault`
 *    places the rate-limited provider into cooldown without poisoning its quality Beta posterior).
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import {
  BudgetLedger,
  HashChainedAuditLog,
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
 * Estimates token count (~4 chars per token) and enforces the < 1,000 token Semantic Handoff ceiling.
 */
export function buildSemanticHandoffNote(params: {
  task: TaskNode;
  fromAdapterKey: string;
  toAdapterKey: string;
  failureReason: SemanticHandoffNote['failureReason'];
  contractCommitSha: string;
  filesPreserved: string[];
  partialUnifiedDiff: string;
  decisions?: string[];
  remainingWork?: string[];
}): SemanticHandoffNote {
  // Truncate partial unified diff if needed so the entire SemanticHandoffNote stays strictly < 1,000 tokens (~3,200 chars)
  const maxDiffChars = 2200;
  const boundedDiff =
    params.partialUnifiedDiff.length > maxDiffChars
      ? `${params.partialUnifiedDiff.slice(0, maxDiffChars)}\n... [TRUNCATED DIFF FOR <1000 TOKEN HANDOFF CAP]`
      : params.partialUnifiedDiff;

  const decisions = params.decisions ?? [
    `Contract locked at commit ${params.contractCommitSha.slice(0, 12)}`,
    params.filesPreserved.length > 0
      ? `Preserved ${params.filesPreserved.length} valid in-scope file(s) in worktree: ${params.filesPreserved.join(', ')}`
      : 'No files committed yet; start clean from contract specification'
  ];

  const remainingWork = params.remainingWork ?? [
    `Inspect preserved files (${params.filesPreserved.join(', ') || 'none'}) in the current working directory`,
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
  return [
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
    `3. PRESERVED FILES ALREADY IN WORKTREE (${note.filesPreservedFromPreviousAttempt.length}):`,
    note.filesPreservedFromPreviousAttempt.length > 0
      ? note.filesPreservedFromPreviousAttempt.map((f) => `- ${f}`).join('\n')
      : '- (none)',
    '',
    '4. PARTIAL UNIFIED DIFF:',
    note.partialUnifiedDiff || '(no diff yet)',
    '',
    '5. REMAINING WORK TO COMPLETE:',
    ...note.remainingWork.map((r) => `- ${r}`)
  ].join('\n');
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
   * Guarantees zero lost work across provider handoffs.
   */
  public async executeTaskWithFailover(req: FailoverTaskRequest): Promise<FailoverTaskOutcome> {
    const maxHops = req.maxFailoverHops ?? 3;
    const nowBase = req.nowEpochMs ?? Date.now();

    const hops: FailoverHopRecord[] = [];
    const handoffNotes: SemanticHandoffNote[] = [];
    let currentHandoffNote: SemanticHandoffNote | undefined;
    let lastRawTranscript: string | undefined;
    let cumulativePreservedFiles = new Set<string>();
    let zeroTranscriptLeakageVerified = true;

    let totalTokensUsed = 0;
    let totalCostUsd = 0;
    let totalWallClockMs = 0;

    for (let hopIndex = 0; hopIndex <= maxHops; hopIndex++) {
      const hopTime = nowBase + hopIndex * 10;
      const selection = req.router.selectProvider({
        taskType: req.task.type,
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
        selectedAdapterKey: adapterKey,
        overrodeDefaultRolePrior: selection.overrodeDefaultRolePrior,
        defaultRolePriorAdapterKey: selection.defaultRolePriorAdapterKey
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

      // Scrub any out-of-bounds partial file writes before preserving work
      const validFiles: string[] = [];
      for (const fileRel of filesTouched) {
        const check = verifyDiffOwnership(req.task, [fileRel]);
        if (check.valid) {
          validFiles.push(fileRel);
        } else {
          await fs
            .rm(path.join(req.worktreeHandle.worktreePath, fileRel), { force: true })
            .catch(() => {});
        }
      }
      if (validFiles.length !== filesTouched.length) {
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

      // Check if the provider suffered a transient 429 rate-limit / quota / timeout fault
      const transient = classifyTransientProviderFault(
        execRes.exitCode,
        execRes.rawStderr,
        execRes.status === 'timeout'
      );

      if (transient.isTransientFailoverFault && transient.failureReason) {
        // Record causal environment/rate-limit fault in router: places adapter in cooldown WITHOUT penalizing worker quality!
        req.router.recordCausalOutcome({
          adapterKey,
          family: selection.selectedFamily,
          taskType: req.task.type,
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
          partialUnifiedDiff: unifiedDiff
        });
        handoffNotes.push(currentHandoffNote);

        this.auditLog.append(req.runId, 'router', 'failover.handoff_created', {
          taskId: req.task.id,
          fromAdapterKey: adapterKey,
          toAdapterKey: nextSelection.selectedAdapterKey,
          failureReason: transient.failureReason,
          filesPreserved: currentHandoffNote.filesPreservedFromPreviousAttempt,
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
        cumulativePreservedFiles: Array.from(cumulativePreservedFiles),
        handoffNoteReceived: currentHandoffNote,
        routerSelection: selection,
        tokensUsed: execRes.usage.totalTokens,
        costUsd: execRes.cost.totalCostUsd,
        wallClockMs: execRes.wallClockDurationMs + gateReport.totalDurationMs
      });

      // Verify zero lost work: every file preserved in interrupted hops is still present in finalFilesTouched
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
