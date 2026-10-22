/**
 * @conclave/gates — Deterministic Gate Runner, Evidence-Bound Critic Pipeline & Orchestrator
 * Implements:
 * - Credential-scrubbed deterministic gate execution (ownership_check, boundary_check, typecheck, lint, test, build)
 * - Phase 1 Walking Skeleton + Phase 2 Evidence-Bound Cross-Family Critic Loop
 */

import { exec } from 'node:child_process';
import { promisify } from 'node:util';
import {
  BudgetLedger,
  compileTaskDAG,
  HashChainedAuditLog,
  inferTaskComplexityTier,
  LearnedRouter,
  SecretScanner,
  verifyDiffOwnership,
  verifyModuleBoundaries,
  buildPreRunDisclosureManifest,
  type BudgetLimits,
  type GateCheckResult,
  type GateSuiteReport,
  type PreRunDisclosureManifest,
  type SemanticHandoffNote,
  type TaskDiffSummary,
  type TaskNode,
  type UnifiedDiffReport
} from '@conclave/core';
import type { PaperclipControlPlane } from '@conclave/paperclip-bridge';
import type { WorktreeSandboxManager } from '@conclave/sandbox';
import { CriticLoopOrchestrator } from './critic.js';
import { FailoverOrchestrator } from './failover.js';

export * from './critic.js';
export * from './disagreement-map.js';
export * from './failover.js';

const execAsync = promisify(exec);

const SCRUBBED_CREDENTIAL_ENV_KEYS = [
  'ANTHROPIC_API_KEY',
  'CODEX_API_KEY',
  'OPENAI_API_KEY',
  'GEMINI_API_KEY',
  'GOOGLE_API_KEY',
  'XAI_API_KEY',
  'MODEL_API_KEY',
  'OPENCODE_SERVER_PASSWORD'
] as const;

export interface GateCommandSpec {
  gateName: GateCheckResult['gateName'];
  command: string;
}

export class DeterministicGateRunner {
  private readonly scanner: SecretScanner;

  public constructor(scanner = new SecretScanner()) {
    this.scanner = scanner;
  }

  /**
   * Builds a sanitized environment with all provider API keys stripped so repo scripts
   * and tests can never exfiltrate model credentials (THREAT_MODEL.md §4.4).
   */
  public buildCredentialFreeEnv(baseEnv: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
    const clean: NodeJS.ProcessEnv = { ...baseEnv, TZ: 'UTC' };
    for (const key of SCRUBBED_CREDENTIAL_ENV_KEYS) {
      delete clean[key];
    }
    return clean;
  }

  public async runTaskGateSuite(
    attemptId: string,
    task: TaskNode,
    worktreePath: string,
    filesTouched: string[],
    commands: GateCommandSpec[],
    touchedFilesContent?: Record<string, string>,
    contractFilesContent?: Record<string, string>
  ): Promise<GateSuiteReport> {
    const suiteStart = Date.now();
    const checks: GateCheckResult[] = [];

    // 1. Mechanical Ownership Diff Gate (always first)
    const ownStart = Date.now();
    const verdict = verifyDiffOwnership(task, filesTouched);
    checks.push({
      gateName: 'ownership_check',
      passed: verdict.valid,
      exitCode: verdict.valid ? 0 : 1,
      stdout: verdict.valid
        ? `Ownership check passed (${filesTouched.length} files within writeGlobs).`
        : '',
      stderr: verdict.violations.join('\n'),
      durationMs: Date.now() - ownStart
    });

    if (!verdict.valid) {
      return {
        attemptId,
        taskId: task.id,
        allPassed: false,
        checks,
        totalDurationMs: Date.now() - suiteStart
      };
    }

    // 2. Mechanical Module Import & Contract Non-Shadowing Boundary Check
    if (touchedFilesContent && contractFilesContent) {
      const boundStart = Date.now();
      const boundaryVerdict = verifyModuleBoundaries(
        task,
        touchedFilesContent,
        contractFilesContent
      );
      checks.push({
        gateName: 'boundary_check',
        passed: boundaryVerdict.valid,
        exitCode: boundaryVerdict.valid ? 0 : 1,
        stdout: boundaryVerdict.valid
          ? 'Module import and contract symbol boundaries verified.'
          : '',
        stderr: boundaryVerdict.violations.join('\n'),
        durationMs: Date.now() - boundStart
      });

      if (!boundaryVerdict.valid) {
        return {
          attemptId,
          taskId: task.id,
          allPassed: false,
          checks,
          totalDurationMs: Date.now() - suiteStart
        };
      }
    }

    // 3. Deterministic commands (typecheck, lint, test, build) in credential-free env
    for (const spec of commands) {
      const checkResult = await this.runSingleCommand(spec.gateName, spec.command, worktreePath);
      checks.push(checkResult);
      if (!checkResult.passed) {
        break;
      }
    }

    return {
      attemptId,
      taskId: task.id,
      allPassed: checks.every((c) => c.passed),
      checks,
      totalDurationMs: Date.now() - suiteStart
    };
  }

  public async runSingleCommand(
    gateName: GateCheckResult['gateName'],
    command: string,
    cwd: string
  ): Promise<GateCheckResult> {
    const start = Date.now();
    const cleanEnv = this.buildCredentialFreeEnv();
    try {
      const { stdout, stderr } = await execAsync(command, {
        cwd,
        env: cleanEnv,
        timeout: 60000,
        maxBuffer: 16 * 1024 * 1024
      });
      return {
        gateName,
        passed: true,
        exitCode: 0,
        stdout: this.scanner.redactString(stdout),
        stderr: this.scanner.redactString(stderr),
        durationMs: Date.now() - start
      };
    } catch (err: unknown) {
      const e = err as { code?: number; stdout?: string; stderr?: string; message?: string };
      return {
        gateName,
        passed: false,
        exitCode: typeof e.code === 'number' ? e.code : 1,
        stdout: this.scanner.redactString(e.stdout ?? ''),
        stderr: this.scanner.redactString(e.stderr ?? e.message ?? 'Gate command failed'),
        durationMs: Date.now() - start
      };
    }
  }
}

export interface Phase1RunRequest {
  runId: string;
  contractFiles: Record<string, string>;
  contractCheckCommand?: string;
  tasks: TaskNode[];
  workerAdapters: string[];
  excludedProviders?: string[];
  gateCommands: GateCommandSpec[];
  budgetLimits?: BudgetLimits;
  maxParallelWorkers?: number;
  /** Phase 2 optional Evidence-Bound Cross-Family Critic loop */
  enableCriticLoop?: boolean;
  criticAdapters?: string[];
  leadAdapter?: string;
  enforceCrossFamilyCritic?: boolean;
  maxCriticRounds?: number;
  /** Phase 4 optional Learned Router & Zero-Transcript Task-Boundary Failover */
  router?: LearnedRouter;
  enableFailover?: boolean;
}

export interface Phase1RunOutcome {
  report: UnifiedDiffReport;
  disclosureManifest: PreRunDisclosureManifest;
  auditLog: HashChainedAuditLog;
}

/**
 * Conclave Orchestrator (Phase 1 Walking Skeleton + Phase 2 Critic + Phase 4 Learned Router/Failover)
 * Coordinates:
 *   Paperclip Control Plane + Compilable Contract-First Planner + Conflict-Serialized DAG +
 *   Learned Router + Parallel Sandboxed Worktree Workers + Zero-Transcript Failover +
 *   Deterministic Gates + Cross-Family Critic Loop + Branch Integrator + Unified Diff Report
 */
export class Phase1Orchestrator {
  private readonly controlPlane: PaperclipControlPlane;
  private readonly sandboxManager: WorktreeSandboxManager;
  private readonly gateRunner: DeterministicGateRunner;
  private readonly criticOrchestrator: CriticLoopOrchestrator;
  private readonly failoverOrchestrator: FailoverOrchestrator;
  private readonly auditLog: HashChainedAuditLog;

  public constructor(
    controlPlane: PaperclipControlPlane,
    sandboxManager: WorktreeSandboxManager,
    auditLog = new HashChainedAuditLog()
  ) {
    this.controlPlane = controlPlane;
    this.sandboxManager = sandboxManager;
    this.auditLog = auditLog;
    this.gateRunner = new DeterministicGateRunner(auditLog.getScanner());
    this.criticOrchestrator = new CriticLoopOrchestrator(
      controlPlane,
      sandboxManager,
      this.gateRunner,
      auditLog
    );
    this.failoverOrchestrator = new FailoverOrchestrator(
      controlPlane,
      sandboxManager,
      this.gateRunner,
      auditLog
    );
  }

  public async executeRun(req: Phase1RunRequest): Promise<Phase1RunOutcome> {
    const runStart = Date.now();
    const maxParallel = req.maxParallelWorkers ?? 2;

    const budgetLedger = new BudgetLedger();
    budgetLedger.createRootBudget(
      req.runId,
      req.budgetLimits ?? {
        maxTokens: 500_000,
        maxCostUsd: 5.0,
        maxWallClockMs: 300_000,
        maxDepth: 3,
        maxFanout: 4
      }
    );

    const baseSha = await this.sandboxManager.initialize();
    this.auditLog.append(req.runId, 'orchestrator', 'run.started', { baseSha });

    // 1. Compile Task DAG & Auto-Serialize Overlapping Ownership / Symbol Dependencies
    const compiledDag = compileTaskDAG(req.tasks);
    this.auditLog.append(req.runId, 'planner', 'dag.compiled', {
      waves: compiledDag.waves,
      autoSerializedEdges: compiledDag.autoSerializedEdges
    });

    // 2. Assign providers & generate Pre-Run Provider Disclosure Manifest
    const providerAssignments = new Map<
      string,
      {
        adapterKey: string;
        modelFamily: ReturnType<
          ReturnType<PaperclipControlPlane['getAdapter']>['capabilities']
        >['family'];
        dataPolicyTier: ReturnType<
          ReturnType<PaperclipControlPlane['getAdapter']>['capabilities']
        >['dataPolicyTier'];
        egressHosts: string[];
      }
    >();

    const allTasks = Array.from(compiledDag.tasks.values());
    allTasks.forEach((task, idx) => {
      let adapterKey = task.preferredAdapter;
      if (!adapterKey && req.router) {
        const selection = req.router.selectProvider({
          taskType: task.type,
          complexityTier: inferTaskComplexityTier(task),
          candidateAdapterKeys: req.workerAdapters,
          excludedProviders: req.excludedProviders
        });
        adapterKey = selection.selectedAdapterKey;
      }
      if (!adapterKey) {
        adapterKey = req.workerAdapters[idx % req.workerAdapters.length]!;
      }
      const adapter = this.controlPlane.getAdapter(adapterKey);
      const caps = adapter.capabilities();
      providerAssignments.set(task.id, {
        adapterKey: caps.adapterKey,
        modelFamily: caps.family,
        dataPolicyTier: caps.dataPolicyTier,
        egressHosts: caps.egressHosts
      });
    });

    const disclosureManifest = buildPreRunDisclosureManifest(
      req.runId,
      allTasks,
      providerAssignments,
      req.excludedProviders ?? []
    );
    this.auditLog.append(req.runId, 'orchestrator', 'disclosure.generated', {
      totalEstimatedCostUsd: disclosureManifest.totalEstimatedCostUsd,
      itemCount: disclosureManifest.items.length
    });

    // 3. Commit Contract-First Files & Validate Compilable Contract
    const contractCommit = await this.sandboxManager.commitContractFiles(
      req.runId,
      baseSha,
      req.contractFiles
    );

    let contractCompiledCleanly = true;
    if (req.contractCheckCommand) {
      const contractCheck = await this.gateRunner.runSingleCommand(
        'contract_check',
        req.contractCheckCommand,
        contractCommit.contractWorktreePath
      );
      contractCompiledCleanly = contractCheck.passed;
      if (!contractCompiledCleanly) {
        throw new Error(`Contract compilation gate failed:\n${contractCheck.stderr}`);
      }
    }

    this.auditLog.append(req.runId, 'planner', 'contract.committed', {
      contractSha: contractCommit.contractSha,
      contractCompiledCleanly
    });

    // 4. Execute DAG Waves in Parallel Across Isolated Sandboxed Worktrees
    const taskSummaries: TaskDiffSummary[] = [];
    const acceptedBranchesInOrder: string[] = [];
    let currentBaseRef = contractCommit.contractSha;

    for (let waveIdx = 0; waveIdx < compiledDag.waves.length; waveIdx++) {
      const wave = compiledDag.waves[waveIdx]!;
      // Chunk wave by maxParallelWorkers
      for (let i = 0; i < wave.length; i += maxParallel) {
        const slice = wave.slice(i, i + maxParallel);

        const sliceResults = await Promise.all(
          slice.map(async (taskId) => {
            const task = compiledDag.tasks.get(taskId)!;
            const assignment = providerAssignments.get(taskId)!;
            const attemptId = `${taskId}_att1`;

            // Create Paperclip ticket/issue
            const issueId = `${req.runId}_${taskId}`;
            this.controlPlane.createIssue({
              id: issueId,
              companyId: 'company_conclave',
              title: task.title,
              description: task.prompt,
              status: 'in_progress'
            });

            // Create isolated git worktree
            const wtHandle = await this.sandboxManager.createWorkerWorktree(
              req.runId,
              taskId,
              attemptId,
              currentBaseRef
            );

            let effectiveAdapterKey = assignment.adapterKey;
            let filesTouched: string[];
            let unifiedDiff: string;
            let gateReport: GateSuiteReport;
            let totalWallClockMs: number;
            let totalTokensUsed: number;
            let totalCostUsd: number;
            let failoverHandoffs: SemanticHandoffNote[] | undefined;

            if (req.enableFailover && req.router) {
              const foOutcome = await this.failoverOrchestrator.executeTaskWithFailover({
                runId: req.runId,
                task,
                candidateAdapterKeys: req.workerAdapters,
                excludedProviders: req.excludedProviders,
                contractCommitSha: currentBaseRef,
                contractFiles: req.contractFiles,
                gateCommands: req.gateCommands,
                worktreeHandle: wtHandle,
                router: req.router,
                budgetLedger
              });
              effectiveAdapterKey = foOutcome.finalAdapterKey;
              filesTouched = foOutcome.finalFilesTouched;
              unifiedDiff = foOutcome.finalUnifiedDiff;
              gateReport = foOutcome.finalGateReport;
              totalWallClockMs = foOutcome.totalWallClockMs;
              totalTokensUsed = foOutcome.totalTokensUsed;
              totalCostUsd = foOutcome.totalCostUsd;
              if (foOutcome.handoffNotes.length > 0) {
                failoverHandoffs = foOutcome.handoffNotes;
              }
            } else {
              // Reserve budget before launching worker
              const reservation = budgetLedger.reserve(
                req.runId,
                task.estimatedTokens ?? 4000,
                task.estimatedCostUsd ?? 0.05
              );

              const adapter = this.controlPlane.getAdapter(assignment.adapterKey);
              const execResult = await adapter.run_task({
                runId: req.runId,
                taskId,
                attemptId,
                prompt: task.prompt,
                workingDirectory: wtHandle.worktreePath,
                timeoutMs: 120_000,
                subagentPolicy: {
                  disableInternalSubagents: true
                }
              });

              // Settle actual usage in budget ledger
              budgetLedger.settle(
                reservation.reservationId,
                execResult.usage.totalTokens,
                execResult.cost.totalCostUsd
              );

              const inspected = await this.sandboxManager.inspectWorktreeChanges(
                wtHandle,
                currentBaseRef
              );
              filesTouched = inspected.filesTouched;
              unifiedDiff = inspected.unifiedDiff;

              const touchedContents = await this.sandboxManager.readTouchedFileContents(
                wtHandle.worktreePath,
                filesTouched
              );

              gateReport = await this.gateRunner.runTaskGateSuite(
                attemptId,
                task,
                wtHandle.worktreePath,
                filesTouched,
                req.gateCommands,
                touchedContents,
                req.contractFiles
              );

              totalWallClockMs = execResult.wallClockDurationMs + gateReport.totalDurationMs;
              totalTokensUsed = execResult.usage.totalTokens;
              totalCostUsd = execResult.cost.totalCostUsd;
            }

            let criticSummary = undefined;

            // Phase 2: Evidence-Bound Cross-Family Critic Loop (only runs after deterministic gates pass!)
            if (gateReport.allPassed && req.enableCriticLoop) {
              const criticResult = await this.criticOrchestrator.runCriticLoop({
                runId: req.runId,
                task,
                authorAdapterKey: effectiveAdapterKey,
                candidateCriticAdapters: req.criticAdapters ?? req.workerAdapters,
                leadAdapterKey: req.leadAdapter,
                enforceCrossFamily: req.enforceCrossFamilyCritic ?? true,
                maxCriticRounds: req.maxCriticRounds ?? 2,
                contractFiles: req.contractFiles,
                gateCommands: req.gateCommands as {
                  gateName: 'typecheck' | 'lint' | 'test' | 'build';
                  command: string;
                }[],
                worktreeHandle: wtHandle,
                baseRef: currentBaseRef,
                initialGateReport: gateReport,
                budgetLedger
              });

              criticSummary = criticResult.summary;
              gateReport = criticResult.finalGateReport;
              filesTouched = criticResult.finalFilesTouched;
              unifiedDiff = criticResult.finalUnifiedDiff;
              totalTokensUsed += criticResult.extraTokensUsed;
              totalCostUsd += criticResult.extraCostUsd;
              totalWallClockMs += criticResult.extraWallClockMs;

              if (req.router && criticSummary.totalFalseAlarmsDiscarded > 0) {
                for (let fIdx = 0; fIdx < criticSummary.totalFalseAlarmsDiscarded; fIdx++) {
                  req.router.recordCausalOutcome({
                    adapterKey: effectiveAdapterKey,
                    family: assignment.modelFamily,
                    taskType: task.type,
                    passed: false,
                    blameCategory: 'critic_false_alarm',
                    costUsd: 0,
                    latencyMs: 0
                  });
                }
              }
            }

            if (gateReport.allPassed) {
              await this.sandboxManager.commitWorkerAttempt(
                wtHandle,
                `feat(${taskId}): ${task.title}`
              );
              this.controlPlane.updateIssueStatus(issueId, 'done', totalCostUsd);
            } else {
              this.controlPlane.updateIssueStatus(issueId, 'blocked', totalCostUsd);
            }

            const summary: TaskDiffSummary = {
              taskId,
              attemptId,
              adapterKey: effectiveAdapterKey,
              branchName: wtHandle.branchName,
              filesTouched,
              unifiedDiff,
              gateReport,
              criticSummary,
              failoverHandoffs,
              wallClockMs: totalWallClockMs,
              tokensUsed: totalTokensUsed,
              costUsd: totalCostUsd
            };

            return summary;
          })
        );

        for (const s of sliceResults) {
          taskSummaries.push(s);
          if (!s.gateReport.allPassed) {
            const finalSnap = budgetLedger.getSnapshot(req.runId);
            const escalated = s.criticSummary?.escalatedToHuman ?? false;
            return {
              disclosureManifest,
              auditLog: this.auditLog,
              report: {
                runId: req.runId,
                status: escalated ? 'escalated_to_human' : 'failed',
                baseSha,
                contractCompiledCleanly,
                autoSerializedConflicts: compiledDag.autoSerializedEdges,
                wavesExecuted: compiledDag.waves,
                taskSummaries,
                combinedUnifiedDiff: '',
                totalWallClockMs: Date.now() - runStart,
                totalTokens: finalSnap.settledTokens,
                totalCostUsd: finalSnap.settledCostUsd
              }
            };
          }
          acceptedBranchesInOrder.push(s.branchName);
        }
      }

      // If there are subsequent waves (e.g. from auto-serialized conflict dependencies),
      // integrate accepted branches so the next wave builds on top of the merged state!
      if (compiledDag.waves.length > 1) {
        const partialIntegration = await this.sandboxManager.integrateBranches(
          `${req.runId}_wave_${waveIdx}`,
          contractCommit.contractSha,
          acceptedBranchesInOrder
        );
        currentBaseRef = partialIntegration.integratedSha;
      }
    }

    // 5. Final Topological Integration & Integrated Gate Verification
    const integration = await this.sandboxManager.integrateBranches(
      req.runId,
      contractCommit.contractSha,
      acceptedBranchesInOrder
    );

    const integratedChecks: GateCheckResult[] = [];
    let integratedAllPassed = true;
    const intGateStart = Date.now();
    for (const spec of req.gateCommands) {
      const check = await this.gateRunner.runSingleCommand(
        spec.gateName,
        spec.command,
        integration.integrationWorktreePath
      );
      integratedChecks.push(check);
      if (!check.passed) {
        integratedAllPassed = false;
        break;
      }
    }

    const integratedGateReport: GateSuiteReport = {
      attemptId: `${req.runId}_integrated`,
      taskId: 'integrated',
      allPassed: integratedAllPassed,
      checks: integratedChecks,
      totalDurationMs: Date.now() - intGateStart
    };

    const finalBudget = budgetLedger.getSnapshot(req.runId);
    const status = integratedAllPassed ? 'done' : 'failed';

    this.auditLog.append(req.runId, 'integrator', 'run.completed', {
      status,
      integratedSha: integration.integratedSha,
      totalCostUsd: finalBudget.settledCostUsd,
      totalTokens: finalBudget.settledTokens
    });

    return {
      disclosureManifest,
      auditLog: this.auditLog,
      report: {
        runId: req.runId,
        status,
        baseSha,
        integratedSha: integration.integratedSha,
        contractCompiledCleanly,
        autoSerializedConflicts: compiledDag.autoSerializedEdges,
        wavesExecuted: compiledDag.waves,
        taskSummaries,
        combinedUnifiedDiff: integration.combinedUnifiedDiff,
        integratedGateReport,
        totalWallClockMs: Date.now() - runStart,
        totalTokens: finalBudget.settledTokens,
        totalCostUsd: finalBudget.settledCostUsd
      }
    };
  }
}
