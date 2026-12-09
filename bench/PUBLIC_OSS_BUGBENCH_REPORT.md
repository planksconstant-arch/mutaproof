# Public OSS Historical Bug-Fix Benchmark (N = 15/15, 4 Arms = 60 Live Runs)

- **Zero Self-Written Tasks / Zero Self-Written Oracles:** Every task is a real historical bug-fix commit `C` from popular public Python OSS repositories (`pallets/itsdangerous`, `pallets/markupsafe`, `pallets/click`, `jmespath/jmespath.py`, `more-itertools/more-itertools`).
- **Independent Oracle:** Workspace starts at parent `C~1` (pre-existing upstream tests pass). After each arm finishes, the harness overlays **commit `C`'s held-out upstream maintainer regression test(s)** and executes `pytest`.
- **Models:** Primary `agy:gemini-4-hydrogen-low`, Cascade 2nd `agy:gemini-4-neon-medium` (compute-matched, <= 2 calls)
- **Mutation Gate Threshold:** `0.75` (calibrated default, diff-scoped AST mutation on git-changed lines)
- **Runtime:** 1617.3s

| Arm | Max Calls | Upstream Maintainer Oracle Pass | 95% Wilson CI | Mean Calls | Mean Tokens | Mean Latency |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **Arm 1: Single-Pass + Existing Repo Tests** | 1 | **6/15** (40.0%) | `[19.8%, 64.3%]` | 1 | 54179.4 | 96.9s |
| **Arm 2: Best-of-2 Equal Budget (Hostile Baseline)** | 2 | **7/15** (46.7%) | `[24.8%, 69.9%]` | 2 | 99789.4 | 187.1s |
| **Arm 3: Diff-Mutation Gate + Same Model** | <=2 | **7/15** (46.7%) | `[24.8%, 69.9%]` | 1.73 | 94910.93 | 239.6s |
| **Arm 4: Diff-Mutation Gate + Cascade (`agy:gemini-4-neon-medium`)** | <=2 | **7/15** (46.7%) | `[24.8%, 69.9%]` | 1.73 | 121059.33 | 301.6s |

## Gate Diagnostics & Exact McNemar Tests
- **Silent-Bug Catch Rate** (Round-1 passed existing upstream tests, FAILED held-out maintainer oracle, and diff-mutation gate flagged it): **4/6** (`66.7%`)
- **False-Block Rate** (Round-1 passed BOTH existing upstream tests AND held-out maintainer oracle, yet diff-mutation gate blocked it at `0.75`): **4/6** (`66.7%`)
- **Verify-First Early Exits (Arm 3 / Arm 4 skipped Call 2):** **4/15** (`26.7%`)
- **McNemar Arm 3 (Mutation+Same) vs Arm 2 (Best-of-2):** `+0 / -0`, `p = 1`
- **McNemar Arm 4 (Mutation+Cascade) vs Arm 2 (Best-of-2):** `+0 / -0`, `p = 1`
- **McNemar Arm 4 (Cascade) vs Arm 3 (Same-Model Mutation):** `+0 / -0`, `p = 1`
- **McNemar Arm 4 (Cascade) vs Arm 1 (Single-Pass):** `+1 / -0`, `p = 1`

## Per-Commit Breakdown
| Task ID | Repo | Commit Subject | R1 Mut Kill | Arm 1 | Arm 2 (Bo2) | Arm 3 (Mut) | Arm 4 (Casc) |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| `click-047adef2` | `pallets/click` | Preserve declaration order of help option names | 75% (9/12) | PASS | PASS | PASS (1x) | PASS (1x) |
| `click-07c909f2` | `pallets/click` | Validate style() color arguments, fix explicit black color | 17% (2/12) | FAIL | FAIL | FAIL (2x) | FAIL (2x) |
| `click-399919f7` | `pallets/click` | Support incremental output in the pager | 58% (7/12) | FAIL | FAIL | FAIL (2x) | FAIL (2x) |
| `click-4d3db84b` | `pallets/click` | handle empty bytes in echo | 75% (9/12) | PASS | PASS | PASS (1x) | PASS (1x) |
| `click-7d05a59b` | `pallets/click` | Fix get_parameter_source() during type conversion and eage | 50% (6/12) | PASS | PASS | PASS (2x) | PASS (2x) |
| `click-82f377c5` | `pallets/click` | Fix deprecated label formatting | 75% (9/12) | FAIL | FAIL | FAIL (1x) | FAIL (1x) |
| `click-93ba0075` | `pallets/click` | Strip ANSI from `confirm()` and `prompt()` when the stream | 0% (0/12) | FAIL | FAIL | FAIL (2x) | FAIL (2x) |
| `click-b7e5fd4c` | `pallets/click` | Fix broken fish completion and multiline help string | 0% (0/12) | FAIL | FAIL | FAIL (2x) | FAIL (2x) |
| `click-c53d3732` | `pallets/click` | Fix `show_envvar` output for a sequence or an empty `envva | 67% (8/12) | FAIL | FAIL | FAIL (2x) | FAIL (2x) |
| `click-f58ca3e8` | `pallets/click` | Fix `copy`, `deepcopy` and `pickle` of `Sentinel` members | 0% (0/0) | PASS | PASS | PASS (2x) | PASS (2x) |
| `click-f67c2bb6` | `pallets/click` | Fix short help abbreviation | 33% (4/12) | FAIL | FAIL | FAIL (2x) | FAIL (2x) |
| `jmespath.py-90210baa` | `jmespath/jmespath.py` | Fix lexer bug when lexing an empty string | 83% (10/12) | FAIL | FAIL | FAIL (1x) | FAIL (1x) |
| `jmespath.py-b893fc2b` | `jmespath/jmespath.py` | Add back support for order comparisons against strings | 8% (1/12) | PASS | PASS | PASS (2x) | PASS (2x) |
| `jmespath.py-f23b1965` | `jmespath/jmespath.py` | Fix invalid-type error messages | 50% (6/12) | PASS | PASS | PASS (2x) | PASS (2x) |
| `markupsafe-3d809aed` | `pallets/markupsafe` | raise error on missing single placeholder | 0% (0/6) | FAIL | PASS | PASS (2x) | PASS (2x) |
