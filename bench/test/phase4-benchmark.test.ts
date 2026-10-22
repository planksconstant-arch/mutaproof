import { describe, expect, it } from 'vitest';
import { runPhase4BenchmarkSuite } from '../run-phase4-benchmark.js';

describe('@conclave/bench — Phase 4 Gate Verification (Learned Router & Zero-Transcript Failover)', () => {
  it('passes all 6 failover & learned routing scenarios with zero lost work, zero transcript leakage, and causal-blame posterior protection', async () => {
    const summary = await runPhase4BenchmarkSuite();

    expect(summary.scenarioCount).toBe(6);
    expect(summary.succeededCount).toBe(6);
    expect(summary.zeroLostWorkCount).toBe(6);
    expect(summary.zeroTranscriptLeakageCount).toBe(6);
    expect(summary.causalBlameProtectedCount).toBe(6);
    expect(summary.claudeToCodexFailoverPassed).toBe(true);
    expect(summary.codexToAgyFailoverPassed).toBe(true);
    expect(summary.multiHopCascadeFailoverPassed).toBe(true);
    expect(summary.learnedPriorOverridePassed).toBe(true);
    expect(summary.maxObservedHandoffTokens).toBeLessThan(1000);
    expect(summary.gate4CriteriaPassed).toBe(true);
  });
});
