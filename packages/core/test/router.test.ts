import { describe, expect, it } from 'vitest';
import {
  inferTaskComplexityTier,
  LearnedRouter,
  type DisagreementMapReport
} from '../src/index.js';

describe('@conclave/core — Phase 4 SOTA Learned Router with Causal-Blame Attribution (ADR-0015)', () => {
  it('starts with cold-start role priors (Claude=core_logic, Codex=database, Agy=ui) and overrides them when empirical pass rate or cost changes', () => {
    const router = new LearnedRouter();
    router.registerAdapter({
      adapterKey: 'claude_local',
      family: 'anthropic',
      defaultCostUsd: 0.04,
      defaultLatencyMs: 3000
    });
    router.registerAdapter({
      adapterKey: 'codex_local',
      family: 'openai',
      defaultCostUsd: 0.035,
      defaultLatencyMs: 2800
    });
    router.registerAdapter({
      adapterKey: 'agy_local',
      family: 'google',
      defaultCostUsd: 0.03,
      defaultLatencyMs: 2500
    });
    router.registerAdapter({
      adapterKey: 'grok_build',
      family: 'xai',
      defaultCostUsd: 0.015,
      defaultLatencyMs: 1800
    });

    const candidates = ['claude_local', 'codex_local', 'agy_local', 'grok_build'];

    // 1. Cold-start selections follow role priors
    const coldCore = router.selectProvider({
      taskType: 'core_logic',
      candidateAdapterKeys: candidates
    });
    expect(coldCore.selectedAdapterKey).toBe('claude_local');
    expect(coldCore.overrodeDefaultRolePrior).toBe(false);

    const coldDb = router.selectProvider({
      taskType: 'database',
      candidateAdapterKeys: candidates
    });
    expect(coldDb.selectedAdapterKey).toBe('codex_local');

    const coldUi = router.selectProvider({
      taskType: 'ui',
      candidateAdapterKeys: candidates
    });
    expect(coldUi.selectedAdapterKey).toBe('agy_local');

    // 2. Suppose claude_local experiences 3 real worker logic failures on core_logic while grok_build succeeds 4 times
    for (let i = 0; i < 3; i++) {
      router.recordCausalOutcome({
        adapterKey: 'claude_local',
        family: 'anthropic',
        taskType: 'core_logic',
        passed: false,
        blameCategory: 'worker_logic_fault',
        costUsd: 0.05,
        latencyMs: 3500
      });
    }
    for (let i = 0; i < 4; i++) {
      router.recordCausalOutcome({
        adapterKey: 'grok_build',
        family: 'xai',
        taskType: 'core_logic',
        passed: true,
        blameCategory: 'worker_logic_fault',
        costUsd: 0.015,
        latencyMs: 1600
      });
    }

    const warmCore = router.selectProvider({
      taskType: 'core_logic',
      candidateAdapterKeys: candidates
    });
    expect(warmCore.selectedAdapterKey).toBe('grok_build');
    expect(warmCore.defaultRolePriorAdapterKey).toBe('claude_local');
    expect(warmCore.overrodeDefaultRolePrior).toBe(true);
  });

  it('enforces Causal-Blame Attribution: never penalizes Worker quality posteriors for planner contract faults, critic false alarms, or 429 rate limits', () => {
    const router = new LearnedRouter();
    router.registerAdapter({
      adapterKey: 'claude_local',
      family: 'anthropic',
      defaultCostUsd: 0.04,
      defaultLatencyMs: 3000
    });

    const before = { ...router.getOrCreateBucket('claude_local', 'core_logic') };

    // Record a Planner Contract Fault
    router.recordCausalOutcome({
      adapterKey: 'claude_local',
      family: 'anthropic',
      taskType: 'core_logic',
      passed: false,
      blameCategory: 'planner_contract_fault',
      costUsd: 0.04,
      latencyMs: 2000
    });

    // Record a Critic False Alarm
    router.recordCausalOutcome({
      adapterKey: 'claude_local',
      family: 'anthropic',
      taskType: 'core_logic',
      passed: false,
      blameCategory: 'critic_false_alarm',
      costUsd: 0.04,
      latencyMs: 2000
    });

    // Record an HTTP 429 Rate Limit Fault at t=1000
    router.recordCausalOutcome({
      adapterKey: 'claude_local',
      family: 'anthropic',
      taskType: 'core_logic',
      passed: false,
      blameCategory: 'environment_or_rate_limit_fault',
      costUsd: 0.01,
      latencyMs: 500,
      retryAfterMs: 30_000,
      nowEpochMs: 1000
    });

    const after = router.getOrCreateBucket('claude_local', 'core_logic');
    // Worker alpha and beta MUST be 100% untouched!
    expect(after.alpha).toBe(before.alpha);
    expect(after.beta).toBe(before.beta);
    expect(after.causalWorkerFaultCount).toBe(0);
    expect(after.ignoredNonWorkerFaultCount).toBe(3);

    // Meanwhile, claude_local is placed in cooldown until t=31000
    const quota = router.getQuotaState('claude_local');
    expect(quota.cooldownUntilEpochMs).toBe(31_000);
    expect(router.getDiagnostics().plannerFaultCount).toBe(1);
    expect(router.getDiagnostics().criticFalseAlarmCount).toBe(1);
  });

  it('ingests Phase 3 Disagreement Map reports to update voter reliability posteriors', () => {
    const router = new LearnedRouter();
    router.registerAdapter({ adapterKey: 'claude_v', family: 'anthropic' });
    router.registerAdapter({ adapterKey: 'codex_v', family: 'openai' });
    router.registerAdapter({ adapterKey: 'grok_v', family: 'xai' });

    const grokBefore = { ...router.getOrCreateBucket('grok_v', 'core_logic') };
    const claudeBefore = { ...router.getOrCreateBucket('claude_v', 'core_logic') };

    const mockReport: DisagreementMapReport = {
      runId: 'run_dmap_1',
      taskId: 'task_dmap',
      seed: 42,
      voterCount: 3,
      distinctFamiliesCount: 3,
      totalInputsGenerated: 1,
      unanimousInputCount: 0,
      divergentInputCount: 1,
      divergentCases: [],
      confidenceLabel: 'TIEBREAKER_RESOLVED_DIVERGENCE',
      confidenceDisclaimer: 'Minority won',
      winningAdapterKey: 'grok_v',
      winningModelFamily: 'xai',
      winningWasMinorityVoter: true,
      tiebreakerInvoked: true,
      tiebreakerAdapterKey: 'agy_tiebreaker',
      tiebreakerReasoning: 'grok_v implemented IEEE-754 round-half-to-even',
      escalatedToHuman: false,
      voterReliability: [
        {
          adapterKey: 'claude_v',
          modelFamily: 'anthropic',
          passedDeterministicGates: true,
          agreedWithWinningClusterCount: 0,
          totalInputsEvaluated: 1,
          agreementRate: 0,
          selectedAsWinner: false,
          tokensUsed: 1000,
          costUsd: 0.03
        },
        {
          adapterKey: 'codex_v',
          modelFamily: 'openai',
          passedDeterministicGates: true,
          agreedWithWinningClusterCount: 0,
          totalInputsEvaluated: 1,
          agreementRate: 0,
          selectedAsWinner: false,
          tokensUsed: 1000,
          costUsd: 0.03
        },
        {
          adapterKey: 'grok_v',
          modelFamily: 'xai',
          passedDeterministicGates: true,
          agreedWithWinningClusterCount: 1,
          totalInputsEvaluated: 1,
          agreementRate: 1.0,
          selectedAsWinner: true,
          tokensUsed: 800,
          costUsd: 0.01
        }
      ],
      totalTokens: 3500,
      totalCostUsd: 0.09,
      wallClockMs: 1500
    };

    router.ingestDisagreementMapReport(mockReport, 'core_logic');

    const grokAfter = router.getOrCreateBucket('grok_v', 'core_logic');
    const claudeAfter = router.getOrCreateBucket('claude_v', 'core_logic');

    expect(grokAfter.alpha).toBeGreaterThan(grokBefore.alpha);
    expect(claudeAfter.beta).toBeGreaterThan(claudeBefore.beta);
  });

  it('supports SOTA Hierarchical Complexity-Tier Routing, Dynamic Budget-Pressure Pareto Scaling, and SHA-256 Persisted State Serialization', () => {
    // 1. Complexity tier inference
    expect(
      inferTaskComplexityTier({
        estimatedTokens: 1500,
        writeGlobs: ['src/util.ts'],
        prompt: 'Format string helper'
      })
    ).toBe('low');

    expect(
      inferTaskComplexityTier({
        estimatedTokens: 9000,
        writeGlobs: ['src/auth/**', 'src/crypto/**', 'src/db/**', 'test/**'],
        importsSymbols: ['a', 'b', 'c'],
        exportsSymbols: ['d', 'e'],
        prompt: 'Implement concurrent OAuth HMAC token rotation mutex'
      })
    ).toBe('high');

    // 2. Hierarchical tier routing + Dynamic Budget-Pressure scaling
    const router = new LearnedRouter({ lambdaCost: 0.2 });
    router.registerAdapter({
      adapterKey: 'claude_local',
      family: 'anthropic',
      defaultCostUsd: 0.18,
      defaultLatencyMs: 5000
    });
    router.registerAdapter({
      adapterKey: 'grok_build',
      family: 'xai',
      defaultCostUsd: 0.015,
      defaultLatencyMs: 1500
    });

    // Give grok_build strong performance on 'low' complexity core_logic
    for (let i = 0; i < 2; i++) {
      router.recordCausalOutcome({
        adapterKey: 'grok_build',
        family: 'xai',
        taskType: 'core_logic',
        complexityTier: 'low',
        passed: true,
        costUsd: 0.015,
        latencyMs: 1500
      });
    }

    // Under tight budget pressure (remainingBudgetRatio = 0.2 -> effectiveLambdaCost = 0.6),
    // router shifts from expensive claude_local ($0.18) to cost-efficient grok_build ($0.015)!
    const tightBudgetPick = router.selectProvider({
      taskType: 'core_logic',
      complexityTier: 'low',
      remainingBudgetRatio: 0.2,
      candidateAdapterKeys: ['claude_local', 'grok_build']
    });
    expect(tightBudgetPick.effectiveLambdaCost).toBe(0.6);
    expect(tightBudgetPick.selectedAdapterKey).toBe('grok_build');

    // 3. Export & Import state with SHA-256 tamper verification
    const snap = router.exportState();
    const restored = new LearnedRouter({ lambdaCost: 0.2 });
    restored.importState(snap);
    expect(
      restored.selectProvider({
        taskType: 'core_logic',
        complexityTier: 'low',
        remainingBudgetRatio: 0.2,
        candidateAdapterKeys: ['claude_local', 'grok_build']
      }).selectedAdapterKey
    ).toBe('grok_build');

    // Tampering with the snapshot must throw an integrity error
    const tampered = { ...snap, plannerFaultCount: 999 };
    expect(() => restored.importState(tampered)).toThrow(/integrity verification failed/);
  });
});
