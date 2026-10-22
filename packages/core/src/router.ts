/**
 * @conclave/core — Phase 4 SOTA Learned Router with Causal-Blame Attribution (ADR-0015)
 *
 * Implements:
 * 1. Contextual Thompson Sampling & Posterior Mean Beta-Bernoulli Bandit per (adapterKey, TaskType)
 * 2. Hierarchical Empirical-Bayes Complexity-Stratified Routing (`inferTaskComplexityTier`: 'low' | 'medium' | 'high')
 *    shrinking fine-grained tier posteriors toward parent taskType posteriors when sample count is small.
 * 3. Dynamic Budget-Pressure & Deadline-Aware Pareto Scaling: scales lambdaCost and lambdaLatency
 *    inversely with remaining budget/time slack so tight budgets automatically shift to cost-efficient models.
 * 4. Cold-start Role Priors (Claude=core_logic, Codex=database/infra, Antigravity=ui, Grok/Muse=test)
 *    that empirical evidence automatically overrides (`overrodeDefaultRolePrior`).
 * 5. Non-stationary Exponential Decay (gamma = 0.98) so model regressions/improvements adapt rapidly.
 * 6. Causal-Blame Attribution: Worker posteriors are NEVER penalized for Planner contract flaws,
 *    Critic false alarms, or Provider 429 rate limits.
 * 7. Direct Phase 3 Disagreement Map feedback loop (`ingestDisagreementMapReport`).
 * 8. Tamper-Evident Cross-Run State Persistence (`exportState` / `importState` with SHA-256 verification).
 */

import crypto from 'node:crypto';
import type {
  BlameCategory,
  DisagreementMapReport,
  ModelFamily,
  ProviderQuotaState,
  RouterCandidateDecision,
  RouterPosteriorBucket,
  RouterSelectionResult,
  TaskComplexityTier,
  TaskNode,
  TaskType
} from './types.js';

export interface RouterConfig {
  /** Weight on normalized expected cost in [0, 1] (default: 0.20) */
  lambdaCost?: number;
  /** Weight on normalized expected latency in [0, 1] (default: 0.10) */
  lambdaLatency?: number;
  /** Normalization ceiling for task cost in USD (default: $0.25) */
  maxReferenceCostUsd?: number;
  /** Normalization ceiling for task latency in ms (default: 60_000ms) */
  maxReferenceLatencyMs?: number;
  /** Exponential forgetting factor per observation for non-stationary adaptation (default: 0.98) */
  decayGamma?: number;
  /** Base cooldown duration on 429 when Retry-After header is absent (default: 15_000ms) */
  baseCooldownMs?: number;
  /** Maximum cooldown cap (default: 300_000ms) */
  maxCooldownMs?: number;
  /** Hierarchical Empirical-Bayes shrinkage pseudocount kappa (default: 3.0) */
  hierarchicalShrinkageKappa?: number;
}

export interface AdapterRegistrationInfo {
  adapterKey: string;
  family: ModelFamily;
  defaultCostUsd?: number;
  defaultLatencyMs?: number;
  maxConcurrentRequests?: number;
}

export interface CausalOutcomeInput {
  adapterKey: string;
  family: ModelFamily;
  taskType: TaskType;
  complexityTier?: TaskComplexityTier;
  passed: boolean;
  blameCategory?: BlameCategory;
  costUsd: number;
  latencyMs: number;
  /** Optional Retry-After milliseconds if blameCategory === 'environment_or_rate_limit_fault' */
  retryAfterMs?: number;
  nowEpochMs?: number;
}

export interface SelectProviderRequest {
  taskType: TaskType;
  complexityTier?: TaskComplexityTier;
  candidateAdapterKeys: string[];
  excludedProviders?: string[];
  /** Remaining fraction of run budget in (0, 1]; tight budgets (< 0.5) automatically boost cost sensitivity */
  remainingBudgetRatio?: number;
  /** Remaining fraction of wall-clock deadline in (0, 1]; tight deadlines (< 0.5) automatically boost latency sensitivity */
  remainingTimeRatio?: number;
  /** If true, uses seeded Thompson Sampling from Beta(alpha, beta); otherwise uses posterior mean */
  useThompsonSampling?: boolean;
  seed?: number;
  nowEpochMs?: number;
}

export interface PersistedRouterSnapshot {
  schemaVersion: '1.0';
  plannerFaultCount: number;
  criticFalseAlarmCount: number;
  adapters: AdapterRegistrationInfo[];
  buckets: RouterPosteriorBucket[];
  tierBuckets: RouterPosteriorBucket[];
  integritySha256: string;
}

/**
 * Infers a task's structural complexity tier ('low' | 'medium' | 'high') from its token estimate,
 * file-ownership breadth, cross-module symbol coupling, and domain risk keywords.
 */
export function inferTaskComplexityTier(
  task: Pick<
    TaskNode,
    'estimatedTokens' | 'writeGlobs' | 'importsSymbols' | 'exportsSymbols' | 'prompt'
  >
): TaskComplexityTier {
  let score = 0;
  const tokens = task.estimatedTokens ?? 3000;
  if (tokens >= 8000) score += 2;
  else if (tokens >= 4000) score += 1;

  if (task.writeGlobs.length >= 4) score += 2;
  else if (task.writeGlobs.length >= 2) score += 1;

  const symbolCount = (task.importsSymbols?.length ?? 0) + (task.exportsSymbols?.length ?? 0);
  if (symbolCount >= 5) score += 2;
  else if (symbolCount >= 2) score += 1;

  if (
    /\b(crypto|hmac|jwt|oauth|concurrent|mutex|deadlock|migration|transaction|distributed|parser|compiler)\b/i.test(
      task.prompt
    )
  ) {
    score += 2;
  }

  if (score >= 4) return 'high';
  if (score >= 2) return 'medium';
  return 'low';
}

/**
 * Deterministic PRNG (Mulberry32) + Marsaglia-Tsang Gamma sampler for reproducible Thompson Sampling
 */
class DeterministicPrng {
  private state: number;

  public constructor(seed: number) {
    this.state = seed >>> 0 || 0x6d2b79f5;
  }

  public nextUniform(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  public nextStandardNormal(): number {
    const u1 = Math.max(1e-12, this.nextUniform());
    const u2 = this.nextUniform();
    return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
  }

  public sampleGamma(shape: number): number {
    if (shape < 1) {
      const u = Math.max(1e-12, this.nextUniform());
      return this.sampleGamma(shape + 1) * Math.pow(u, 1 / shape);
    }
    const d = shape - 1 / 3;
    const c = 1 / Math.sqrt(9 * d);
    for (let iter = 0; iter < 1000; iter++) {
      let x = 0;
      let v = 0;
      do {
        x = this.nextStandardNormal();
        v = 1 + c * x;
      } while (v <= 0);
      v = v * v * v;
      const u = Math.max(1e-12, this.nextUniform());
      if (u < 1 - 0.0331 * x * x * x * x) {
        return d * v;
      }
      if (Math.log(u) < 0.5 * x * x + d * (1 - v + Math.log(v))) {
        return d * v;
      }
    }
    return shape;
  }

  public sampleBeta(alpha: number, beta: number): number {
    const x = this.sampleGamma(Math.max(0.1, alpha));
    const y = this.sampleGamma(Math.max(0.1, beta));
    if (x + y <= 0) return 0.5;
    return x / (x + y);
  }
}

/**
 * Cold-start role priors (PROMPT.md §CORE FEATURES #5:
 * "roles (Claude=core logic, GPT=DB/infra, Antigravity=UI) are defaults the router may override")
 */
export function isDefaultRolePriorMatch(
  adapterKey: string,
  family: ModelFamily,
  taskType: TaskType
): boolean {
  const keyLower = adapterKey.toLowerCase();
  switch (taskType) {
    case 'plan':
    case 'core_logic':
    case 'site_study_spec':
      return family === 'anthropic' || keyLower.includes('claude');
    case 'database':
      return family === 'openai' || keyLower.includes('codex') || keyLower.includes('gpt');
    case 'ui':
      return family === 'google' || keyLower.includes('agy') || keyLower.includes('gemini');
    case 'test':
      return (
        family === 'xai' ||
        family === 'meta' ||
        keyLower.includes('grok') ||
        keyLower.includes('muse')
      );
    case 'critic':
      return family === 'google' || family === 'openai';
    case 'tiebreaker':
      return family === 'anthropic' || family === 'google';
  }
}

export class LearnedRouter {
  private readonly config: Required<RouterConfig>;
  private readonly adapters = new Map<string, AdapterRegistrationInfo>();
  private readonly buckets = new Map<string, RouterPosteriorBucket>();
  private readonly tierBuckets = new Map<string, RouterPosteriorBucket>();
  private readonly quotaStates = new Map<string, ProviderQuotaState>();
  private plannerFaultCount = 0;
  private criticFalseAlarmCount = 0;

  public constructor(config: RouterConfig = {}) {
    this.config = {
      lambdaCost: config.lambdaCost ?? 0.2,
      lambdaLatency: config.lambdaLatency ?? 0.1,
      maxReferenceCostUsd: config.maxReferenceCostUsd ?? 0.25,
      maxReferenceLatencyMs: config.maxReferenceLatencyMs ?? 60_000,
      decayGamma: config.decayGamma ?? 0.98,
      baseCooldownMs: config.baseCooldownMs ?? 15_000,
      maxCooldownMs: config.maxCooldownMs ?? 300_000,
      hierarchicalShrinkageKappa: config.hierarchicalShrinkageKappa ?? 3.0
    };
  }

  public registerAdapter(info: AdapterRegistrationInfo): void {
    this.adapters.set(info.adapterKey, info);
    if (!this.quotaStates.has(info.adapterKey)) {
      this.quotaStates.set(info.adapterKey, {
        adapterKey: info.adapterKey,
        family: info.family,
        healthy: true,
        cooldownUntilEpochMs: 0,
        consecutiveRateLimits: 0,
        activeRequests: 0,
        maxConcurrentRequests: info.maxConcurrentRequests ?? 8
      });
    }
  }

  private bucketKey(adapterKey: string, taskType: TaskType): string {
    return `${adapterKey}::${taskType}`;
  }

  private tierBucketKey(
    adapterKey: string,
    taskType: TaskType,
    complexityTier: TaskComplexityTier
  ): string {
    return `${adapterKey}::${taskType}::${complexityTier}`;
  }

  public getOrCreateBucket(adapterKey: string, taskType: TaskType): RouterPosteriorBucket {
    const key = this.bucketKey(adapterKey, taskType);
    const existing = this.buckets.get(key);
    if (existing) {
      return existing;
    }

    const info = this.adapters.get(adapterKey) ?? {
      adapterKey,
      family: 'other' as ModelFamily,
      defaultCostUsd: 0.03,
      defaultLatencyMs: 2500
    };

    const isRoleDefault = isDefaultRolePriorMatch(adapterKey, info.family, taskType);
    // Role default starts with mild prior Beta(3.2, 1.0) -> E[p] = 0.762;
    // non-default starts with Beta(2.2, 1.4) -> E[p] = 0.611 so a few real outcomes easily override it!
    const alpha = isRoleDefault ? 3.2 : 2.2;
    const beta = isRoleDefault ? 1.0 : 1.4;

    const created: RouterPosteriorBucket = {
      adapterKey,
      family: info.family,
      taskType,
      alpha,
      beta,
      emaCostUsd: info.defaultCostUsd ?? 0.03,
      emaLatencyMs: info.defaultLatencyMs ?? 2500,
      totalAttempts: 0,
      causalWorkerFaultCount: 0,
      ignoredNonWorkerFaultCount: 0
    };
    this.buckets.set(key, created);
    return created;
  }

  public getOrCreateTierBucket(
    adapterKey: string,
    taskType: TaskType,
    complexityTier: TaskComplexityTier
  ): RouterPosteriorBucket {
    const key = this.tierBucketKey(adapterKey, taskType, complexityTier);
    const existing = this.tierBuckets.get(key);
    if (existing) {
      return existing;
    }
    const parent = this.getOrCreateBucket(adapterKey, taskType);
    const created: RouterPosteriorBucket = {
      adapterKey,
      family: parent.family,
      taskType,
      complexityTier,
      alpha: parent.alpha,
      beta: parent.beta,
      emaCostUsd: parent.emaCostUsd,
      emaLatencyMs: parent.emaLatencyMs,
      totalAttempts: 0,
      causalWorkerFaultCount: 0,
      ignoredNonWorkerFaultCount: 0
    };
    this.tierBuckets.set(key, created);
    return created;
  }

  public getQuotaState(adapterKey: string): ProviderQuotaState {
    const existing = this.quotaStates.get(adapterKey);
    if (existing) {
      return existing;
    }
    const info = this.adapters.get(adapterKey);
    const created: ProviderQuotaState = {
      adapterKey,
      family: info?.family ?? 'other',
      healthy: true,
      cooldownUntilEpochMs: 0,
      consecutiveRateLimits: 0,
      activeRequests: 0,
      maxConcurrentRequests: info?.maxConcurrentRequests ?? 8
    };
    this.quotaStates.set(adapterKey, created);
    return created;
  }

  /**
   * Updates live quota/health telemetry for an adapter (e.g., from ProviderAdapter.report_limits() or health()).
   */
  public updateProviderQuotaState(
    adapterKey: string,
    patch: Partial<Omit<ProviderQuotaState, 'adapterKey' | 'family'>>
  ): ProviderQuotaState {
    const state = this.getQuotaState(adapterKey);
    Object.assign(state, patch);
    return { ...state };
  }

  /**
   * Places a provider into an immediate cooldown window after a 429 rate-limit or transient outage.
   */
  public recordRateLimitOrOutage(
    adapterKey: string,
    retryAfterMs?: number,
    reason = 'HTTP 429 rate limit',
    nowEpochMs = Date.now()
  ): ProviderQuotaState {
    const state = this.getQuotaState(adapterKey);
    state.consecutiveRateLimits += 1;
    const backoffMs =
      retryAfterMs !== undefined && retryAfterMs > 0
        ? retryAfterMs
        : Math.min(
            this.config.maxCooldownMs,
            this.config.baseCooldownMs * Math.pow(2, state.consecutiveRateLimits - 1)
          );
    state.cooldownUntilEpochMs = Math.max(state.cooldownUntilEpochMs, nowEpochMs + backoffMs);
    state.lastErrorReason = reason;
    return { ...state };
  }

  /**
   * Records a task outcome with Causal-Blame Attribution (ADR-0015 §2).
   * - If passed === true: decays prior and increments Worker alpha (+1.0), resets consecutiveRateLimits,
   *   and updates EMA cost & latency (plus optional complexityTier sub-bucket).
   * - If passed === false:
   *   - 'worker_logic_fault' (default): decays prior and increments Worker beta (+1.0).
   *   - 'planner_contract_fault': increments plannerFaultCount & bucket.ignoredNonWorkerFaultCount;
   *     NEVER penalizes Worker alpha/beta.
   *   - 'critic_false_alarm': increments criticFalseAlarmCount & bucket.ignoredNonWorkerFaultCount;
   *     NEVER penalizes Worker alpha/beta.
   *   - 'environment_or_rate_limit_fault': triggers provider cooldown window and increments
   *     bucket.ignoredNonWorkerFaultCount; NEVER penalizes Worker alpha/beta.
   */
  public recordCausalOutcome(input: CausalOutcomeInput): RouterPosteriorBucket {
    if (!this.adapters.has(input.adapterKey)) {
      this.registerAdapter({
        adapterKey: input.adapterKey,
        family: input.family,
        defaultCostUsd: input.costUsd,
        defaultLatencyMs: input.latencyMs
      });
    }

    const bucket = this.getOrCreateBucket(input.adapterKey, input.taskType);
    const tierBucket = input.complexityTier
      ? this.getOrCreateTierBucket(input.adapterKey, input.taskType, input.complexityTier)
      : undefined;
    const quota = this.getQuotaState(input.adapterKey);
    const gamma = this.config.decayGamma;

    if (input.passed) {
      bucket.alpha = 1.0 + (bucket.alpha - 1.0) * gamma + 1.0;
      bucket.beta = 1.0 + (bucket.beta - 1.0) * gamma;
      bucket.totalAttempts += 1;
      quota.consecutiveRateLimits = 0;
      this.updateEmaCostAndLatency(bucket, input.costUsd, input.latencyMs);

      if (tierBucket) {
        tierBucket.alpha = 1.0 + (tierBucket.alpha - 1.0) * gamma + 1.0;
        tierBucket.beta = 1.0 + (tierBucket.beta - 1.0) * gamma;
        tierBucket.totalAttempts += 1;
        this.updateEmaCostAndLatency(tierBucket, input.costUsd, input.latencyMs);
      }
      return { ...bucket };
    }

    const blame: BlameCategory = input.blameCategory ?? 'worker_logic_fault';
    if (blame === 'worker_logic_fault') {
      bucket.alpha = 1.0 + (bucket.alpha - 1.0) * gamma;
      bucket.beta = 1.0 + (bucket.beta - 1.0) * gamma + 1.0;
      bucket.totalAttempts += 1;
      bucket.causalWorkerFaultCount += 1;
      this.updateEmaCostAndLatency(bucket, input.costUsd, input.latencyMs);

      if (tierBucket) {
        tierBucket.alpha = 1.0 + (tierBucket.alpha - 1.0) * gamma;
        tierBucket.beta = 1.0 + (tierBucket.beta - 1.0) * gamma + 1.0;
        tierBucket.totalAttempts += 1;
        tierBucket.causalWorkerFaultCount += 1;
        this.updateEmaCostAndLatency(tierBucket, input.costUsd, input.latencyMs);
      }
    } else if (blame === 'planner_contract_fault') {
      this.plannerFaultCount += 1;
      bucket.ignoredNonWorkerFaultCount += 1;
      if (tierBucket) tierBucket.ignoredNonWorkerFaultCount += 1;
    } else if (blame === 'critic_false_alarm') {
      this.criticFalseAlarmCount += 1;
      bucket.ignoredNonWorkerFaultCount += 1;
      if (tierBucket) tierBucket.ignoredNonWorkerFaultCount += 1;
    } else if (blame === 'environment_or_rate_limit_fault') {
      bucket.ignoredNonWorkerFaultCount += 1;
      if (tierBucket) tierBucket.ignoredNonWorkerFaultCount += 1;
      this.recordRateLimitOrOutage(
        input.adapterKey,
        input.retryAfterMs,
        'Rate limit or transient environment fault',
        input.nowEpochMs ?? Date.now()
      );
    }

    return { ...bucket };
  }

  private updateEmaCostAndLatency(
    bucket: RouterPosteriorBucket,
    costUsd: number,
    latencyMs: number
  ): void {
    const emaWeight = 0.35;
    if (bucket.totalAttempts <= 1) {
      bucket.emaCostUsd = costUsd;
      bucket.emaLatencyMs = latencyMs;
    } else {
      bucket.emaCostUsd = (1 - emaWeight) * bucket.emaCostUsd + emaWeight * costUsd;
      bucket.emaLatencyMs = (1 - emaWeight) * bucket.emaLatencyMs + emaWeight * latencyMs;
    }
  }

  /**
   * Direct feedback loop from Phase 3 Disagreement Map (PROMPT.md:
   * "The map also teaches the router. Over time you learn which models are reliable on which kinds of tasks.")
   */
  public ingestDisagreementMapReport(
    report: DisagreementMapReport,
    taskType: TaskType,
    complexityTier?: TaskComplexityTier
  ): void {
    for (const voter of report.voterReliability) {
      const agreedWithWinner =
        voter.passedDeterministicGates &&
        (voter.selectedAsWinner || voter.agreementRate >= 0.9999);
      this.recordCausalOutcome({
        adapterKey: voter.adapterKey,
        family: voter.modelFamily,
        taskType,
        complexityTier,
        passed: agreedWithWinner,
        blameCategory: 'worker_logic_fault',
        costUsd: voter.costUsd,
        latencyMs: Math.max(100, Math.round(report.wallClockMs / Math.max(1, report.voterCount)))
      });
    }
  }

  /**
   * Selects the highest-utility eligible provider for a task type using hierarchical empirical-Bayes
   * posteriors, dynamic budget-pressure cost/latency trade-offs, and live quota/cooldown state.
   */
  public selectProvider(req: SelectProviderRequest): RouterSelectionResult {
    const now = req.nowEpochMs ?? Date.now();
    const excludedSet = new Set((req.excludedProviders ?? []).map((x) => x.toLowerCase()));
    const prng = new DeterministicPrng(req.seed ?? 42);

    // Dynamic Budget-Pressure & Deadline-Aware Pareto Scaling:
    // As remainingBudgetRatio or remainingTimeRatio drops toward 0, cost/latency penalties scale up smoothly (up to 3x).
    const budgetSlack = Math.max(0.15, Math.min(1.0, req.remainingBudgetRatio ?? 1.0));
    const timeSlack = Math.max(0.15, Math.min(1.0, req.remainingTimeRatio ?? 1.0));
    const effectiveLambdaCost = Number(
      (this.config.lambdaCost * Math.min(3.0, 1.0 / budgetSlack)).toFixed(4)
    );
    const effectiveLambdaLatency = Number(
      (this.config.lambdaLatency * Math.min(3.0, 1.0 / timeSlack)).toFixed(4)
    );

    const decisions: RouterCandidateDecision[] = [];
    let defaultRolePriorAdapterKey: string | undefined;

    for (const adapterKey of req.candidateAdapterKeys) {
      const parentBucket = this.getOrCreateBucket(adapterKey, req.taskType);
      const quota = this.getQuotaState(adapterKey);

      if (
        defaultRolePriorAdapterKey === undefined &&
        isDefaultRolePriorMatch(adapterKey, parentBucket.family, req.taskType)
      ) {
        defaultRolePriorAdapterKey = adapterKey;
      }

      let eligible = true;
      let exclusionReason: RouterCandidateDecision['exclusionReason'];

      if (
        excludedSet.has(adapterKey.toLowerCase()) ||
        excludedSet.has(parentBucket.family.toLowerCase())
      ) {
        eligible = false;
        exclusionReason = 'user_excluded';
      } else if (!quota.healthy) {
        eligible = false;
        exclusionReason = 'unhealthy';
      } else if (quota.cooldownUntilEpochMs > now) {
        eligible = false;
        exclusionReason = 'in_cooldown';
      } else if (
        (quota.remainingRequests !== undefined && quota.remainingRequests <= 0) ||
        (quota.remainingTokens !== undefined && quota.remainingTokens <= 0)
      ) {
        eligible = false;
        exclusionReason = 'quota_exhausted';
      } else if (quota.activeRequests >= quota.maxConcurrentRequests) {
        eligible = false;
        exclusionReason = 'concurrency_capped';
      }

      // Compute Hierarchical Empirical-Bayes Posterior if complexityTier is requested
      const parentMean = parentBucket.alpha / (parentBucket.alpha + parentBucket.beta);
      let posteriorMeanPassProb = parentMean;
      let effectiveAlpha = parentBucket.alpha;
      let effectiveBeta = parentBucket.beta;
      let effectiveCostUsd = parentBucket.emaCostUsd;
      let effectiveLatencyMs = parentBucket.emaLatencyMs;

      if (req.complexityTier) {
        const tierBucket = this.getOrCreateTierBucket(adapterKey, req.taskType, req.complexityTier);
        if (tierBucket.totalAttempts > 0) {
          const w =
            tierBucket.totalAttempts /
            (tierBucket.totalAttempts + this.config.hierarchicalShrinkageKappa);
          const tierMean = tierBucket.alpha / (tierBucket.alpha + tierBucket.beta);
          posteriorMeanPassProb = w * tierMean + (1 - w) * parentMean;
          effectiveAlpha = w * tierBucket.alpha + (1 - w) * parentBucket.alpha;
          effectiveBeta = w * tierBucket.beta + (1 - w) * parentBucket.beta;
          effectiveCostUsd = w * tierBucket.emaCostUsd + (1 - w) * parentBucket.emaCostUsd;
          effectiveLatencyMs = w * tierBucket.emaLatencyMs + (1 - w) * parentBucket.emaLatencyMs;
        }
      }

      const sampledPassProb = req.useThompsonSampling
        ? prng.sampleBeta(effectiveAlpha, effectiveBeta)
        : posteriorMeanPassProb;

      const normalizedCostPenalty =
        effectiveLambdaCost * Math.min(1.5, effectiveCostUsd / this.config.maxReferenceCostUsd);
      const normalizedLatencyPenalty =
        effectiveLambdaLatency *
        Math.min(1.5, effectiveLatencyMs / this.config.maxReferenceLatencyMs);

      const finalUtilityScore =
        sampledPassProb - normalizedCostPenalty - normalizedLatencyPenalty;

      decisions.push({
        adapterKey,
        family: parentBucket.family,
        eligible,
        exclusionReason,
        posteriorMeanPassProb: Number(posteriorMeanPassProb.toFixed(4)),
        sampledPassProb: Number(sampledPassProb.toFixed(4)),
        emaCostUsd: Number(effectiveCostUsd.toFixed(4)),
        emaLatencyMs: Math.round(effectiveLatencyMs),
        normalizedCostPenalty: Number(normalizedCostPenalty.toFixed(4)),
        normalizedLatencyPenalty: Number(normalizedLatencyPenalty.toFixed(4)),
        finalUtilityScore: Number(finalUtilityScore.toFixed(4))
      });
    }

    const eligibleDecisions = decisions
      .filter((d) => d.eligible)
      .sort((a, b) => b.finalUtilityScore - a.finalUtilityScore);

    if (eligibleDecisions.length === 0) {
      const reasons = decisions
        .map((d) => `${d.adapterKey}:${d.exclusionReason ?? 'ineligible'}`)
        .join(', ');
      throw new Error(
        `No eligible provider available for taskType="${req.taskType}" (${reasons}).`
      );
    }

    const winner = eligibleDecisions[0]!;
    const overrodeDefaultRolePrior =
      defaultRolePriorAdapterKey !== undefined &&
      winner.adapterKey !== defaultRolePriorAdapterKey;

    return {
      taskType: req.taskType,
      complexityTier: req.complexityTier,
      effectiveLambdaCost,
      effectiveLambdaLatency,
      selectedAdapterKey: winner.adapterKey,
      selectedFamily: winner.family,
      defaultRolePriorAdapterKey,
      overrodeDefaultRolePrior,
      decisions
    };
  }

  /**
   * Exports a tamper-evident SHA-256 signed snapshot of all learned posteriors for cross-run persistence.
   */
  public exportState(): PersistedRouterSnapshot {
    const payload = {
      schemaVersion: '1.0' as const,
      plannerFaultCount: this.plannerFaultCount,
      criticFalseAlarmCount: this.criticFalseAlarmCount,
      adapters: Array.from(this.adapters.values()).map((a) => ({ ...a })),
      buckets: Array.from(this.buckets.values()).map((b) => ({ ...b })),
      tierBuckets: Array.from(this.tierBuckets.values()).map((tb) => ({ ...tb }))
    };
    const integritySha256 = crypto
      .createHash('sha256')
      .update(JSON.stringify(payload), 'utf8')
      .digest('hex');

    return {
      ...payload,
      integritySha256
    };
  }

  /**
   * Restores learned router posteriors from a persisted snapshot after verifying its SHA-256 integrity hash.
   */
  public importState(snapshot: PersistedRouterSnapshot): void {
    const payload = {
      schemaVersion: snapshot.schemaVersion,
      plannerFaultCount: snapshot.plannerFaultCount,
      criticFalseAlarmCount: snapshot.criticFalseAlarmCount,
      adapters: snapshot.adapters,
      buckets: snapshot.buckets,
      tierBuckets: snapshot.tierBuckets
    };
    const expectedHash = crypto
      .createHash('sha256')
      .update(JSON.stringify(payload), 'utf8')
      .digest('hex');

    if (expectedHash !== snapshot.integritySha256) {
      throw new Error(
        `PersistedRouterSnapshot integrity verification failed: expected ${expectedHash}, got ${snapshot.integritySha256}`
      );
    }

    this.plannerFaultCount = snapshot.plannerFaultCount;
    this.criticFalseAlarmCount = snapshot.criticFalseAlarmCount;
    this.adapters.clear();
    this.buckets.clear();
    this.tierBuckets.clear();

    for (const adapter of snapshot.adapters) {
      this.registerAdapter({ ...adapter });
    }
    for (const b of snapshot.buckets) {
      this.buckets.set(this.bucketKey(b.adapterKey, b.taskType), { ...b });
    }
    for (const tb of snapshot.tierBuckets) {
      if (tb.complexityTier) {
        this.tierBuckets.set(
          this.tierBucketKey(tb.adapterKey, tb.taskType, tb.complexityTier),
          { ...tb }
        );
      }
    }
  }

  public getDiagnostics(): {
    plannerFaultCount: number;
    criticFalseAlarmCount: number;
    buckets: RouterPosteriorBucket[];
    tierBuckets: RouterPosteriorBucket[];
    quotaStates: ProviderQuotaState[];
  } {
    return {
      plannerFaultCount: this.plannerFaultCount,
      criticFalseAlarmCount: this.criticFalseAlarmCount,
      buckets: Array.from(this.buckets.values()).map((b) => ({ ...b })),
      tierBuckets: Array.from(this.tierBuckets.values()).map((tb) => ({ ...tb })),
      quotaStates: Array.from(this.quotaStates.values()).map((q) => ({ ...q }))
    };
  }
}
