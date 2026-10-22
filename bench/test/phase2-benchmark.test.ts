import { describe, expect, it } from 'vitest';
import { runPhase2Benchmark } from '../run-phase2-benchmark.js';

describe('@conclave/bench — Phase 2 Gate Verification (Seeded-Bug & False-Alarm Suite)', () => {
  it(
    'catches all 8 seeded edge-case/security bugs missed by deterministic happy-path gates and discards 100% of false-alarm critic objections',
    async () => {
      const summary = await runPhase2Benchmark();

      // All 8 seeded subtle bugs slip past happy-path deterministic unit tests alone (0/8 caught)
      expect(summary.seededBugCases).toBe(8);
      expect(summary.gatesOnlyBugsCaught).toBe(0);

      // Conclave Phase 2 Cross-Family Evidence-Bound Critic catches and resolves 8/8 (100%)
      expect(summary.criticPipelineBugsCaught).toBe(8);
      expect(summary.criticPipelineBugCatchRatePct).toBe(100);

      // 100% of noisy/hallucinated/malformed critic objections are mechanically discarded before reaching the author
      expect(summary.falseAlarmCases).toBe(4);
      expect(summary.totalNoisyObjectionsInjected).toBe(6);
      expect(summary.totalFalseAlarmsDiscarded).toBe(6);
      expect(summary.falseAlarmsLeakedToAuthor).toBe(0);
      expect(summary.falseAlarmRejectionRatePct).toBe(100);
    },
    120_000
  );
});
