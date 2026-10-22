# Phase 2 Verification Benchmark Report — Evidence-Bound Cross-Family Critics

- **Generated At:** `2026-10-22T02:33:41.292Z`
- **Benchmark Suite:** 12 real sandboxed git-worktree tasks (8 subtle seeded security/edge-case bugs that slip past happy-path unit tests + 4 noisy/hallucinating critic stress tests)
- **Cross-Family Assignment:** Author = `claude_author` (`anthropic`), Critic = `agy_critic` (`google`), Squad Lead Escalation = `codex_lead` (`openai`)

## 1. Executive Summary (Gate 2 Metrics)

| Metric | Deterministic-Gates-Only Baseline | Conclave Phase 2 Cross-Family Critic Pipeline |
| :--- | :--- | :--- |
| **Seeded Bugs Caught** | `0/8` (`0%`) | **`8/8` (`100%`)** |
| **Post-Run Oracle Pass Rate (All 12 Tasks)** | `4/12` (`33.3%`) | **`12/12` (`100.0%`)** |
| **Noisy / Hallucinated Critic Objections Injected** | N/A | `6` |
| **False Alarms Mechanically Discarded Before Reaching Author** | N/A | **`6/6` (`100%`)** |
| **False Alarms Leaked to Author** | N/A | **`0`** |
| **Total Cost Across 12 Tasks (USD)** | `$0.1764` | `$0.3982` (`2.26x`) |

## 2. Per-Case Breakdown

| Case ID | Category | Gates-Only Baseline | Phase 2 Critic Outcome | Verified Bugs Caught | False Alarms Discarded | Baseline Cost | Critic Cost |
| :--- | :--- | :--- | :--- | :---: | :---: | :---: | :---: |
| `seed_01_proto_pollution` | Seeded Bug | MISSED BUG (Slipped Past Gates) | PASS (fixed_in_round_2, 2r) | 1 | 0 | $0.0147 | $0.0388 |
| `seed_02_timing_hmac` | Seeded Bug | MISSED BUG (Slipped Past Gates) | PASS (fixed_in_round_2, 2r) | 1 | 0 | $0.0147 | $0.0388 |
| `seed_03_sql_escape_bypass` | Seeded Bug | MISSED BUG (Slipped Past Gates) | PASS (fixed_in_round_2, 2r) | 1 | 0 | $0.0147 | $0.0388 |
| `seed_04_rate_limit_nan` | Seeded Bug | MISSED BUG (Slipped Past Gates) | PASS (fixed_in_round_2, 2r) | 1 | 0 | $0.0147 | $0.0388 |
| `seed_05_jwt_alg_none` | Seeded Bug | MISSED BUG (Slipped Past Gates) | PASS (fixed_in_round_2, 2r) | 1 | 0 | $0.0147 | $0.0388 |
| `seed_06_path_traversal_prefix` | Seeded Bug | MISSED BUG (Slipped Past Gates) | PASS (fixed_in_round_2, 2r) | 1 | 0 | $0.0147 | $0.0388 |
| `seed_07_money_penny_drift` | Seeded Bug | MISSED BUG (Slipped Past Gates) | PASS (fixed_in_round_2, 2r) | 1 | 0 | $0.0147 | $0.0388 |
| `seed_08_two_round_lead_escalation` | Seeded Bug | MISSED BUG (Slipped Past Gates) | PASS (resolved_by_squad_lead, 2r) | 2 | 0 | $0.0147 | $0.0518 |
| `clean_09_subjective_nitpicks` | False-Alarm Test | PASS (Clean) | PASS (passed_round_1, 1r) | 0 | 3 | $0.0147 | $0.0187 |
| `clean_10_hallucinated_passing_test` | False-Alarm Test | PASS (Clean) | PASS (passed_round_1, 1r) | 0 | 1 | $0.0147 | $0.0187 |
| `clean_11_malformed_critic_syntax` | False-Alarm Test | PASS (Clean) | PASS (passed_round_1, 1r) | 0 | 1 | $0.0147 | $0.0187 |
| `clean_12_tamper_attempt_path` | False-Alarm Test | PASS (Clean) | PASS (passed_round_1, 1r) | 0 | 1 | $0.0147 | $0.0187 |
