# Phase 4 Benchmark Report — Learned Router, Causal-Blame Attribution & Zero-Transcript Failover

- **Timestamp:** `2026-10-22T05:08:20.871Z`
- **Scenarios Evaluated:** `6` real git-worktree failover & routing scenarios
- **End-to-End Task Success Rate:** `6/6 (100%)`
- **Zero Lost Work Verified:** `6/6 (100%)` (`0` files lost across mid-task `429`, quota, and timeout failovers)
- **Zero Raw Transcript Leakage Verified:** `6/6 (100%)` (Max Handoff Note: `320 tokens` vs `< 1,000 token` ceiling)
- **Causal-Blame Worker Posterior Protection:** `6/6 (100%)` (`0` worker quality penalties for transient `429`/quota/timeout faults)
- **Required `claude -> codex` Failover:** `PASSED`
- **Required `codex -> agy` Failover:** `PASSED`
- **Multi-Hop Cascade (`claude -> codex -> grok`) Failover:** `PASSED`
- **Empirical Role-Prior Override (`overrodeDefaultRolePrior`):** `PASSED`
- **Gate 4 Verdict:** **PASSED**

## Scenario Breakdown

| Scenario ID | Failover Chain | Hops | Preserved Files | Zero Lost Work | Handoff Tokens | Causal-Blame Protected | Prior Override | Cost ($) |
|---|---|---:|---:|---|---:|---|---|---:|
| `failover_01_claude_to_codex_429` | `claude_local -> codex_local` | 2 | 1 | YES | 246 | YES | NO | $0.0173 |
| `failover_02_codex_to_agy_quota` | `codex_local -> agy_local` | 2 | 1 | YES | 255 | YES | NO | $0.0160 |
| `failover_03_agy_to_grok_timeout` | `agy_local -> grok_build` | 2 | 1 | YES | 247 | YES | NO | $0.0126 |
| `failover_04_multihop_claude_codex_grok` | `claude_local -> codex_local -> grok_build` | 3 | 2 | YES | 320 | YES | NO | $0.0210 |
| `failover_05_rogue_partial_scrub` | `claude_local -> codex_local` | 2 | 1 | YES | 238 | YES | NO | $0.0147 |
| `failover_06_learned_role_prior_override` | `grok_build` | 1 | 0 | YES | 0 | YES | YES | $0.0060 |
