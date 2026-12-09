# Head-to-Head Benchmark: Conclave Open-Source ACH Hybrid v2 vs. Pure Syntactic AST (N = 6 Real OSS Cases)

Executed: `2026-12-02T13:07:19.471Z` · Total Runtime: `332.4s` · Engine: `conclave-ach-hybrid-v2` (Reusable Mirror Pool + Fail-Fast `-x`/`--bail 1` + 10 Behavioral Classes + Live Local `agy` LLM ACH on Case 2).

| Case | Repo | Pure AST (Eval / Gaps / Time) | Conclave ACH v2 (Valid / LLM+Behav / Proven Gaps / Equiv Filtered / Time) | Speedup | Key Outcome |
| :--- | :--- | :---: | :---: | :---: | :--- |
| `click_f58ca3e8_sentinel` | `pallets/click` | 0 / 0 / 1.2s | 3 / 0+3 / **3** / 0 / 8.2s | **0.15x** | Pure AST 100% blind (0/0); ACH v2 caught 3 proven uncaught faults |
| `click_93ba0075_ansi_strip_live_llm` | `pallets/click` | 0 / 0 / 4.9s | 1 / 0+1 / **1** / 0 / 12.7s | **0.39x** | Pure AST 100% blind (0/0); ACH v2 caught 1 proven uncaught faults |
| `click_07c909f2_style_validation` | `pallets/click` | 10 / 3 / 17.7s | 11 / 0+1 / **4** / 0 / 17.1s | **1.03x** | ACH v2 evaluated 11 valid faults (0 LLM + 1 behavioral + 10 AST), catching 4 proven gaps vs 3 pure AST |
| `itsdangerous_signer_main` | `pallets/itsdangerous` | 16 / 2 / 21.5s | 20 / 0+4 / **3** / 0 / 24.8s | **0.87x** | Evaluated 20 faults (5 behavioral + 16 AST) vs 16 pure AST at 0.87x relative speed (3 proven gaps) |
| `markupsafe_init_main` | `pallets/markupsafe` | 14 / 2 / 18.9s | 19 / 0+5 / **5** / 0 / 23.0s | **0.82x** | Reusable worker pool + -x ran 19 hybrid faults (5 behavioral + 14 AST) in 23.0s |
| `conclave_risk_auto_router_ts` | `conclave (TypeScript)` | 12 / 1 / 72.9s | 14 / 0+2 / **0** / 0 / 101.1s | **0.72x** | Reusable pool + --bail 1 achieved 0.72x speedup (72.9s -> 101.1s) while filtering 0 equivalent mutant |
