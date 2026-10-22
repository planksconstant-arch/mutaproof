/**
 * @conclave/gates — Phase 2 SOTA Evidence-Bound Cross-Family Critic Engine (ADR-0007)
 * Implements:
 * 1. Cross-Family Critic Selection ranked by Empirical Bayesian Precision (`CriticPrecisionTracker`)
 * 2. Bounded Critic Input (diff + contract + deterministic gate report; never author transcripts)
 * 3. Mechanical CEGAR Evidence Verification in isolated throwaway verification worktrees:
 *    - Discards prose nitpicks (`missing_executable_evidence`), non-blocking warnings (`non_blocking_severity`),
 *      path tampering (`illegal_evidence_target_path`), tautological/disconnected tests that never import the SUT
 *      (`disconnected_or_tautological_evidence`), malformed syntax/import scripts (`malformed_critic_test`),
 *      tests that PASS on candidate code (`evidence_did_not_fail_on_candidate`), and flaky tests (`flaky_non_reproducible_evidence`).
 * 4. Permanent Regression Test Promotion (`promotedRegressionTests`) when a verified critic test passes after fix
 * 5. Hard 2-Round Critic Cap -> Squad Lead Escalation -> Human Approval Gate Escalation
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import {
  matchesAnyGlob,
  normalizePath,
  type BudgetLedger,
  type CriticEvidencePayload,
  type CriticLoopSummary,
  type CriticObjectionInput,
  type CriticPrecisionStats,
  type CriticResolutionOutcome,
  type CriticRoundReport,
  type EvaluatedCriticObjection,
  type GateSuiteReport,
  type HashChainedAuditLog,
  type ModelFamily,
  type TaskNode
} from '@conclave/core';
import type { PaperclipControlPlane } from '@conclave/paperclip-bridge';
import type { WorktreeHandle, WorktreeSandboxManager } from '@conclave/sandbox';
import type { DeterministicGateRunner, GateCommandSpec } from './index.js';

export interface CriticParsedResponse {
  approved: boolean;
  objections: CriticObjectionInput[];
}

export interface CriticLoopOptions {
  runId: string;
  task: TaskNode;
  authorAdapterKey: string;
  candidateCriticAdapters: string[];
  leadAdapterKey?: string;
  enforceCrossFamily?: boolean;
  maxCriticRounds?: number;
  contractFiles: Record<string, string>;
  gateCommands: { gateName: 'typecheck' | 'lint' | 'test' | 'build'; command: string }[];
  worktreeHandle: WorktreeHandle;
  baseRef: string;
  initialGateReport: GateSuiteReport;
  budgetLedger: BudgetLedger;
}

/**
 * Tracks empirical precision of critic adapters across runs so noisy critics lose priority.
 */
export class CriticPrecisionTracker {
  private readonly stats = new Map<
    string,
    { family: ModelFamily; verified: number; discarded: number }
  >();

  public recordRoundOutcome(
    criticAdapterKey: string,
    family: ModelFamily,
    verifiedCount: number,
    discardedCount: number
  ): void {
    const existing = this.stats.get(criticAdapterKey) ?? {
      family,
      verified: 0,
      discarded: 0
    };
    existing.verified += verifiedCount;
    existing.discarded += discardedCount;
    this.stats.set(criticAdapterKey, existing);
  }

  public getPrecisionStats(
    criticAdapterKey: string,
    family: ModelFamily = 'other'
  ): CriticPrecisionStats {
    const s = this.stats.get(criticAdapterKey) ?? {
      family,
      verified: 0,
      discarded: 0
    };
    const bayesianPrecision = Number(
      ((s.verified + 1) / (s.verified + s.discarded + 2)).toFixed(4)
    );
    return {
      criticAdapterKey,
      modelFamily: s.family,
      verifiedObjections: s.verified,
      discardedFalseAlarms: s.discarded,
      bayesianPrecision
    };
  }

  public listAllStats(): CriticPrecisionStats[] {
    return Array.from(this.stats.entries()).map(([key, val]) =>
      this.getPrecisionStats(key, val.family)
    );
  }
}

/**
 * Selects a critic adapter from a different foundational model family than the author adapter (ADR-0007),
 * ranking eligible cross-family candidates by empirical Bayesian precision when a tracker is provided.
 */
export function selectCrossFamilyCriticAdapter(
  controlPlane: PaperclipControlPlane,
  authorAdapterKey: string,
  candidateCriticKeys: string[],
  enforceCrossFamily = true,
  precisionTracker?: CriticPrecisionTracker
): { criticAdapterKey: string; crossFamilyEnforced: boolean } {
  const authorAdapter = controlPlane.getAdapter(authorAdapterKey);
  const authorFamily = authorAdapter.capabilities().family;

  const crossFamilyCandidates = candidateCriticKeys.filter((key) => {
    const candidate = controlPlane.getAdapter(key);
    return candidate.capabilities().family !== authorFamily;
  });

  if (crossFamilyCandidates.length > 0) {
    if (precisionTracker && crossFamilyCandidates.length > 1) {
      crossFamilyCandidates.sort((a, b) => {
        const pA = precisionTracker.getPrecisionStats(
          a,
          controlPlane.getAdapter(a).capabilities().family
        ).bayesianPrecision;
        const pB = precisionTracker.getPrecisionStats(
          b,
          controlPlane.getAdapter(b).capabilities().family
        ).bayesianPrecision;
        return pB - pA;
      });
    }
    return { criticAdapterKey: crossFamilyCandidates[0]!, crossFamilyEnforced: true };
  }

  if (!enforceCrossFamily && candidateCriticKeys.length > 0) {
    return {
      criticAdapterKey: candidateCriticKeys[0]!,
      crossFamilyEnforced: false
    };
  }

  throw new Error(
    `Cross-family critic violation (ADR-0007): Author "${authorAdapterKey}" belongs to family "${authorFamily}", and no candidate critic in [${candidateCriticKeys.join(', ')}] belongs to a different model family.`
  );
}

/**
 * Builds the bounded critic prompt containing ONLY the contract, task specification,
 * deterministic gate report, and unified diff — never raw author conversation transcripts.
 */
export function buildBoundedCriticPrompt(
  task: TaskNode,
  round: number,
  contractFiles: Record<string, string>,
  unifiedDiff: string,
  gateReport: GateSuiteReport
): string {
  const contractSection = Object.entries(contractFiles)
    .map(([file, content]) => `--- CONTRACT FILE: ${file} ---\n${content}`)
    .join('\n\n');

  const gateSummary = gateReport.checks
    .map((c) => `${c.gateName}: ${c.passed ? 'PASS' : 'FAIL'} (${c.durationMs}ms)`)
    .join(', ');

  return [
    `# CONCLAVE EVIDENCE-BOUND CRITIC REVIEW (ROUND ${round} OF 2)`,
    `Task ID: ${task.id}`,
    `Task Title: ${task.title}`,
    `Task Specification: ${task.prompt}`,
    `Deterministic Gates: ${gateSummary}`,
    ``,
    `## SHARED INTERFACE CONTRACT (READ-ONLY TRUTH)`,
    contractSection || '(no contract files)',
    ``,
    `## CANDIDATE UNIFIED DIFF`,
    unifiedDiff || '(empty diff)',
    ``,
    `## INSTRUCTIONS (ADR-0007)`,
    `Respond ONLY with valid JSON matching {"approved": boolean, "objections": [...]}.`,
    `Every blocking objection MUST have severity "error" or "critical" and attach executable "evidence" ` +
      `("failing_test", "repro_command", or "counterexample") that imports and exercises the candidate implementation. ` +
      `Any objection without executable evidence that deterministically fails on the candidate code will be mechanically discarded.`
  ].join('\n');
}

/**
 * Parses structured JSON output from a Critic adapter's stdout.
 */
export function parseCriticOutput(rawStdout: string): CriticParsedResponse {
  const trimmed = rawStdout.trim();
  const fencedMatch = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidateJson = fencedMatch ? fencedMatch[1]!.trim() : trimmed;

  const startIdx = candidateJson.indexOf('{');
  const endIdx = candidateJson.lastIndexOf('}');
  if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
    return { approved: true, objections: [] };
  }

  try {
    const parsed = JSON.parse(
      candidateJson.slice(startIdx, endIdx + 1)
    ) as Partial<CriticParsedResponse>;
    const objections = Array.isArray(parsed.objections) ? parsed.objections : [];
    const approved =
      typeof parsed.approved === 'boolean' ? parsed.approved : objections.length === 0;
    return { approved, objections };
  } catch {
    return { approved: true, objections: [] };
  }
}

/**
 * Verifies that a critic's test/counterexample actually imports or references at least one
 * implementation file touched by the author (preventing tautological `assert.equal(1, 2)` or `process.exit(1)` cheats).
 */
export function verifyEvidenceTargetsCandidate(
  evidence: CriticEvidencePayload,
  filesTouchedByAuthor: string[]
): boolean {
  const implFiles = filesTouchedByAuthor
    .map(normalizePath)
    .filter((f) => !f.includes('.test.') && !f.includes('.spec.'));

  // If the author only touched test files, allow any non-empty evidence
  if (implFiles.length === 0) return true;

  const scriptText =
    evidence.kind === 'failing_test'
      ? evidence.testFileContent
      : evidence.kind === 'counterexample'
        ? evidence.assertionScript
        : evidence.command;

  // Reject raw unconditional `process.exit` without any import/require
  const hasImportOrRequire =
    /\bimport\b/.test(scriptText) || /\brequire\s*\(/.test(scriptText);
  if (evidence.kind !== 'repro_command' && !hasImportOrRequire) {
    return false;
  }

  // Check that the script references at least one implementation file basename or stem
  return implFiles.some((implPath) => {
    const base = path.posix.basename(implPath);
    const stem = base.replace(/\.[^.]+$/, '');
    return scriptText.includes(base) || scriptText.includes(stem);
  });
}

/**
 * Mechanically verifies each critic objection in an isolated throwaway sandbox worktree.
 */
export class EvidenceBoundCriticVerifier {
  private readonly sandboxManager: WorktreeSandboxManager;
  private readonly gateRunner: DeterministicGateRunner;

  public constructor(
    sandboxManager: WorktreeSandboxManager,
    gateRunner: DeterministicGateRunner
  ) {
    this.sandboxManager = sandboxManager;
    this.gateRunner = gateRunner;
  }

  public async verifyObjections(
    runId: string,
    task: TaskNode,
    round: number,
    candidateSha: string,
    objections: CriticObjectionInput[],
    filesTouchedByAuthor: string[]
  ): Promise<{
    verifiedObjections: EvaluatedCriticObjection[];
    discardedObjections: EvaluatedCriticObjection[];
  }> {
    const verifiedObjections: EvaluatedCriticObjection[] = [];
    const discardedObjections: EvaluatedCriticObjection[] = [];

    for (const obj of objections) {
      const evaluated = await this.verifySingleObjection(
        runId,
        task,
        round,
        candidateSha,
        obj,
        filesTouchedByAuthor
      );
      if (evaluated.verified) {
        verifiedObjections.push(evaluated);
      } else {
        discardedObjections.push(evaluated);
      }
    }

    return { verifiedObjections, discardedObjections };
  }

  private async verifySingleObjection(
    runId: string,
    task: TaskNode,
    round: number,
    candidateSha: string,
    objection: CriticObjectionInput,
    filesTouchedByAuthor: string[]
  ): Promise<EvaluatedCriticObjection> {
    const start = Date.now();

    // 1. Discard subjective nitpicks or non-blocking warnings immediately
    if (objection.severity !== 'error' && objection.severity !== 'critical') {
      return {
        objection,
        verified: false,
        discardReason: 'non_blocking_severity',
        executionOutput: `Discarded objection "${objection.id}": severity "${objection.severity}" is non-blocking.`,
        durationMs: Date.now() - start
      };
    }

    // 2. Discard any objection lacking an executable evidence payload
    if (!objection.evidence) {
      return {
        objection,
        verified: false,
        discardReason: 'missing_executable_evidence',
        executionOutput: `Discarded objection "${objection.id}": no executable evidence attached (prose-only objections are forbidden by ADR-0007).`,
        durationMs: Date.now() - start
      };
    }

    // 3. Validate evidence target path safety before touching disk
    const evidence = objection.evidence;
    if (evidence.kind === 'failing_test') {
      const normPath = normalizePath(evidence.testFilePath);
      const overwritesAuthorImpl =
        filesTouchedByAuthor.map(normalizePath).includes(normPath) &&
        !normPath.includes('.test.') &&
        !normPath.includes('.spec.');

      if (
        normPath.includes('..') ||
        normPath.startsWith('contract/') ||
        overwritesAuthorImpl ||
        !evidence.testFileContent ||
        evidence.testFileContent.trim().length === 0
      ) {
        return {
          objection,
          verified: false,
          discardReason: 'illegal_evidence_target_path',
          executionOutput: `Discarded objection "${objection.id}": invalid or unsafe testFilePath "${evidence.testFilePath}".`,
          durationMs: Date.now() - start
        };
      }
    }

    // 4. SUT-Coupling & Anti-Tautology Check: ensure the critic test actually imports/exercises the candidate code
    if (!verifyEvidenceTargetsCandidate(evidence, filesTouchedByAuthor)) {
      return {
        objection,
        verified: false,
        discardReason: 'disconnected_or_tautological_evidence',
        executionOutput: `Discarded objection "${objection.id}": critic evidence does not import or reference any candidate implementation file in [${filesTouchedByAuthor.join(', ')}].`,
        durationMs: Date.now() - start
      };
    }

    // 5. Materialize a clean throwaway verification worktree detached at candidateSha
    const verifyWorktreePath = await this.sandboxManager.createCriticVerificationWorktree(
      runId,
      task.id,
      round,
      candidateSha
    );

    try {
      const execOutcome1 = await this.executeEvidenceInSandbox(
        verifyWorktreePath,
        objection.id,
        evidence
      );
      const combinedOutput = `${execOutcome1.stdout}\n${execOutcome1.stderr}`.trim();

      // A valid critic evidence artifact MUST FAIL (exitCode !== 0) on the defective candidate code!
      if (execOutcome1.passed) {
        return {
          objection,
          verified: false,
          discardReason: 'evidence_did_not_fail_on_candidate',
          executionOutput: `Discarded objection "${objection.id}": critic evidence PASSED (exit code 0) against candidate code (hallucinated defect).`,
          durationMs: Date.now() - start
        };
      }

      // Check if the critic's own test crashed due to a SyntaxError or broken module import in the critic's test
      const isMalformedCriticScript =
        combinedOutput.includes('SyntaxError:') ||
        combinedOutput.includes('ERR_MODULE_NOT_FOUND') ||
        combinedOutput.includes('Cannot find module');

      if (isMalformedCriticScript) {
        return {
          objection,
          verified: false,
          discardReason: 'malformed_critic_test',
          executionOutput: `Discarded objection "${objection.id}": critic evidence script had a syntax or import error:\n${combinedOutput}`,
          durationMs: Date.now() - start
        };
      }

      if (
        evidence.kind === 'repro_command' &&
        evidence.expectedFailureSubstring &&
        !combinedOutput.includes(evidence.expectedFailureSubstring)
      ) {
        return {
          objection,
          verified: false,
          discardReason: 'malformed_critic_test',
          executionOutput: `Discarded objection "${objection.id}": repro_command failed without expected substring "${evidence.expectedFailureSubstring}". Output:\n${combinedOutput}`,
          durationMs: Date.now() - start
        };
      }

      // 6. Double-Execution Determinism Check: re-run once in the same clean worktree to filter out flaky failures
      const execOutcome2 = await this.executeEvidenceInSandbox(
        verifyWorktreePath,
        objection.id,
        evidence
      );
      if (execOutcome2.passed) {
        return {
          objection,
          verified: false,
          discardReason: 'flaky_non_reproducible_evidence',
          executionOutput: `Discarded objection "${objection.id}": critic evidence failed on run 1 but passed on run 2 (flaky/non-deterministic test).`,
          durationMs: Date.now() - start
        };
      }

      // Evidence genuinely and deterministically reproduced a bug on the candidate code!
      return {
        objection,
        verified: true,
        executionOutput: combinedOutput,
        durationMs: Date.now() - start
      };
    } finally {
      await fs.rm(verifyWorktreePath, { recursive: true, force: true }).catch(() => {});
    }
  }

  public async executeEvidenceInSandbox(
    worktreePath: string,
    objectionId: string,
    evidence: CriticEvidencePayload
  ) {
    if (evidence.kind === 'failing_test') {
      const safeRelPath = normalizePath(evidence.testFilePath);
      const targetFull = path.join(worktreePath, safeRelPath);
      await fs.mkdir(path.dirname(targetFull), { recursive: true });
      await fs.writeFile(targetFull, evidence.testFileContent, 'utf8');
      const cmd = evidence.testCommand ?? `node --test "${safeRelPath}"`;
      return this.gateRunner.runSingleCommand('critic_evidence_check', cmd, worktreePath);
    }

    if (evidence.kind === 'repro_command') {
      return this.gateRunner.runSingleCommand(
        'critic_evidence_check',
        evidence.command,
        worktreePath
      );
    }

    // kind === 'counterexample'
    const scriptName = `__conclave_critic_ce_${objectionId.replace(/[^a-zA-Z0-9_-]/g, '_')}.mjs`;
    const scriptFull = path.join(worktreePath, scriptName);
    await fs.writeFile(scriptFull, evidence.assertionScript, 'utf8');
    return this.gateRunner.runSingleCommand(
      'critic_evidence_check',
      `node "${scriptName}"`,
      worktreePath
    );
  }
}

/**
 * Runs the Phase 2 Evidence-Bound Cross-Family Critic Loop (capped at 2 rounds -> Squad Lead -> Human).
 */
export class CriticLoopOrchestrator {
  private readonly controlPlane: PaperclipControlPlane;
  private readonly sandboxManager: WorktreeSandboxManager;
  private readonly gateRunner: DeterministicGateRunner;
  private readonly verifier: EvidenceBoundCriticVerifier;
  private readonly auditLog: HashChainedAuditLog;
  private readonly precisionTracker: CriticPrecisionTracker;

  public constructor(
    controlPlane: PaperclipControlPlane,
    sandboxManager: WorktreeSandboxManager,
    gateRunner: DeterministicGateRunner,
    auditLog: HashChainedAuditLog,
    precisionTracker = new CriticPrecisionTracker()
  ) {
    this.controlPlane = controlPlane;
    this.sandboxManager = sandboxManager;
    this.gateRunner = gateRunner;
    this.verifier = new EvidenceBoundCriticVerifier(sandboxManager, gateRunner);
    this.auditLog = auditLog;
    this.precisionTracker = precisionTracker;
  }

  public getPrecisionTracker(): CriticPrecisionTracker {
    return this.precisionTracker;
  }

  public async runCriticLoop(opts: CriticLoopOptions): Promise<{
    summary: CriticLoopSummary;
    finalGateReport: GateSuiteReport;
    finalFilesTouched: string[];
    finalUnifiedDiff: string;
    extraTokensUsed: number;
    extraCostUsd: number;
    extraWallClockMs: number;
  }> {
    const loopStart = Date.now();
    // Hard cap at 2 rounds per ADR-0007
    const maxRounds = Math.min(opts.maxCriticRounds ?? 2, 2);
    const { criticAdapterKey, crossFamilyEnforced } = selectCrossFamilyCriticAdapter(
      this.controlPlane,
      opts.authorAdapterKey,
      opts.candidateCriticAdapters,
      opts.enforceCrossFamily ?? true,
      this.precisionTracker
    );

    const authorAdapter = this.controlPlane.getAdapter(opts.authorAdapterKey);
    const criticAdapter = this.controlPlane.getAdapter(criticAdapterKey);
    const authorFamily = authorAdapter.capabilities().family;
    const criticFamily = criticAdapter.capabilities().family;

    const rounds: CriticRoundReport[] = [];
    const accumulatedVerifiedObjections: EvaluatedCriticObjection[] = [];
    const promotedRegressionTests: string[] = [];
    let currentGateReport = opts.initialGateReport;
    let extraTokensUsed = 0;
    let extraCostUsd = 0;

    let currentDiffState = await this.sandboxManager.inspectWorktreeChanges(
      opts.worktreeHandle,
      opts.baseRef
    );

    for (let round = 1; round <= maxRounds; round++) {
      const roundStart = Date.now();

      // Commit current candidate state so the verification worktree can detach cleanly from it
      const candidateSha = await this.sandboxManager.commitWorkerAttempt(
        opts.worktreeHandle,
        `chore(${opts.task.id}): candidate before critic round ${round}`
      );

      // Reserve & run Cross-Family Critic
      const criticRes = opts.budgetLedger.reserve(opts.runId, 3000, 0.03);
      const criticPrompt = buildBoundedCriticPrompt(
        opts.task,
        round,
        opts.contractFiles,
        currentDiffState.unifiedDiff,
        currentGateReport
      );

      const criticExec = await criticAdapter.run_task({
        runId: opts.runId,
        taskId: opts.task.id,
        attemptId: `${opts.task.id}_critic_r${round}`,
        prompt: criticPrompt,
        workingDirectory: opts.worktreeHandle.worktreePath,
        timeoutMs: 60_000,
        subagentPolicy: { disableInternalSubagents: true }
      });

      opts.budgetLedger.settle(
        criticRes.reservationId,
        criticExec.usage.totalTokens,
        criticExec.cost.totalCostUsd
      );
      extraTokensUsed += criticExec.usage.totalTokens;
      extraCostUsd += criticExec.cost.totalCostUsd;

      const parsed = parseCriticOutput(criticExec.rawStdout);
      const { verifiedObjections, discardedObjections } = await this.verifier.verifyObjections(
        opts.runId,
        opts.task,
        round,
        candidateSha,
        parsed.objections,
        currentDiffState.filesTouched
      );

      this.precisionTracker.recordRoundOutcome(
        criticAdapterKey,
        criticFamily,
        verifiedObjections.length,
        discardedObjections.length
      );

      for (const v of verifiedObjections) {
        accumulatedVerifiedObjections.push(v);
      }

      const passedCriticReview = verifiedObjections.length === 0;
      const roundReport: CriticRoundReport = {
        round,
        authorAdapterKey: opts.authorAdapterKey,
        authorModelFamily: authorFamily,
        criticAdapterKey,
        criticModelFamily: criticFamily,
        crossFamilyEnforced,
        rawObjectionsCount: parsed.objections.length,
        verifiedObjections,
        discardedObjections,
        passedCriticReview,
        tokensUsed: criticExec.usage.totalTokens,
        costUsd: criticExec.cost.totalCostUsd,
        durationMs: Date.now() - roundStart
      };
      rounds.push(roundReport);

      this.auditLog.append(opts.runId, criticAdapterKey, `critic.round_${round}.completed`, {
        taskId: opts.task.id,
        authorFamily,
        criticFamily,
        rawObjectionsCount: parsed.objections.length,
        verifiedCount: verifiedObjections.length,
        discardedCount: discardedObjections.length,
        passedCriticReview
      });

      if (passedCriticReview) {
        const outcome: CriticResolutionOutcome =
          round === 1 ? 'passed_round_1' : 'fixed_in_round_2';
        return {
          summary: this.buildSummary(
            opts.task.id,
            outcome,
            rounds,
            maxRounds,
            promotedRegressionTests,
            false,
            false
          ),
          finalGateReport: currentGateReport,
          finalFilesTouched: currentDiffState.filesTouched,
          finalUnifiedDiff: currentDiffState.unifiedDiff,
          extraTokensUsed,
          extraCostUsd,
          extraWallClockMs: Date.now() - loopStart
        };
      }

      // If Round 1 found verified executable bugs and Round 2 is available, trigger Author Revision 1
      if (round < maxRounds) {
        const revAttemptId = `${opts.task.id}_rev${round}`;
        const revRes = opts.budgetLedger.reserve(opts.runId, 4000, 0.05);
        const revisionPrompt = this.buildAuthorRevisionPrompt(
          opts.task,
          round,
          verifiedObjections
        );

        const revExec = await authorAdapter.run_task({
          runId: opts.runId,
          taskId: opts.task.id,
          attemptId: revAttemptId,
          prompt: revisionPrompt,
          workingDirectory: opts.worktreeHandle.worktreePath,
          timeoutMs: 120_000,
          subagentPolicy: { disableInternalSubagents: true }
        });

        opts.budgetLedger.settle(
          revRes.reservationId,
          revExec.usage.totalTokens,
          revExec.cost.totalCostUsd
        );
        extraTokensUsed += revExec.usage.totalTokens;
        extraCostUsd += revExec.cost.totalCostUsd;

        // Run & promote verified critic regression tests on the revised code
        const regressionChecks = await this.runAndPromoteVerifiedRegressionSuite(
          opts.task,
          opts.worktreeHandle.worktreePath,
          verifiedObjections,
          promotedRegressionTests
        );

        currentDiffState = await this.sandboxManager.inspectWorktreeChanges(
          opts.worktreeHandle,
          opts.baseRef
        );
        const touchedContents = await this.sandboxManager.readTouchedFileContents(
          opts.worktreeHandle.worktreePath,
          currentDiffState.filesTouched
        );

        currentGateReport = await this.gateRunner.runTaskGateSuite(
          revAttemptId,
          opts.task,
          opts.worktreeHandle.worktreePath,
          currentDiffState.filesTouched,
          opts.gateCommands as GateCommandSpec[],
          touchedContents,
          opts.contractFiles
        );

        currentGateReport.checks.push(...regressionChecks);
        currentGateReport.allPassed = currentGateReport.checks.every((c) => c.passed);
      }
    }

    // 2-Round Critic Cap Reached with unresolved verified objections -> Escalate to Squad Lead, then Human!
    this.auditLog.append(opts.runId, 'orchestrator', 'critic.cap_reached.escalating', {
      taskId: opts.task.id,
      roundsExecuted: rounds.length
    });

    if (opts.leadAdapterKey) {
      const leadAdapter = this.controlPlane.getAdapter(opts.leadAdapterKey);
      const leadAttemptId = `${opts.task.id}_lead_escalation`;
      const leadRes = opts.budgetLedger.reserve(opts.runId, 4000, 0.05);
      const leadPrompt = this.buildAuthorRevisionPrompt(
        opts.task,
        rounds.length,
        accumulatedVerifiedObjections
      );

      const leadExec = await leadAdapter.run_task({
        runId: opts.runId,
        taskId: opts.task.id,
        attemptId: leadAttemptId,
        prompt: leadPrompt,
        workingDirectory: opts.worktreeHandle.worktreePath,
        timeoutMs: 120_000,
        subagentPolicy: { disableInternalSubagents: true }
      });

      opts.budgetLedger.settle(
        leadRes.reservationId,
        leadExec.usage.totalTokens,
        leadExec.cost.totalCostUsd
      );
      extraTokensUsed += leadExec.usage.totalTokens;
      extraCostUsd += leadExec.cost.totalCostUsd;

      const regressionChecks = await this.runAndPromoteVerifiedRegressionSuite(
        opts.task,
        opts.worktreeHandle.worktreePath,
        accumulatedVerifiedObjections,
        promotedRegressionTests
      );

      currentDiffState = await this.sandboxManager.inspectWorktreeChanges(
        opts.worktreeHandle,
        opts.baseRef
      );
      const touchedContents = await this.sandboxManager.readTouchedFileContents(
        opts.worktreeHandle.worktreePath,
        currentDiffState.filesTouched
      );

      currentGateReport = await this.gateRunner.runTaskGateSuite(
        leadAttemptId,
        opts.task,
        opts.worktreeHandle.worktreePath,
        currentDiffState.filesTouched,
        opts.gateCommands as GateCommandSpec[],
        touchedContents,
        opts.contractFiles
      );

      currentGateReport.checks.push(...regressionChecks);
      currentGateReport.allPassed = currentGateReport.checks.every((c) => c.passed);

      if (currentGateReport.allPassed) {
        await this.sandboxManager.commitWorkerAttempt(
          opts.worktreeHandle,
          `fix(${opts.task.id}): resolved by squad lead after 2 critic rounds`
        );
        return {
          summary: this.buildSummary(
            opts.task.id,
            'resolved_by_squad_lead',
            rounds,
            maxRounds,
            promotedRegressionTests,
            true,
            false
          ),
          finalGateReport: currentGateReport,
          finalFilesTouched: currentDiffState.filesTouched,
          finalUnifiedDiff: currentDiffState.unifiedDiff,
          extraTokensUsed,
          extraCostUsd,
          extraWallClockMs: Date.now() - loopStart
        };
      }
    }

    // Escalate to Human Approval Gate in Paperclip Control Plane
    const approval = this.controlPlane.requestHumanApproval({
      id: `approval_${opts.runId}_${opts.task.id}`,
      runId: opts.runId,
      kind: 'escalation',
      requestedByAgentId: opts.authorAdapterKey
    });

    currentGateReport.allPassed = false;

    return {
      summary: this.buildSummary(
        opts.task.id,
        'escalated_to_human',
        rounds,
        maxRounds,
        promotedRegressionTests,
        Boolean(opts.leadAdapterKey),
        true,
        approval.id
      ),
      finalGateReport: currentGateReport,
      finalFilesTouched: currentDiffState.filesTouched,
      finalUnifiedDiff: currentDiffState.unifiedDiff,
      extraTokensUsed,
      extraCostUsd,
      extraWallClockMs: Date.now() - loopStart
    };
  }

  /**
   * Executes verified critic evidence on the revised author worktree.
   * If a critic `failing_test` now PASSES and falls within the task's allowed `writeGlobs`,
   * it is PROMOTED and retained in the permanent test suite (`promotedRegressionTests`)!
   */
  private async runAndPromoteVerifiedRegressionSuite(
    task: TaskNode,
    worktreePath: string,
    verifiedObjections: EvaluatedCriticObjection[],
    promotedRegressionTests: string[]
  ) {
    const results = [];
    for (const v of verifiedObjections) {
      const ev = v.objection.evidence!;
      const res = await this.verifier.executeEvidenceInSandbox(
        worktreePath,
        v.objection.id,
        ev
      );
      if (ev.kind === 'failing_test') {
        const normTestPath = normalizePath(ev.testFilePath);
        const canPromote =
          res.passed &&
          matchesAnyGlob(normTestPath, task.writeGlobs) &&
          !normTestPath.startsWith('__conclave_critic_');

        if (canPromote) {
          if (!promotedRegressionTests.includes(normTestPath)) {
            promotedRegressionTests.push(normTestPath);
          }
        } else {
          await fs.rm(path.join(worktreePath, normTestPath), { force: true }).catch(() => {});
        }
      } else if (ev.kind === 'counterexample') {
        const scriptName = `__conclave_critic_ce_${v.objection.id.replace(/[^a-zA-Z0-9_-]/g, '_')}.mjs`;
        await fs.rm(path.join(worktreePath, scriptName), { force: true }).catch(() => {});
      }
      results.push(res);
    }
    return results;
  }

  private buildAuthorRevisionPrompt(
    task: TaskNode,
    round: number,
    verifiedObjections: EvaluatedCriticObjection[]
  ): string {
    const details = verifiedObjections
      .map(
        (v, idx) =>
          `### Verified Defect ${idx + 1}: ${v.objection.id} (${v.objection.severity})\n` +
          `Summary: ${v.objection.summary}\n` +
          `Evidence: ${JSON.stringify(v.objection.evidence)}\n` +
          `Reproduction Output:\n${v.executionOutput}`
      )
      .join('\n\n');

    return [
      `# AUTHOR REVISION REQUIRED (AFTER CRITIC ROUND ${round})`,
      `Task: ${task.id} — ${task.title}`,
      `Original Prompt: ${task.prompt}`,
      `The cross-family critic produced ${verifiedObjections.length} mechanically verified failing test(s)/counterexample(s) against your implementation:`,
      details,
      `Fix the implementation within your allowed writeGlobs [${task.writeGlobs.join(', ')}] so all deterministic gates and critic regression checks pass.`
    ].join('\n\n');
  }

  private buildSummary(
    taskId: string,
    outcome: CriticResolutionOutcome,
    rounds: CriticRoundReport[],
    maxRoundsAllowed: number,
    promotedRegressionTests: string[],
    escalatedToLead: boolean,
    escalatedToHuman: boolean,
    humanApprovalId?: string
  ): CriticLoopSummary {
    const totalValidBugsCaught = rounds.reduce(
      (acc, r) => acc + r.verifiedObjections.length,
      0
    );
    const totalFalseAlarmsDiscarded = rounds.reduce(
      (acc, r) => acc + r.discardedObjections.length,
      0
    );
    return {
      taskId,
      outcome,
      roundsExecuted: rounds.length,
      maxRoundsAllowed,
      rounds,
      totalValidBugsCaught,
      totalFalseAlarmsDiscarded,
      promotedRegressionTests: [...promotedRegressionTests],
      escalatedToLead,
      escalatedToHuman,
      humanApprovalId
    };
  }
}
