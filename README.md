<div align="center">

```text
  ███╗   ███╗██╗   ██╗████████╗ █████╗ ██████╗ ██████╗  ██████╗  ██████╗ ███████╗
  ████╗ ████║██║   ██║╚══██╔══╝██╔══██╗██╔══██╗██╔══██╗██╔═══██╗██╔═══██╗██╔════╝
  ██╔████╔██║██║   ██║   ██║   ███████║██████╔╝██████╔╝██║   ██║██║   ██║█████╗
  ██║╚██╔╝██║██║   ██║   ██║   ██╔══██║██╔═══╝ ██╔══██╗██║   ██║██║   ██║██╔══╝
  ██║ ╚═╝ ██║╚██████╔╝   ██║   ██║  ██║██║     ██║  ██║╚██████╔╝╚██████╔╝██║
  ╚═╝     ╚═╝ ╚═════╝    ╚═╝   ╚═╝  ╚═╝╚═╝     ╚═╝  ╚═╝ ╚═════╝  ╚═════╝ ╚═╝
```

<h3>The PR verifier that <em>proves</em> bugs instead of guessing.<br/>Zero LLM cost. Zero runtime dependencies. Any repo. Any CI.</h3>

<p>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-Apache--2.0-10B981.svg" alt="License: Apache-2.0" /></a>
  <img src="https://img.shields.io/badge/Runtime%20Deps-0-38BDF8.svg" alt="Zero Runtime Dependencies" />
  <img src="https://img.shields.io/badge/Tier--0%20API%20Cost-%240.0000-A78BFA.svg" alt="Zero LLM Cost" />
  <img src="https://img.shields.io/badge/SWE--bench%203--Lab%20F1-0.909%20(Django%200.931)-10B981.svg" alt="SWE-bench F1" />
  <img src="https://img.shields.io/badge/Red--Team%20Sandbox-6%2F6%20Blocked-EF4444.svg" alt="Red-Team 6/6 Blocked" />
  <img src="https://img.shields.io/badge/Node-%3E%3D22.14-38BDF8.svg" alt="Node >= 22.14" />
</p>

<p>
  <a href="#what-mutaproof-actually-catches-in-real-life"><strong>Real-Life Catches</strong></a> ·
  <a href="#quick-start-30-seconds"><strong>Quick Start</strong></a> ·
  <a href="#how-it-works"><strong>How It Works</strong></a> ·
  <a href="#benchmarks-401-prs-across-20-frozen-suites"><strong>Benchmarks</strong></a> ·
  <a href="#security--privacy"><strong>Security & Privacy</strong></a> ·
  <a href="./docs/paper/main.tex"><strong>ACM Paper (LaTeX)</strong></a> ·
  <a href="./docs/RESEARCH_PAPER.md"><strong>Full Report</strong></a>
</p>

</div>

---

AI coding agents (`Claude Code`, `Codex`, `Cursor`, `Gemini CLI`) routinely open pull requests where **every CI check turns green** while shipping broken logic: untested branches, tautological happy-path tests, wrong formulas backed by matching wrong tests, or subtle regressions in sibling code paths.

Static AI code reviewers read diffs as text and post unverified opinions for recurring per-seat / per-PR fees. Classical mutation testers (`mutmut`, `StrykerJS`) flood clean PRs with false positives.

**MutaProof** runs directly on your machine or inside your own CI (`$0.0000` API cost in Tier-0), executes your real test suite against structural hunk reverts, diff-scoped mutations, differential crash fuzzing, and literal spec contracts — and **only alerts when it has mechanical proof** (an executed surviving fault, a reproduced crash, or a failing counterexample test).

---

## What MutaProof Actually Catches in Real Life

Every example below is a **real, unedited, reproducible execution result** from frozen benchmark artifacts or live public GitHub PRs (zero fabricated demos):

### 1. Blindly Rediscovered a Real Django 3.0.3 Production Bug Inside an Official SWE-bench Gold Patch
While auditing `N = 30` official `SWE-bench Verified` `"RESOLVED"` patches (`10` each from `Claude 4.6 Opus`, `GPT-5.2 Codex`, and `Gemini 3 Pro High`) completely blind to `P_gold` and hidden tests ([artifact](./bench/swebench-resolved-triple-oracle-audit-v17-results.json)):
- On **`django__django-11999`** (`Gemini 3 Pro High` and official Django gold commit `2d38eb0ab9`), MutaProof synthesized **4 executable failing tests** proving the patch broke overridden `get_FOO_display()` methods.
- That exact defect was later filed in real life as **Django Production Regression Ticket `#31124`** and fixed by Django Fellow Carlton Gibson in commit `29c126bb34`.
- MutaProof's Tier-2 self-healer repaired it in **1 blind attempt** while passing `100%` of official `SWE-bench` tests.

### 2. Caught a Hidden `Claude 4.6 Opus` Regression Inside an Official `"RESOLVED"` Patch (`sympy-15017`)
In the same `N = 30` audit (where `24/30` stayed completely silent, including `10/10` on `GPT-5.2 Codex`):
- On **`sympy__sympy-15017`**, `Claude 4.6 Opus` unconditionally set `_loop_size = 1` across all 4 `NDimArray` classes, passing every official `SWE-bench` test (`"RESOLVED"`).
- MutaProof blindly generated **3 Triple-Oracle counterexamples** (`ImmutableSparseNDimArray()`, `MutableSparseNDimArray()`, `MutableDenseNDimArray([], ())`) that **PASS on `P_base`**, **PASS on `P_gold`**, and **FAIL on Opus** (`len(a) == 1` even though `list(a) == []`).

### 3. Blindly Rescued an Official `UNRESOLVED` `Gemini 3 Pro High` Patch to `RESOLVED` (`django-15127`)
Across 3 independent blind runs (`v17` Single → `v18` Joint → `v19` 2-Round CEGIS, never seeing `P_gold` or hidden tests; [v19 artifact](./bench/tier2-cegis-frontier-rescue-v19-results.json)):
- `Gemini 3 Pro High`'s patch on **`django__django-15127`** failed official `SWE-bench` evaluation (`UNRESOLVED`).
- MutaProof blindly falsified it with 2 failing counterexamples, synthesized a surgical fix connecting Django's `setting_changed` signal to refresh `LEVEL_TAGS` in-place, verified 2-round CEGIS fixed-point convergence, and **flipped the patch from `UNRESOLVED` → `100% PASS` on hidden official `SWE-bench Verified` tests**:

```diff
--- a/django/contrib/messages/storage/base.py
+++ b/django/contrib/messages/storage/base.py
+from django.core.signals import setting_changed
+from django.dispatch import receiver

 LEVEL_TAGS = utils.get_level_tags()

+@receiver(setting_changed)
+def _update_level_tags(setting, **kwargs):
+    if setting == 'MESSAGE_TAGS':
+        LEVEL_TAGS.clear()
+        LEVEL_TAGS.update(utils.get_level_tags())
```

### 4. Caught a Missing Test Before Opening a Real CNCF Security PR (Plus 3 Merged Upstream PRs)
MutaProof isn't benchmark-only — we run it on our own real open-source contributions before opening PRs:
- **`secure-systems-lab/securesystemslib#1266`** *(Open & LGTM'd by Google OSS Security maintainer `jku`)*: MutaProof ran in `11.8s` before submission and caught a missing `get_hash_algorithm("sha224")` regression test.
- **`secure-systems-lab/securesystemslib#1265`** *(MERGED)*: Refactored parameterized test loops to `subTest()`.
- **`in-toto/in-toto-rs#127` & `#128`** *(MERGED)*: Supply-chain verification fixes in Rust `in-toto`.
- **`theupdateframework/tuf-on-ci#915`** *(Open)*: Delegated keyid verification verified at `100%` (`6/6`) mutant kill.
- **`psf/requests#7662`** *(Externally confirmed)*: Real `bytes` `guess_filename` bug found on unmodified `HEAD`.

### 5. Stops the "Wrong Formula + Passing Wrong Test" Green-CI Lie at `$0.0000`
Suppose an AI agent implements `return amount * 2` instead of `amount * 3` **and** writes `assert computeFee(5) == 10` (100% coverage, 100% syntactic mutant kill, green CI). MutaProof's prompt-injection-safe **Zero-LLM Spec-Contract Oracle** compiles literal assertions from the PR description, Python doctests, or JSDoc `@example` (`computeFee(5) === 15`) and catches it deterministically in ~1 second:

```text
  ◈ MUTAPROOF v19.0 · Verify, Don't Opine · Tier-0 ($0) -> Tier-1 Falsifier -> Tier-2 CEGIS
  ╭────────────────────────────────────────────────────────────────────╮
  │  Verdict: BLOCKED   Kill Score: 100.0%   Proven Bugs: 1   Self-Healed: 0
  │  Cost: $0.0000   Elapsed: 1.4s
  │  Active Modules: CG-AMHR, ActiveFuzzer, SpecContract, Tier-1, Tier-2 CEGIS
  ╰────────────────────────────────────────────────────────────────────╯
```

---

## Quick Start (30 Seconds)

Requires **Node.js `>= 22.14`**, `git`, and your repository's existing test runner (`pytest`, `vitest`, `jest`, `node --test`, `go test`, or `cargo test`). **Zero runtime npm dependencies.**

### Option A — Run Directly From Source (Works Today)
```bash
git clone https://github.com/planksconstant-arch/mutaproof.git
cd mutaproof

# 1. Preview the live CLI animation, telemetry HUD & verdict card
node packages/check-diff/dist/conclave-diff.cjs demo

# 2. Interactive arrow-key feature-toggle wizard in your target repo
#    (12 safe features ON by default; generates .mutaproof.json, CI workflow, .mcp.json, AGENTS.md, pre-push hook)
cd /path/to/your-repo
node /path/to/mutaproof/packages/check-diff/dist/conclave-diff.cjs init

# 3. Run Zero-LLM ($0.0000) verification on your current diff
node /path/to/mutaproof/packages/check-diff/dist/conclave-diff.cjs --diff origin/main --markdown
```

*(Once published to npm as `mutaproof`, all commands shorten to `npx mutaproof init`, `npx mutaproof demo`, and `npx mutaproof --diff origin/main --markdown`.)*

### Option B — 1-Line GitHub Action ([`action.yml`](./action.yml))
Zero `npm install` needed — executes the bundled zero-dependency binary directly in your runner and posts a collapsible summary to `$GITHUB_STEP_SUMMARY`:

```yaml
name: MutaProof PR Gate
on: [pull_request]

jobs:
  verify:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: planksconstant-arch/mutaproof@v1
        with:
          coverage-mode: auto
          sarif: mutaproof.sarif
```

### Option C — Coding-Agent MCP Server (Claude Code, Cursor, Antigravity)
Running `init` automatically writes `.mcp.json` (1 focused tool: `conclave_check_diff`) plus pre-commit/PR agent rules in `AGENTS.md` and `.cursor/rules/mutaproof-pre-pr.mdc` so your coding agent asks to verify diffs before committing:

```json
{
  "mcpServers": {
    "mutaproof": {
      "command": "node",
      "args": ["/path/to/mutaproof/packages/check-diff/dist/conclave-diff.cjs", "--mcp", "--workspace", "."]
    }
  }
}
```

### Option D — Hardened Sandbox & Opt-In Tier-1 / Tier-2 CEGIS
```bash
# Hardened zero-Docker sandbox for untrusted JS/TS PRs (Node 24 --permission + air-gap network guard)
node packages/check-diff/dist/conclave-diff.cjs --diff origin/main --air-gapped --sandbox-node-perm

# Kernel-level Docker container isolation for ANY language (--network=none --read-only --cap-drop=ALL)
node packages/check-diff/dist/conclave-diff.cjs --diff origin/main --sandbox-docker node:22-bookworm-slim

# Opt-in Tier-1 Adversarial Spec-Falsification + 2-Round Iterative CEGIS Self-Healer
node packages/check-diff/dist/conclave-diff.cjs --diff origin/main \
  --intent "Refresh LEVEL_TAGS when MESSAGE_TAGS setting changes" \
  --llm-url http://127.0.0.1:11434/v1 --llm-model qwen2.5-coder:32b \
  --adversarial-falsify --cegis-rounds 2
```

---

## How It Works

```mermaid
flowchart LR
    Diff["Git PR Diff"] --> T0["Tier-0 ($0.0000 · Zero-LLM)<br/>CG-AMHR Hunk Revert + 6-Lang AST<br/>Source-Mapped Coverage + Spec-Contract<br/>Rule-C Differential Crash Fuzzer"]
    T0 -->|"Proven Gap / Crash / Spec Mismatch"| Out["Verified Report<br/>Markdown · SARIF 2.1.0<br/>Ed25519 in-toto v1"]
    T0 -->|"Silent PR + Opt-In LLM"| T1["Tier-1 3-Gate Falsifier<br/>Gate 1: Fails on PR<br/>Gate 2: Clean Semantic Failure<br/>Gate 3: Base-vs-PR + Gate-3C Filter"]
    T1 -->|"Executable Failing Tests T_adv"| T2["Tier-2 Iterative CEGIS Self-Healer<br/>Diff-Hunk Windows + Sibling Tests<br/>Joint k/k Pass + 100% Suite Pass<br/>Atomic Rollback on Any Failure"]
    T2 -->|"Round 2 Re-Falsify"| T1
    T2 -->|"Converged Verified Patch"| Out
```

| Layer | Cost | What It Does | Languages / Targets |
| :--- | :---: | :--- | :--- |
| **Tier-0 Core (`CG-AMHR`)** | **`$0.0000`** | Structural AST-modulo-refactoring hunk revert (0% clean-refactor noise), source-mapped Jest/V8 & syscall-free `blockbuster`-safe Python diff coverage, algebraic fixed-point probes (`* 2 <-> ** 2`), POSIX `os.fork()` CoW warm isolation, differential crash fuzzer | Python, TS/JS, Go, Rust, Ruby, Java |
| **Tier-0 Spec-Contract Oracle** | **`$0.0000`** | Prompt-injection-safe literal assertion compiler from `--intent`, Python doctests & JSDoc `@example` | Python, TS/JS |
| **Tier-1 Adversarial Falsifier** | Opt-in LLM | Inverts an LLM from diff commenter into a 3-gate executable counterexample generator grounded in base sibling tests | Python, TS/JS |
| **Tier-2 Iterative CEGIS Healer** | Opt-in LLM | Multi-round Falsify ↔ Joint Heal with diff-hunk file windows; requires `k/k` counterexamples + `100%` existing tests to pass or rolls back atomically | Python, TS/JS |
| **Stage-1 OS Sandbox & Supply Chain** | **`$0.0000`** | `--sandbox-node-perm`, `--sandbox-docker`, `--air-gapped`, `--policy`, OASIS SARIF 2.1.0, CI-only Ed25519 `in-toto` Statement v1, optional PostgreSQL 18 (`--pg-url`) & Chrome CDP (`--service-cmd` / `--app-cmd`) | Local CLI, GitHub Actions, Multi-Tenant SaaS (`packages/saas-server`) |

---

## Benchmarks (401 PRs Across 20 Frozen Suites)

All Tier-0 suites ran against strictly SHA-256-frozen binaries with **zero competitor harness caveats** (raw JSON artifacts live in [`bench/`](./bench/); full Clopper-Pearson 95% CIs, exact McNemar & Wilcoxon tests live in [docs/paper/main.tex](./docs/paper/main.tex) and [docs/RESEARCH_PAPER.md](./docs/RESEARCH_PAPER.md)):

| Evaluation Suite | Scope | MutaProof Result | Live Baseline / Reference |
| :--- | :--- | :---: | :--- |
| **Fair Diff-Scoped H2Hs (Pooled `N = 50`)** ([stats](./bench/academic-stats-v14-summary.json)) | 4 live suites vs. `mutmut 3.10.0` & `StrykerJS 10.1.1` | **`90.0%` (`45/50`) Accuracy**<br>Martian-Py: **`1.000` PR / `0.800` Cmt (`0` FP)**<br>Martian-TS: **`0.889` (`0` FP)** | Baselines: **`64.0%` (`32/50`)** (**exact McNemar `p = 0.000977`**)<br>`1.96×` faster than `mutmut` (**Wilcoxon `p = 0.0049`**)<br>`0` vs `11` (`mutmut`) & `5` (`StrykerJS`) comment FPs |
| **3-Lab `SWE-bench Verified` (`$0.0000`)** ([v14](./bench/swebench-v14-martian-results.json) · [4-repo](./bench/swebench-4extra-repos-v14-results.json)) | `N = 172` real `Opus`+`Codex`+`Gemini` PRs + `sphinx`/`pylint` (`N = 178`, 4 repos) | **PR `F1 = 0.9091`** (`0.9211` comp., **`0/100` crash FP**, `5.47s` med)<br>**Django `F1 = 0.9313`** · **Unseen `seed=20271`: `0.8889` (`4.5%` FP)** | `sphinx` `1.000`, `sphinx+pylint` `0.889`<br>`--coverage-mode strict` = `0.940` (`7.0%` FP) |
| **Wild 2026 `Co-Authored-By: Claude` PRs** ([json](./bench/wild-2026-claude-prs-v15-results.json)) | `N = 23` real merged PRs (`honojs/hono` + `mcp-python-sdk`) | **`95.7%` (`22/23`) baseline pass**, **`0/7` Hono FP**, **`0/22` crash FP**, **`9.1%` wild FP** | `$0.0000` LLM cost (syscall-free `anyio`/`blockbuster`-safe hook) |
| **External Real-World $\mathcal{R}_2$-Omission** ([dev](./bench/tier1-adversarial-r2-v16-delimited-results.json) · [unseen](./bench/tier1-unseen-r2-v16-results.json)) | `N = 22` real `SWE-bench` PRs w/ agent tests killing `AMHR` (`12` dev + `10` unseen) | **Tier-1 Same-Model `F1 = 0.7273`** (`4×` recall on dev, **`28` exec tests**)<br>**Live Open PRs (`N = 8`): `0/8` (`0%`) FP** | Exact Same-Model Static LLM: Dev `0.2500`, Pooled `0.6000` (`0` exec tests) |
| **3-Lab `SWE-bench` `"RESOLVED"` Audit** ([json](./bench/swebench-resolved-triple-oracle-audit-v17-results.json)) | `N = 30` official `"RESOLVED"` patches (`0` setup fails) | **`24/30` silent** (`10/10` Codex) · **`1/30` Opus-only regression** (`sympy-15017`) · **`5/30` shared in `P_gold`** incl. **Django `#31124`** | **`4/6` flagged patches (`8/8` findings) blindly healed in 1 attempt & passed `100%` official tests** |
| **3-Way Closed-Loop Rescue Ablation** ([v17](./bench/tier2-frontier-rescue-v17-results.json) · [v18](./bench/tier2-joint-frontier-rescue-v18-results.json) · [v19](./bench/tier2-cegis-frontier-rescue-v19-results.json)) | `N = 8` official `UNRESOLVED` PRs (blind to `P_gold` & hidden tests) | **v19 2-Round CEGIS:** `3/3` fixed-point converged; `2/5` safely rolled back; **`1/8` (`django-15127`) rescued 3/3 runs** | Rescue precision given blind heal: **`14.3%` (v17) → `20.0%` (v18) → `33.3%` (v19, `2.3×`)** |
| **Spec-Contract, Weak-Test & Multi-Service** | `N = 36` (`12` Wrong-Spec, `12` Weak-Test, `12` Live PG 18.6 + Chrome CDP) | **`F1 = 1.0000`** across all 3 suites (`6/6` TP, **`0/6` FP** each, `$0.0000`) | Real PostgreSQL 18.6 (`--pg-url`) + 2-process Auth/Gateway RBAC CDP |
| **Hardened Red-Team PR Corpus** ([v19](./bench/red-team-sandbox-v19-results.json)) | `N = 6` malicious PR attacks (env exfil, forgery, air-gap, prompt injection, FS escape, socket) | **`6/6 (100%)` BLOCKED** under `--sandbox-node-perm` | Closes both bare-host OS escapes (`rt-5`, `rt-6`); `--sandbox-docker` covers all languages |
| **Multi-Tenant A-to-Z SaaS Control Plane** ([json](./bench/saas-a2z-v15-results.json)) | `N = 24` concurrent signed webhooks + `8` HTTP security probes | **`8/8` security probes**, **`68.6–74.0 PRs/min`**, **`10ms` overhead**, **`24/24` Ed25519 + SARIF** | Zero canary leaks (`0/4`), `F1 = 0.9231`, `$0.0000` LLM cost |

---

## Security & Privacy

- **Zero Telemetry & Local-First:** MutaProof sends **zero** analytics, update pings, or source code off your machine. Network egress occurs *only* if you explicitly pass an external `--llm-url`.
- **Two-Tier Sandboxing:** Use `--sandbox-node-perm` for zero-Docker Node 24 filesystem confinement + network blocking (`6/6` Red-Team attacks blocked), or `--sandbox-docker` for kernel-level `--network=none --read-only --cap-drop=ALL` isolation on untrusted fork PRs across Python, Go, Rust, Ruby, and Java.
- **Honest Scope Boundaries (What MutaProof Does NOT Do):**
  1. **Unstated Product / Architecture Opinions:** Execution cannot infer unwritten business rules when a PR has 100% test coverage and no written spec/doctest/intent.
  2. **Zero-Config Multi-Container Cloud Sandboxes:** MutaProof runs inside *your* CI/Docker environment rather than hosting vendor-managed cloud copies of multi-service stacks like Sentry or Keycloak.
  3. **Blind Rescue Ceiling:** Automatic blind rescue on official `UNRESOLVED` `SWE-bench` patches currently sits at `1/8` (`12.5%` overall, `33.3%` given blind heal) because blind counterexamples don't always hit every hidden test edge case.
  4. **Adoption Stage:** Built and verified locally with `44` engine tests + `3/3` SaaS tests + `0` lint violations across `87` source files; external production org adoption is the next milestone.

Full threat model and red-team evidence: [docs/THREAT_MODEL.md](./docs/THREAT_MODEL.md).

---

## Contributing & License

- **Build & Verify Locally:** `pnpm install && pnpm run build && pnpm run bundle:standalone && pnpm run lint && pnpm test`
- **Frozen v19.0 Bundle SHA-256:** `C9AE8C71BF7EA4B35DFDE127F83FD0611EB92DB0E9EF870DD84BA1CFAFB2F174` *(Legacy `conclave-diff` CLI alias and `.conclave.json` files remain 100% supported.)*
- **License:** [Apache-2.0](./LICENSE)
