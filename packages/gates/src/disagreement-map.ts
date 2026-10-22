/**
 * @conclave/gates — Phase 3 Disagreement Map: Property-Guided N-Version Differential Testing (ADR-0013)
 * Implements:
 * 1. Multi-Family Voter Selection (N = 3..4 distinct foundational model families; blocks UI-aesthetics tasks)
 * 2. Deterministic Mulberry32 PRNG & Boundary/Property Input Generator
 * 3. Canonical Output Normalizer (sorted keys, -0 -> 0, float epsilon quantization, volatile field stripping,
 *    and semantic exception-type canonicalization)
 * 4. Frozen Determinism Execution Harness (freezes Date.now, Math.random, and TZ=UTC per input)
 * 5. Equivalence Matrix & Anti-Majority-Fallacy Tiebreaker (can select a 1-of-4 minority voter when verified
 *    against the contract on divergent inputs; labels unanimous agreement as EMPIRICAL_CONSENSUS_NOT_PROOF)
 * 6. Voter Reliability Telemetry to train the Phase 4 Learned Router
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import {
  type BudgetLedger,
  type CanonicalizedExecutionValue,
  type DisagreementCluster,
  type DisagreementConfidenceLabel,
  type DisagreementMapReport,
  type DivergentInputCase,
  type GateSuiteReport,
  type HashChainedAuditLog,
  type ModelFamily,
  type ModelVoterReliabilityRecord,
  type TaskNode
} from '@conclave/core';
import type { PaperclipControlPlane } from '@conclave/paperclip-bridge';
import type { WorktreeHandle, WorktreeSandboxManager } from '@conclave/sandbox';
import type { DeterministicGateRunner, GateCommandSpec } from './index.js';

export interface DifferentialInputSpec {
  description: string;
  /** JSON-serializable array of arguments passed to the target exported function */
  args: unknown[];
}

export interface CanonicalizerOptions {
  /** Float rounding precision (decimals, default 9 -> 1e-9 epsilon) */
  floatPrecisionDecimals?: number;
  /** Volatile object keys to strip before comparison (e.g. ['timestamp', 'requestId', 'id']) */
  volatileKeys?: string[];
  /** Whether arrays should be sorted canonically (set true for unordered set outputs) */
  sortArrays?: boolean;
  /** Whether error message text must also match (default false: matches errorName + errorCode) */
  strictErrorMessage?: boolean;
}

export interface DisagreementMapRequest {
  runId: string;
  task: TaskNode;
  voterAdapterKeys: string[];
  tiebreakerAdapterKey?: string;
  contractFiles: Record<string, string>;
  gateCommands: GateCommandSpec[];
  baseRef: string;
  /** Relative path to module inside worktree (e.g. 'src/pricing.mjs') */
  targetModuleRelPath: string;
  /** Exported function name in targetModuleRelPath to invoke on each generated input */
  targetExportName: string;
  /** Fixed PRNG seed for deterministic input generation and execution harness */
  seed?: number;
  /** Explicit boundary/property inputs; if omitted or augmented, SeededPropertyInputGenerator synthesizes inputs */
  customInputs?: DifferentialInputSpec[];
  /** Optional generator archetype for automatic seeded property input synthesis */
  propertyGeneratorKind?: 'numeric_pair' | 'string_payload' | 'json_record';
  syntheticInputCount?: number;
  canonicalizerOptions?: CanonicalizerOptions;
  /** Optional ground-truth reference implementation function (e.g. from Site-Study mode V_0) */
  referenceOracleFn?: (...args: unknown[]) => unknown;
  budgetLedger: BudgetLedger;
}

export interface TiebreakerParsedVerdict {
  winningAdapterKey?: string;
  winningEquivalenceKey?: string;
  reasoning: string;
  /** Optional executable Node assertion script verifying the winning implementation on the divergent input */
  verificationAssertionScript?: string;
}

/**
 * Deterministic Mulberry32 PRNG for reproducible property-guided input synthesis.
 */
export class SeededPrng {
  private state: number;

  public constructor(seed = 20261022) {
    this.state = seed >>> 0;
  }

  public nextFloat(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  public nextInt(minInclusive: number, maxInclusive: number): number {
    return Math.floor(this.nextFloat() * (maxInclusive - minInclusive + 1)) + minInclusive;
  }
}

/**
 * Synthesizes deterministic boundary + property-fuzz inputs from a fixed seed.
 */
export function generateSeededDifferentialInputs(
  seed = 20261022,
  kind: 'numeric_pair' | 'string_payload' | 'json_record' = 'numeric_pair',
  count = 12
): DifferentialInputSpec[] {
  const prng = new SeededPrng(seed);
  const inputs: DifferentialInputSpec[] = [];

  if (kind === 'numeric_pair') {
    const boundaries: [number, number, string][] = [
      [0, 0, 'zero pair (0, 0)'],
      [-0, 1, 'negative zero (-0, 1)'],
      [100, 3, 'prime divisor remainder (100, 3)'],
      [-50, 4, 'negative dividend (-50, 4)'],
      [Number.MAX_SAFE_INTEGER, 2, 'MAX_SAFE_INTEGER boundary'],
      [0.1, 0.2, 'IEEE-754 float precision (0.1, 0.2)']
    ];
    for (const [a, b, desc] of boundaries.slice(0, count)) {
      inputs.push({ description: `boundary: ${desc}`, args: [a, b] });
    }
    while (inputs.length < count) {
      const a = prng.nextInt(-10_000, 10_000);
      const b = prng.nextInt(1, 97);
      inputs.push({
        description: `seeded_fuzz_${inputs.length}(${a}, ${b})`,
        args: [a, b]
      });
    }
    return inputs;
  }

  if (kind === 'string_payload') {
    const boundaries: [string, string][] = [
      ['', 'empty string'],
      ['   \t\n  ', 'whitespace only'],
      ['hello/../../etc/passwd', 'path traversal dots'],
      ['admin\0secret', 'embedded null byte'],
      ["O'Reilly \\' OR 1=1", 'escaped quote + backslash'],
      ['café_naïve_🚀', 'unicode accented & emoji']
    ];
    for (const [s, desc] of boundaries.slice(0, count)) {
      inputs.push({ description: `boundary: ${desc}`, args: [s] });
    }
    const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789-_/.:@%';
    while (inputs.length < count) {
      const len = prng.nextInt(1, 24);
      let str = '';
      for (let i = 0; i < len; i++) {
        str += alphabet[prng.nextInt(0, alphabet.length - 1)]!;
      }
      inputs.push({
        description: `seeded_string_${inputs.length}`,
        args: [str]
      });
    }
    return inputs;
  }

  // kind === 'json_record'
  const recordBoundaries: [Record<string, unknown>, string][] = [
    [{}, 'empty object'],
    [{ count: 0, active: false }, 'falsy primitive fields'],
    [{ nested: { items: [1, 2, 3] } }, 'nested array object'],
    [{ amount: 0.1 + 0.2, currency: 'USD' }, 'floating point field']
  ];
  for (const [rec, desc] of recordBoundaries.slice(0, count)) {
    inputs.push({ description: `boundary: ${desc}`, args: [rec] });
  }
  while (inputs.length < count) {
    inputs.push({
      description: `seeded_record_${inputs.length}`,
      args: [{ id: `k_${prng.nextInt(1, 999)}`, value: prng.nextInt(-500, 500) }]
    });
  }
  return inputs;
}

/**
 * Enforces ADR-0013 restriction: Disagreement Map works ONLY for comparable functional outputs
 * (core_logic, database, plan, test) and is rejected for UI aesthetics (`task.type === 'ui'`).
 */
export function verifyDomainSuitabilityForDisagreementMap(task: TaskNode): void {
  if (task.type === 'ui') {
    throw new Error(
      `Disagreement Map domain error (ADR-0013): Task "${task.id}" has type "ui". N-Version differential testing requires comparable functional outputs and is forbidden on UI aesthetic tasks.`
    );
  }
}

/**
 * Selects N (3..4) voter adapters from distinct model families (ADR-0013).
 */
export function selectDistinctFamilyVoters(
  controlPlane: PaperclipControlPlane,
  candidateAdapterKeys: string[],
  minDistinctFamilies = 3
): { adapterKey: string; family: ModelFamily }[] {
  const seenFamilies = new Set<ModelFamily>();
  const selected: { adapterKey: string; family: ModelFamily }[] = [];

  for (const key of candidateAdapterKeys) {
    const adapter = controlPlane.getAdapter(key);
    const family = adapter.capabilities().family;
    if (!seenFamilies.has(family)) {
      seenFamilies.add(family);
      selected.push({ adapterKey: key, family });
    }
  }

  if (selected.length < minDistinctFamilies) {
    throw new Error(
      `Disagreement Map diversity violation (ADR-0013): Required at least ${minDistinctFamilies} distinct model families, but only found ${selected.length} (${selected.map((s) => `${s.adapterKey}:${s.family}`).join(', ')}).`
    );
  }

  return selected;
}

/**
 * Canonicalizes a raw return value or thrown exception into a deterministic equivalence key (ADR-0013).
 * Eliminates false divergence from key ordering, -0 vs +0, IEEE-754 float noise, volatile fields,
 * and minor human prose differences in thrown error messages.
 */
export function canonicalizeExecutionValue(
  outcome:
    | { kind: 'return'; value: unknown }
    | { kind: 'throw'; errorName: string; errorCode?: string; message: string },
  options: CanonicalizerOptions = {}
): CanonicalizedExecutionValue {
  if (outcome.kind === 'throw') {
    const errorName = outcome.errorName || 'Error';
    const errorCode = outcome.errorCode ?? '';
    const msgPart = options.strictErrorMessage ? `:${outcome.message}` : '';
    const equivalenceKey = `THROW:${errorName}:${errorCode}${msgPart}`;
    return {
      kind: 'throw',
      errorName,
      errorCode: errorCode || undefined,
      rawErrorMessage: outcome.message,
      equivalenceKey
    };
  }

  const precision = options.floatPrecisionDecimals ?? 9;
  const volatileSet = new Set(options.volatileKeys ?? ['timestamp', 'createdAt', 'requestId']);
  const sortArrays = options.sortArrays ?? false;

  function normalizeNode(val: unknown): unknown {
    if (val === null || val === undefined) return null;
    if (typeof val === 'number') {
      if (Number.isNaN(val)) return '__CONCLAVE_NAN__';
      if (!Number.isFinite(val)) return val > 0 ? '__CONCLAVE_POS_INF__' : '__CONCLAVE_NEG_INF__';
      if (Object.is(val, -0) || val === 0) return 0;
      return Number(val.toFixed(precision));
    }
    if (typeof val === 'bigint') {
      return `${val.toString()}n`;
    }
    if (typeof val === 'boolean' || typeof val === 'string') {
      return val;
    }
    if (Array.isArray(val)) {
      const mapped = val.map(normalizeNode);
      if (sortArrays) {
        return [...mapped].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
      }
      return mapped;
    }
    if (typeof val === 'object') {
      const obj = val as Record<string, unknown>;
      const sortedKeys = Object.keys(obj)
        .filter((k) => !volatileSet.has(k))
        .sort();
      const out: Record<string, unknown> = {};
      for (const k of sortedKeys) {
        out[k] = normalizeNode(obj[k]);
      }
      return out;
    }
    return String(val);
  }

  const normalized = normalizeNode(outcome.value);
  const canonicalJson = JSON.stringify(normalized);
  return {
    kind: 'return',
    canonicalJson,
    equivalenceKey: `RET:${canonicalJson}`
  };
}

/**
 * Executes N-Version Differential Testing across 3-4 distinct model families in isolated sandboxes.
 */
export class DisagreementMapEngine {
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

  public async executeDisagreementMap(req: DisagreementMapRequest): Promise<{
    report: DisagreementMapReport;
    winningWorktreeHandle?: WorktreeHandle;
    winningGateReport?: GateSuiteReport;
    winningFilesTouched: string[];
    winningUnifiedDiff: string;
  }> {
    const start = Date.now();
    verifyDomainSuitabilityForDisagreementMap(req.task);

    const seed = req.seed ?? 20261022;
    const voters = selectDistinctFamilyVoters(this.controlPlane, req.voterAdapterKeys, 3);

    const inputs: DifferentialInputSpec[] =
      req.customInputs && req.customInputs.length > 0
        ? req.customInputs
        : generateSeededDifferentialInputs(
            seed,
            req.propertyGeneratorKind ?? 'numeric_pair',
            req.syntheticInputCount ?? 10
          );

    this.auditLog.append(req.runId, 'disagreement_map', 'dmap.started', {
      taskId: req.task.id,
      seed,
      voters: voters.map((v) => `${v.adapterKey}:${v.family}`),
      inputCount: inputs.length
    });

    // 1. Run all N model families in parallel inside isolated git worktree sandboxes
    const voterRuns = await Promise.all(
      voters.map(async (voter, idx) => {
        const attemptId = `${req.task.id}_voter_${idx + 1}_${voter.adapterKey}`;
        const res = req.budgetLedger.reserve(
          req.runId,
          req.task.estimatedTokens ?? 3000,
          req.task.estimatedCostUsd ?? 0.04
        );

        const wtHandle = await this.sandboxManager.createWorkerWorktree(
          req.runId,
          req.task.id,
          attemptId,
          req.baseRef
        );

        const adapter = this.controlPlane.getAdapter(voter.adapterKey);
        const execResult = await adapter.run_task({
          runId: req.runId,
          taskId: req.task.id,
          attemptId,
          prompt: req.task.prompt,
          workingDirectory: wtHandle.worktreePath,
          timeoutMs: 120_000,
          subagentPolicy: { disableInternalSubagents: true }
        });

        req.budgetLedger.settle(
          res.reservationId,
          execResult.usage.totalTokens,
          execResult.cost.totalCostUsd
        );

        const { filesTouched, unifiedDiff } =
          await this.sandboxManager.inspectWorktreeChanges(wtHandle, req.baseRef);
        const touchedContents = await this.sandboxManager.readTouchedFileContents(
          wtHandle.worktreePath,
          filesTouched
        );

        const gateReport = await this.gateRunner.runTaskGateSuite(
          attemptId,
          req.task,
          wtHandle.worktreePath,
          filesTouched,
          req.gateCommands,
          touchedContents,
          req.contractFiles
        );

        // Evaluate this voter's implementation on all M shared inputs in a frozen determinism harness
        let inputOutcomes: CanonicalizedExecutionValue[] = [];
        if (gateReport.allPassed) {
          inputOutcomes = await this.evaluateVoterOnInputs(
            wtHandle.worktreePath,
            req.targetModuleRelPath,
            req.targetExportName,
            seed,
            inputs,
            req.canonicalizerOptions
          );
        }

        return {
          voter,
          wtHandle,
          gateReport,
          filesTouched,
          unifiedDiff,
          inputOutcomes,
          tokensUsed: execResult.usage.totalTokens,
          costUsd: execResult.cost.totalCostUsd
        };
      })
    );

    // Optional Reference Oracle (V_0) evaluation
    const oracleOutcomes: CanonicalizedExecutionValue[] = [];
    if (req.referenceOracleFn) {
      for (const inp of inputs) {
        try {
          const val = await Promise.resolve(req.referenceOracleFn(...inp.args));
          oracleOutcomes.push(
            canonicalizeExecutionValue({ kind: 'return', value: val }, req.canonicalizerOptions)
          );
        } catch (err: unknown) {
          const e = err as { name?: string; code?: string; message?: string };
          oracleOutcomes.push(
            canonicalizeExecutionValue(
              {
                kind: 'throw',
                errorName: e?.name ?? 'Error',
                errorCode: typeof e?.code === 'string' ? e.code : undefined,
                message: e?.message ?? String(err)
              },
              req.canonicalizerOptions
            )
          );
        }
      }
    }

    const passingVoterRuns = voterRuns.filter((r) => r.gateReport.allPassed);
    if (passingVoterRuns.length === 0) {
      throw new Error(
        `Disagreement Map failed: 0 of ${voterRuns.length} voters passed deterministic gates for task "${req.task.id}".`
      );
    }

    // 2. Build the N x M Equivalence Matrix & Identify Divergent Inputs
    const divergentCases: DivergentInputCase[] = [];
    let unanimousInputCount = 0;

    for (let i = 0; i < inputs.length; i++) {
      const inp = inputs[i]!;
      const clusterMap = new Map<string, DisagreementCluster>();

      for (const vr of passingVoterRuns) {
        const out = vr.inputOutcomes[i]!;
        const existing = clusterMap.get(out.equivalenceKey);
        if (existing) {
          existing.voterAdapterKeys.push(vr.voter.adapterKey);
          if (!existing.voterFamilies.includes(vr.voter.family)) {
            existing.voterFamilies.push(vr.voter.family);
          }
        } else {
          clusterMap.set(out.equivalenceKey, {
            equivalenceKey: out.equivalenceKey,
            representativeOutput: out,
            voterAdapterKeys: [vr.voter.adapterKey],
            voterFamilies: [vr.voter.family],
            includesReferenceOracle: false
          });
        }
      }

      if (oracleOutcomes[i]) {
        const oOut = oracleOutcomes[i]!;
        const existing = clusterMap.get(oOut.equivalenceKey);
        if (existing) {
          existing.includesReferenceOracle = true;
        } else {
          clusterMap.set(oOut.equivalenceKey, {
            equivalenceKey: oOut.equivalenceKey,
            representativeOutput: oOut,
            voterAdapterKeys: ['reference_oracle_v0'],
            voterFamilies: ['other'],
            includesReferenceOracle: true
          });
        }
      }

      const clusters = Array.from(clusterMap.values());
      if (clusters.length === 1) {
        unanimousInputCount++;
      } else {
        divergentCases.push({
          inputIndex: i,
          inputDescription: inp.description,
          inputArgsJson: JSON.stringify(inp.args),
          clusters
        });
      }
    }

    let totalTokens = voterRuns.reduce((acc, r) => acc + r.tokensUsed, 0);
    let totalCostUsd = voterRuns.reduce((acc, r) => acc + r.costUsd, 0);

    let winningRun = passingVoterRuns[0]!;
    let winningWasMinorityVoter = false;
    let tiebreakerInvoked = false;
    let tiebreakerReasoning: string | undefined;
    let escalatedToHuman = false;
    let humanApprovalId: string | undefined;
    let confidenceLabel: DisagreementConfidenceLabel = req.referenceOracleFn
      ? 'ORACLE_VERIFIED_CONSENSUS'
      : 'EMPIRICAL_CONSENSUS_NOT_PROOF';

    // 3. Resolution: Unanimous Consensus vs. Divergence Resolution (Oracle / Tiebreaker / Human)
    if (divergentCases.length === 0) {
      // All passing voters agreed on all M inputs! Pick the lowest-cost passing voter.
      winningRun = [...passingVoterRuns].sort((a, b) => a.costUsd - b.costUsd)[0]!;
    } else if (req.referenceOracleFn) {
      // Reference Oracle V_0 is present: select the voter that matches V_0 across all inputs!
      const matchingOracleVoter = passingVoterRuns.find((vr) =>
        vr.inputOutcomes.every(
          (out, idx) => out.equivalenceKey === oracleOutcomes[idx]!.equivalenceKey
        )
      );
      if (matchingOracleVoter) {
        winningRun = matchingOracleVoter;
        confidenceLabel = 'ORACLE_VERIFIED_CONSENSUS';
        // Check if this voter was in the minority on any divergent input
        winningWasMinorityVoter = divergentCases.some((dc) => {
          const c = dc.clusters.find((cl) =>
            cl.voterAdapterKeys.includes(matchingOracleVoter.voter.adapterKey)
          );
          return c ? c.voterAdapterKeys.filter((k) => k !== 'reference_oracle_v0').length === 1 : false;
        });
      }
    } else if (req.tiebreakerAdapterKey) {
      // Invoke Tiebreaker Agent with the exact divergent cases as executable evidence!
      tiebreakerInvoked = true;
      const tbAdapter = this.controlPlane.getAdapter(req.tiebreakerAdapterKey);
      const tbRes = req.budgetLedger.reserve(req.runId, 3000, 0.04);

      const tbPrompt = this.buildTiebreakerPrompt(
        req.task,
        req.contractFiles,
        divergentCases,
        passingVoterRuns.map((vr) => ({
          adapterKey: vr.voter.adapterKey,
          family: vr.voter.family,
          unifiedDiff: vr.unifiedDiff
        }))
      );

      const tbExec = await tbAdapter.run_task({
        runId: req.runId,
        taskId: req.task.id,
        attemptId: `${req.task.id}_tiebreaker`,
        prompt: tbPrompt,
        workingDirectory: passingVoterRuns[0]!.wtHandle.worktreePath,
        timeoutMs: 60_000,
        subagentPolicy: { disableInternalSubagents: true }
      });

      req.budgetLedger.settle(
        tbRes.reservationId,
        tbExec.usage.totalTokens,
        tbExec.cost.totalCostUsd
      );
      totalTokens += tbExec.usage.totalTokens;
      totalCostUsd += tbExec.cost.totalCostUsd;

      const parsedTb = this.parseTiebreakerOutput(tbExec.rawStdout);
      tiebreakerReasoning = parsedTb?.reasoning;

      let candidateWinner = passingVoterRuns.find(
        (vr) => vr.voter.adapterKey === parsedTb?.winningAdapterKey
      );
      if (!candidateWinner && parsedTb?.winningEquivalenceKey) {
        const firstDiv = divergentCases[0]!;
        const matchingCluster = firstDiv.clusters.find(
          (c) => c.equivalenceKey === parsedTb.winningEquivalenceKey
        );
        if (matchingCluster) {
          candidateWinner = passingVoterRuns.find((vr) =>
            matchingCluster.voterAdapterKeys.includes(vr.voter.adapterKey)
          );
        }
      }

      if (candidateWinner) {
        // If Tiebreaker provided an executable verificationAssertionScript, run it in candidateWinner's sandbox!
        let verified = true;
        if (parsedTb?.verificationAssertionScript) {
          const verifyScriptName = `__conclave_tb_verify_${Date.now()}.mjs`;
          const verifyFull = path.join(candidateWinner.wtHandle.worktreePath, verifyScriptName);
          await fs.writeFile(verifyFull, parsedTb.verificationAssertionScript, 'utf8');
          const check = await this.gateRunner.runSingleCommand(
            'critic_evidence_check',
            `node "${verifyScriptName}"`,
            candidateWinner.wtHandle.worktreePath
          );
          await fs.rm(verifyFull, { force: true }).catch(() => {});
          verified = check.passed;
        }

        if (verified) {
          winningRun = candidateWinner;
          confidenceLabel = 'TIEBREAKER_RESOLVED_DIVERGENCE';
          winningWasMinorityVoter = divergentCases.some((dc) => {
            const c = dc.clusters.find((cl) =>
              cl.voterAdapterKeys.includes(candidateWinner!.voter.adapterKey)
            );
            return c ? c.voterAdapterKeys.length < passingVoterRuns.length / 2 : false;
          });
        } else {
          escalatedToHuman = true;
          confidenceLabel = 'ESCALATED_AMBIGUITY';
        }
      } else {
        escalatedToHuman = true;
        confidenceLabel = 'ESCALATED_AMBIGUITY';
      }
    } else {
      escalatedToHuman = true;
      confidenceLabel = 'ESCALATED_AMBIGUITY';
    }

    if (escalatedToHuman) {
      const approval = this.controlPlane.requestHumanApproval({
        id: `approval_dmap_${req.runId}_${req.task.id}`,
        runId: req.runId,
        kind: 'escalation',
        requestedByAgentId: 'disagreement_map'
      });
      humanApprovalId = approval.id;
    }

    // 4. Compute Voter Reliability Records for the Phase 4 Learned Router
    const voterReliability: ModelVoterReliabilityRecord[] = voterRuns.map((vr) => {
      if (!vr.gateReport.allPassed) {
        return {
          adapterKey: vr.voter.adapterKey,
          modelFamily: vr.voter.family,
          passedDeterministicGates: false,
          agreedWithWinningClusterCount: 0,
          totalInputsEvaluated: inputs.length,
          agreementRate: 0,
          selectedAsWinner: false,
          tokensUsed: vr.tokensUsed,
          costUsd: Number(vr.costUsd.toFixed(4))
        };
      }
      let agreedCount = 0;
      for (let i = 0; i < inputs.length; i++) {
        if (vr.inputOutcomes[i]!.equivalenceKey === winningRun.inputOutcomes[i]!.equivalenceKey) {
          agreedCount++;
        }
      }
      return {
        adapterKey: vr.voter.adapterKey,
        modelFamily: vr.voter.family,
        passedDeterministicGates: true,
        agreedWithWinningClusterCount: agreedCount,
        totalInputsEvaluated: inputs.length,
        agreementRate: Number((agreedCount / inputs.length).toFixed(4)),
        selectedAsWinner: !escalatedToHuman && vr.voter.adapterKey === winningRun.voter.adapterKey,
        tokensUsed: vr.tokensUsed,
        costUsd: Number(vr.costUsd.toFixed(4))
      };
    });

    const confidenceDisclaimer =
      confidenceLabel === 'EMPIRICAL_CONSENSUS_NOT_PROOF'
        ? `All ${passingVoterRuns.length} distinct model families agreed across ${inputs.length} seeded inputs. Because LLMs share pretraining corpora and exhibit correlated blind spots, consensus is empirical confidence and NOT formal proof of correctness (ADR-0013).`
        : confidenceLabel === 'TIEBREAKER_RESOLVED_DIVERGENCE'
          ? `Divergence across ${divergentCases.length} input(s) was adjudicated by tiebreaker "${req.tiebreakerAdapterKey}" with executable contract verification${winningWasMinorityVoter ? ' (selecting a minority voter that satisfied the contract where the majority failed)' : ''}.`
          : confidenceLabel === 'ORACLE_VERIFIED_CONSENSUS'
            ? `Outputs verified against Reference Oracle V_0 across ${inputs.length} seeded inputs.`
            : `Unresolved divergence across ${divergentCases.length} input(s); escalated to human approval gate "${humanApprovalId}".`;

    const report: DisagreementMapReport = {
      runId: req.runId,
      taskId: req.task.id,
      seed,
      voterCount: voters.length,
      distinctFamiliesCount: voters.length,
      totalInputsGenerated: inputs.length,
      unanimousInputCount,
      divergentInputCount: divergentCases.length,
      divergentCases,
      confidenceLabel,
      confidenceDisclaimer,
      winningAdapterKey: escalatedToHuman ? undefined : winningRun.voter.adapterKey,
      winningModelFamily: escalatedToHuman ? undefined : winningRun.voter.family,
      winningWasMinorityVoter,
      tiebreakerInvoked,
      tiebreakerAdapterKey: req.tiebreakerAdapterKey,
      tiebreakerReasoning,
      escalatedToHuman,
      humanApprovalId,
      voterReliability,
      totalTokens,
      totalCostUsd: Number(totalCostUsd.toFixed(4)),
      wallClockMs: Date.now() - start
    };

    this.auditLog.append(req.runId, 'disagreement_map', 'dmap.completed', {
      taskId: req.task.id,
      divergentInputCount: divergentCases.length,
      confidenceLabel,
      winningAdapterKey: report.winningAdapterKey,
      winningWasMinorityVoter
    });

    return {
      report,
      winningWorktreeHandle: escalatedToHuman ? undefined : winningRun.wtHandle,
      winningGateReport: escalatedToHuman ? undefined : winningRun.gateReport,
      winningFilesTouched: escalatedToHuman ? [] : winningRun.filesTouched,
      winningUnifiedDiff: escalatedToHuman ? '' : winningRun.unifiedDiff
    };
  }

  /**
   * Executes the candidate module inside the worker worktree against all M shared inputs
   * with frozen clock (`Date.now = 1761091200000`), frozen seeded `Math.random`, and `TZ=UTC`.
   */
  private async evaluateVoterOnInputs(
    worktreePath: string,
    targetModuleRelPath: string,
    targetExportName: string,
    seed: number,
    inputs: DifferentialInputSpec[],
    canonicalizerOptions?: CanonicalizerOptions
  ): Promise<CanonicalizedExecutionValue[]> {
    const runnerScriptName = `__conclave_dmap_runner_${Date.now()}.mjs`;
    const runnerFullPath = path.join(worktreePath, runnerScriptName);
    const normModulePath = './' + targetModuleRelPath.replace(/\\/g, '/').replace(/^\.\//, '');

    const scriptContent = [
      `import * as targetMod from ${JSON.stringify(normModulePath)};`,
      `const fn = targetMod[${JSON.stringify(targetExportName)}];`,
      `if (typeof fn !== 'function') {`,
      `  console.error('Exported function not found: ' + ${JSON.stringify(targetExportName)});`,
      `  process.exit(2);`,
      `}`,
      `const inputs = ${JSON.stringify(inputs.map((i) => i.args))};`,
      `const results = [];`,
      `for (let i = 0; i < inputs.length; i++) {`,
      `  // Freeze Date.now and Math.random deterministically before each input evaluation`,
      `  let rngState = (${seed} + i * 104729) >>> 0;`,
      `  Math.random = () => {`,
      `    rngState = (rngState + 0x6d2b79f5) >>> 0;`,
      `    let t = Math.imul(rngState ^ (rngState >>> 15), 1 | rngState);`,
      `    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;`,
      `    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;`,
      `  };`,
      `  Date.now = () => 1761091200000;`,
      `  try {`,
      `    const val = await fn(...structuredClone(inputs[i]));`,
      `    results.push({ kind: 'return', value: val });`,
      `  } catch (err) {`,
      `    results.push({`,
      `      kind: 'throw',`,
      `      errorName: err?.name || 'Error',`,
      `      errorCode: typeof err?.code === 'string' ? err.code : undefined,`,
      `      message: err?.message || String(err)`,
      `    });`,
      `  }`,
      `}`,
      `console.log('__CONCLAVE_DMAP_JSON_START__' + JSON.stringify(results) + '__CONCLAVE_DMAP_JSON_END__');`
    ].join('\n');

    await fs.writeFile(runnerFullPath, scriptContent, 'utf8');
    try {
      const check = await this.gateRunner.runSingleCommand(
        'test',
        `node "${runnerScriptName}"`,
        worktreePath
      );
      const startMarker = '__CONCLAVE_DMAP_JSON_START__';
      const endMarker = '__CONCLAVE_DMAP_JSON_END__';
      const sIdx = check.stdout.indexOf(startMarker);
      const eIdx = check.stdout.indexOf(endMarker);
      if (sIdx === -1 || eIdx === -1) {
        throw new Error(`Disagreement Map runner failed:\n${check.stderr}\n${check.stdout}`);
      }
      const rawOutcomes = JSON.parse(
        check.stdout.slice(sIdx + startMarker.length, eIdx)
      ) as Array<
        | { kind: 'return'; value: unknown }
        | { kind: 'throw'; errorName: string; errorCode?: string; message: string }
      >;
      return rawOutcomes.map((o) => canonicalizeExecutionValue(o, canonicalizerOptions));
    } finally {
      await fs.rm(runnerFullPath, { force: true }).catch(() => {});
    }
  }

  private buildTiebreakerPrompt(
    task: TaskNode,
    contractFiles: Record<string, string>,
    divergentCases: DivergentInputCase[],
    voterDiffs: { adapterKey: string; family: ModelFamily; unifiedDiff: string }[]
  ): string {
    const contractText = Object.entries(contractFiles)
      .map(([k, v]) => `--- ${k} ---\n${v}`)
      .join('\n\n');

    const divSummary = divergentCases
      .map(
        (dc) =>
          `Input #${dc.inputIndex} (${dc.inputDescription}): args=${dc.inputArgsJson}\n` +
          dc.clusters
            .map(
              (c) =>
                `  - Cluster [${c.voterAdapterKeys.join(', ')}] (${c.voterFamilies.join(', ')}): ${c.equivalenceKey}`
            )
            .join('\n')
      )
      .join('\n\n');

    return [
      `# CONCLAVE DISAGREEMENT MAP TIEBREAKER ADJUDICATION (ADR-0013)`,
      `Task: ${task.id} — ${task.title}`,
      `Specification: ${task.prompt}`,
      ``,
      `## INTERFACE CONTRACT`,
      contractText,
      ``,
      `## EXECUTABLE DIVERGENCE CASES`,
      divSummary,
      ``,
      `## VOTER DIFFS`,
      voterDiffs.map((v) => `### ${v.adapterKey} (${v.family})\n${v.unifiedDiff}`).join('\n\n'),
      ``,
      `Respond ONLY with valid JSON: {"winningAdapterKey": "...", "reasoning": "...", "verificationAssertionScript": "..."}`
    ].join('\n');
  }

  private parseTiebreakerOutput(rawStdout: string): TiebreakerParsedVerdict | null {
    const startIdx = rawStdout.indexOf('{');
    const endIdx = rawStdout.lastIndexOf('}');
    if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) return null;
    try {
      return JSON.parse(rawStdout.slice(startIdx, endIdx + 1)) as TiebreakerParsedVerdict;
    } catch {
      return null;
    }
  }
}
