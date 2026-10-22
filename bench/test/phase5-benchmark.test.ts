import { describe, expect, it } from 'vitest';
import { runPhase5BenchmarkSuite } from '../run-phase5-benchmark.js';

describe('@conclave/bench — Phase 5 Gate Verification (7-Adapter Conformance Matrix & Anti-Fanout Watchdog)', () => {
  it('verifies all 7 adapters pass the 5-method conformance suite, sub-agent fan-out is disabled/bounded, Muse geo-restrictions are enforced, and OpenClaw front door works', async () => {
    const summary = await runPhase5BenchmarkSuite();

    expect(summary.adapterCount).toBe(7);
    expect(summary.allFiveMethodsPassedCount).toBe(7);
    expect(summary.subagentFanoutBoundedCount).toBe(7);
    expect(summary.museGeoRestrictionVerified).toBe(true);
    expect(summary.openClawChatFrontDoorVerified).toBe(true);
    expect(summary.gate5CriteriaPassed).toBe(true);
  });
});
