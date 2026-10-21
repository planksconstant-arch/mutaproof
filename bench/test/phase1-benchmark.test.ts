import { describe, expect, it } from 'vitest';
import { runPhase1BenchmarkSuite } from '../run-phase1-benchmark.js';

describe('@conclave/bench — Phase 1 Gate & Kill Criterion Verification (10 Real Tasks)', () => {
  it('runs all 10 benchmark tasks and passes the Phase 1 Kill Criterion (beats single-agent on time and success at <= 1.5x cost)', async () => {
    const summary = await runPhase1BenchmarkSuite();

    expect(summary.taskCount).toBe(10);
    expect(summary.parallelSuccessCount).toBe(10);
    expect(summary.parallelSuccessCount).toBeGreaterThanOrEqual(summary.singleAgentSuccessCount);
    expect(summary.overallSpeedupPercent).toBeGreaterThan(25);
    expect(summary.overallCostMultiple).toBeLessThanOrEqual(1.5);
    expect(summary.killCriterionPassed).toBe(true);

    // Verify bench_07 exercised automatic conflict serialization
    const task07 = summary.rows.find((r) => r.taskId === 'bench_07');
    expect(task07?.autoSerializedConflict).toBe(true);
  });
});
