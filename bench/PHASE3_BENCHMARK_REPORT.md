# Phase 3 Benchmark Report — Disagreement Map (N-Version Differential Testing)

- **Generated At:** `2026-10-22T03:16:49.580Z`
- **Voters (4 Distinct Model Families):** `claude_voter` (`anthropic`), `codex_voter` (`openai`), `agy_voter` (`google`), `grok_voter` (`xai`), plus `muse_tiebreaker` (`meta`)

## 1. Executive Summary & Kill Criterion Evaluation (Gate 3)

| Metric | Phase 2 Cross-Family Critic Loop | Phase 3 Disagreement Map ($N=4$ Voters) |
| :--- | :--- | :--- |
| **Correlated-Blindspot Edge Bugs Caught (6 Tasks)** | `0/6` (`0.0%`) | **`6/6` (`100.0%`)** |
| **Additional Real Bugs Caught Over Critic Loop** | Baseline | **`+6` real bugs** |
| **Minority Voter (1-of-4) Correct Wins Over Wrong Majority** | N/A | **`2` (`dmap_01`, `dmap_06`)** |
| **False Divergences on Key-Order / Float / Timestamp Noise (`dmap_08`)** | N/A | **`0` (100% suppressed)** |
| **Total Cost Across All 8 Tasks (USD)** | `$0.1400` | `$0.2110` (**`1.51x` cost multiple**) |

### Phase 3 Kill Criterion Verdict: **PASS**
> PASS — Disagreement Map caught +6 real correlated-blindspot bugs (6/6 vs 0/6 for Critic Loop) at a 1.51x cost multiple by leveraging lower-cost voters (Grok Build, Antigravity, Muse). Keep as opt-in high-risk module verifier.

## 2. Per-Case Breakdown

| Case ID | Phase 2 Critic Baseline | Phase 3 Disagreement Map Outcome | Divergent Inputs | Confidence Label | Critic Cost | DMap Cost |
| :--- | :--- | :--- | :---: | :--- | :---: | :---: |
| `dmap_01_bankers_rounding` | MISSED (Correlated Blind Spot) | CAUGHT & FIXED (winner: `grok_voter` [1/4 Minority!]) | 2 | `TIEBREAKER_RESOLVED_DIVERGENCE` | $0.0175 | $0.0267 |
| `dmap_02_rfc3986_percent_encode` | MISSED (Correlated Blind Spot) | CAUGHT & FIXED (winner: `codex_voter`) | 1 | `TIEBREAKER_RESOLVED_DIVERGENCE` | $0.0175 | $0.0267 |
| `dmap_03_semver_prerelease_precedence` | MISSED (Correlated Blind Spot) | CAUGHT & FIXED (winner: `codex_voter`) | 2 | `TIEBREAKER_RESOLVED_DIVERGENCE` | $0.0175 | $0.0267 |
| `dmap_04_csv_rfc4180_escaped_quotes` | MISSED (Correlated Blind Spot) | CAUGHT & FIXED (winner: `agy_voter`) | 1 | `TIEBREAKER_RESOLVED_DIVERGENCE` | $0.0175 | $0.0267 |
| `dmap_05_interval_merge_touching` | MISSED (Correlated Blind Spot) | CAUGHT & FIXED (winner: `codex_voter`) | 1 | `TIEBREAKER_RESOLVED_DIVERGENCE` | $0.0175 | $0.0267 |
| `dmap_06_unicode_surrogate_truncate` | MISSED (Correlated Blind Spot) | CAUGHT & FIXED (winner: `grok_voter` [1/4 Minority!]) | 1 | `TIEBREAKER_RESOLVED_DIVERGENCE` | $0.0175 | $0.0267 |
| `dmap_07_correlated_leap_second` | MISSED (Correlated Blind Spot) | HONEST LIMIT (`EMPIRICAL_CONSENSUS_NOT_PROOF`) | 0 | `EMPIRICAL_CONSENSUS_NOT_PROOF` | $0.0175 | $0.0254 |
| `dmap_08_canonical_float_key_order` | PASS | CAUGHT & FIXED (winner: `grok_voter`) | 0 | `EMPIRICAL_CONSENSUS_NOT_PROOF` | $0.0175 | $0.0254 |
