import { describe, expect, it } from 'vitest';
import { runPhase3Benchmark } from '../run-phase3-benchmark.js';

describe('@conclave/bench — Phase 3 Disagreement Map Benchmark & Kill Criterion (ADR-0013)', () => {
  it(
    'catches +6 correlated-blindspot bugs missed by the 1-on-1 critic loop (including 1-of-4 minority voter wins), suppresses 100% of canonical noise, and passes the Phase 3 Kill Criterion',
    async () => {
      const summary = await runPhase3Benchmark();

      expect(summary.criticBlindspotBugCases).toBe(6);
      expect(summary.phase2CriticBugsCaughtOnBlindspotSet).toBe(0);
      expect(summary.phase3DisagreementMapBugsCaughtOnBlindspotSet).toBe(6);
      expect(summary.additionalRealBugsCaughtOverCriticLoop).toBe(6);
      expect(summary.minorityVoterWinsCount).toBe(2);
      expect(summary.falseDivergencesOnCanonicalNoiseCase).toBe(0);
      expect(summary.correlatedAllModelsHonestLimitVerified).toBe(true);
      expect(summary.killCriterionPassed).toBe(true);
      expect(summary.costMultipleVsCriticLoop).toBeLessThanOrEqual(2.5);
    },
    120_000
  );
});
