<div align="center">

```text
  ███╗   ███╗██╗   ██╗████████╗ █████╗ ██████╗ ██████╗  ██████╗  ██████╗ ███████╗
  ████╗ ████║██║   ██║╚══██╔══╝██╔══██╗██╔══██╗██╔══██╗██╔═══██╗██╔═══██╗██╔════╝
  ██╔████╔██║██║   ██║   ██║   ███████║██████╔╝██████╔╝██║   ██║██║   ██║█████╗
  ██║╚██╔╝██║██║   ██║   ██║   ██╔══██║██╔═══╝ ██╔══██╗██║   ██║██║   ██║██╔══╝
  ██║ ╚═╝ ██║╚██████╔╝   ██║   ██║  ██║██║     ██║  ██║╚██████╔╝╚██████╔╝██║
  ╚═╝     ╚═╝ ╚═════╝    ╚═╝   ╚═╝  ╚═╝╚═╝     ╚═╝  ╚═╝ ╚═════╝  ╚═════╝ ╚═╝
```

<h3>Verify, don't opine — execution-backed PR verification for AI and human diffs.<br/>Zero runtime dependencies. Zero LLM cost in Tier-0. Runs in your CI.</h3>

<p>
  <a href="https://github.com/planksconstant-arch/mutaproof/actions/workflows/ci.yml"><img src="https://github.com/planksconstant-arch/mutaproof/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/badge/License-Apache--2.0-10B981.svg" alt="License: Apache-2.0" /></a>
  <img src="https://img.shields.io/badge/Release-v1.0.0-38BDF8.svg" alt="Release v1.0.0" />
  <img src="https://img.shields.io/badge/Runtime%20Deps-0-38BDF8.svg" alt="Zero Runtime Dependencies" />
  <img src="https://img.shields.io/badge/Node-%3E%3D22.14-38BDF8.svg" alt="Node >= 22.14" />
</p>

<p>
  <a href="#what-it-catches"><strong>What It Catches</strong></a> ·
  <a href="#quick-start"><strong>Quick Start</strong></a> ·
  <a href="#how-it-works"><strong>How It Works</strong></a> ·
  <a href="#benchmarks"><strong>Benchmarks</strong></a> ·
  <a href="#security--scope-boundaries"><strong>Security & Limits</strong></a> ·
  <a href="./docs/paper/main.tex"><strong>Paper (LaTeX)</strong></a>
</p>

</div>

---

Pull requests from coding agents (`Claude Code`, `Codex`, `Cursor`, `Gemini CLI`) often pass CI while still shipping broken logic: untested branches, happy-path tests that miss edge cases, wrong formulas backed by matching wrong tests, or regressions in sibling code paths.

Static AI reviewers read diffs as text and comment without running code. Classical mutation tools (`mutmut`, `StrykerJS`) flag clean refactors and noisy equivalent mutants.

**MutaProof (`v1.0.0`)** runs your actual test suite locally or in CI against diff-scoped structural hunk reverts, targeted mutations, differential crash fuzzing, and literal spec checks from docstrings/PR descriptions. It only reports findings backed by execution — a surviving mutant on an uncovered branch, a reproduced crash, or a failing counterexample test.

---

## What It Catches

Examples from reproducible runs in [`bench/`](./bench/) and public upstream PRs:

### 1. Rediscovered a real Django 3.0.3 production regression inside an official SWE-bench gold patch
While auditing 30 official `SWE-bench Verified` `"RESOLVED"` patches (10 each from `Claude 4.6 Opus`, `GPT-5.2 Codex`, and `Gemini 3 Pro High`) without access to gold patches or hidden tests ([artifact](./bench/swebench-resolved-triple-oracle-audit-v17-results.json)):
- On **`django__django-11999`** (`Gemini 3 Pro High` and official Django commit `2d38eb0ab9`), MutaProof generated **4 failing tests** proving the patch broke overridden `get_FOO_display()` methods.
- That regression was later filed upstream as **Django Ticket `#31124`** and fixed in Django commit `29c126bb34`.
- MutaProof's self-healer repaired it in 1 attempt while passing 100% of official `SWE-bench` tests.

### 2. Caught a hidden `Claude 4.6 Opus` regression inside a `"RESOLVED"` patch (`sympy-15017`)
In the same 30-PR audit (where 24/30 stayed silent, including 10/10 on `GPT-5.2 Codex`):
- On **`sympy__sympy-15017`**, `Claude 4.6 Opus` set `_loop_size = 1` unconditionally across all 4 `NDimArray` classes and passed every official `SWE-bench` test.
- MutaProof generated **3 counterexamples** (`ImmutableSparseNDimArray()`, `MutableSparseNDimArray()`, `MutableDenseNDimArray([], ())`) that pass on `base`, pass on the maintainer gold patch, and fail on Opus (`len(a) == 1` when `list(a) == []`).

### 3. Rescued an `UNRESOLVED` `Gemini 3 Pro High` patch to `RESOLVED` (`django-15127`)
Across 3 independent blind runs ([artifact](./bench/tier2-cegis-frontier-rescue-v19-results.json)):
- `Gemini 3 Pro High`'s patch on **`django__django-15127`** failed official `SWE-bench` evaluation.
- MutaProof produced 2 failing counterexamples, synthesized a minimal patch connecting Django's `setting_changed` signal to refresh `LEVEL_TAGS` in-place, verified convergence on a second falsification pass, and flipped the patch to **100% pass on hidden official tests**:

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

### 4. Upstream open-source PRs
- [`secure-systems-lab/securesystemslib#1266`](https://github.com/secure-systems-lab/securesystemslib/pull/1266) *(LGTM'd by maintainer)*: MutaProof caught a missing `get_hash_algorithm("sha224")` test in `11.8s` before the PR was opened.
- [`secure-systems-lab/securesystemslib#1265`](https://github.com/secure-systems-lab/securesystemslib/pull/1265) *(merged)*, [`in-toto/in-toto-rs#127`](https://github.com/in-toto/in-toto-rs/pull/127) *(merged)*, [`in-toto/in-toto-rs#128`](https://github.com/in-toto/in-toto-rs/pull/128) *(merged)*, [`theupdateframework/tuf-on-ci#915`](https://github.com/theupdateframework/tuf-on-ci/pull/915) *(open, 6/6 mutant kill)*, and [`psf/requests#7662`](https://github.com/psf/requests/issues/7662) *(confirmed `bytes` bug on `HEAD`)*.

### 5. Wrong formula + passing wrong test (`$0` LLM cost)
When an agent writes `return amount * 2` instead of `amount * 3` and adds `assert computeFee(5) == 10`, line coverage and syntactic mutation both pass. MutaProof parses literal assertions from `--intent`, Python doctests, or JSDoc `@example` (`computeFee(5) === 15`) and fails the PR deterministically:

```text
  ◈ MUTAPROOF v1.0.0 · Verify, Don't Opine · Tier-0 ($0) -> Tier-1 Falsifier -> Tier-2 Self-Healer
  ╭────────────────────────────────────────────────────────────────────╮
  │  Verdict: BLOCKED   Kill Score: 100.0%   Proven Bugs: 1   Self-Healed: 0
  │  Cost: $0.0000   Elapsed: 1.4s
  │  Active Modules: HunkRevert, ActiveFuzzer, SpecContract, Tier-1, Tier-2
  ╰────────────────────────────────────────────────────────────────────╯
```

---

## Quick Start

Requires **Node.js `>= 22.14`**, `git`, and your repository's existing test runner (`pytest`, `vitest`, `jest`, `node --test`, `go test`, or `cargo test`). No runtime npm dependencies.

### Run locally
```bash
git clone https://github.com/planksconstant-arch/mutaproof.git
cd mutaproof

# Preview the CLI animation and HUD
node bin/mutaproof.mjs demo

# Interactive setup wizard in your target repo (writes .mutaproof.json, CI workflow, .mcp.json, AGENTS.md)
cd /path/to/your-repo
node /path/to/mutaproof/bin/mutaproof.mjs init

# Run zero-LLM ($0) verification against origin/main
node /path/to/mutaproof/bin/mutaproof.mjs --diff origin/main --markdown
```

### GitHub Action ([`action.yml`](./action.yml))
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

### MCP Server (Claude Code, Cursor, Antigravity)
```json
{
  "mcpServers": {
    "mutaproof": {
      "command": "node",
      "args": ["/path/to/mutaproof/bin/mutaproof.mjs", "--mcp", "--workspace", "."]
    }
  }
}
```

### Sandboxed execution & opt-in LLM falsification / repair
```bash
# Node 24 --permission FS confinement + air-gap network guard (no Docker required for JS/TS)
node bin/mutaproof.mjs --diff origin/main --air-gapped --sandbox-node-perm

# Docker container isolation for any language (--network=none --read-only --cap-drop=ALL)
node bin/mutaproof.mjs --diff origin/main --sandbox-docker node:22-bookworm-slim

# Opt-in adversarial test generation + 2-round falsify-and-repair loop
node bin/mutaproof.mjs --diff origin/main \
  --intent "Refresh LEVEL_TAGS when MESSAGE_TAGS setting changes" \
  --llm-url http://127.0.0.1:11434/v1 --llm-model qwen2.5-coder:32b \
  --adversarial-falsify --cegis-rounds 2
```

---

## How It Works

```mermaid
flowchart LR
    Diff["Git PR Diff"] --> T0["Tier-0 ($0 · No LLM)<br/>Structural hunk revert + 6-lang AST<br/>Source-mapped coverage + literal spec oracle<br/>Differential crash fuzzer"]
    T0 -->|"Proven gap / crash / spec mismatch"| Out["Markdown · SARIF 2.1.0<br/>Ed25519 in-toto v1"]
    T0 -->|"Silent PR + opt-in LLM"| T1["Tier-1 Adversarial Falsifier<br/>1. Must fail on PR<br/>2. Clean assertion/crash only<br/>3. Base-vs-PR check + intentional-change filter"]
    T1 -->|"Failing counterexamples"| T2["Tier-2 Verified Self-Healer<br/>Diff-hunk context + sibling tests<br/>All counterexamples + full suite must pass<br/>Atomic rollback on failure"]
    T2 -->|"Re-falsify updated diff"| T1
    T2 -->|"Verified patch"| Out
```

- **Tier-0 (`$0`, deterministic):** Structural AST-modulo-refactoring hunk revert (skips clean refactors), diff-scoped mutation across Python, TS/JS, Go, Rust, Ruby, and Java, source-mapped Jest/V8 and syscall-free `anyio`/`blockbuster`-safe Python coverage, `os.fork()` warm isolation, differential crash fuzzing, and literal spec checks from `--intent`, doctests, and JSDoc `@example`.
- **Tier-1 (opt-in `--adversarial-falsify`):** Uses an LLM strictly to synthesize runnable counterexample tests grounded in the issue description and existing repo tests, discarding any candidate that passes on the PR, fails with broken setup/imports, or asserts an intentional change.
- **Tier-2 (opt-in `--self-heal` / `--cegis-rounds 2`):** Synthesizes one surgical patch satisfying all proven counterexamples and 100% of the existing test suite simultaneously, rolling back atomically if any check fails.
- **Optional extensions:** Live PostgreSQL DDL migration checks, multi-service Chrome CDP E2E probes, Ed25519 `in-toto` attestations, and the reference multi-tenant server prototype live in [docs/EXTENSIONS.md](./docs/EXTENSIONS.md).

---

## Benchmarks

Headline results across 401 PR evaluations (all raw JSON artifacts live in [`bench/`](./bench/), full statistical analysis in [docs/RESEARCH_PAPER.md](./docs/RESEARCH_PAPER.md) and [docs/paper/main.tex](./docs/paper/main.tex)):

- **Beats diff-scoped `mutmut 3.10.0` and `StrykerJS 10.1.1` (`N = 50` paired PRs):** `90.0%` (`45/50`) vs. `64.0%` (`32/50`) PR accuracy (exact McNemar `p = 0.000977`), `0` vs. `11` (`mutmut`) and `5` (`StrykerJS`) comment false positives, and `1.96×` faster than `mutmut` (Wilcoxon `p = 0.0049`).
- **3-Lab `SWE-bench Verified` at `$0` (`N = 172` real Opus/Codex/Gemini PRs):** `0.909` PR F1 (`0.921` completed, `0/100` crash FPs, `5.47s` median; Django `0.931`; strictly unseen `seed=20271` `0.889` with `4.5%` FP).
- **Real 2026 `Claude Opus 5.5` / `Sonnet 5.5` PRs, `Gemini Neon` Tier-1/2, and Red-Team corpus:** `95.7%` (`22/23`) baseline pass rate on `honojs/hono` + `mcp-python-sdk` (`0/7` Hono FP), **`0/7` Tier-0 FP & `0/6` `Gemini Neon (Medium)` Tier-1 FP** on fresh late-2026 `Claude Opus 5.5 / Sonnet 5.5 / Opus 5` + Dec 2026 `mcp-python-sdk` PRs ([json](./bench/wild-dec2026-latest-models-results.json)), `0/8` FP on live open PRs, and `6/6` Red-Team attacks blocked under `--sandbox-node-perm`.

<details>
<summary><strong>Full 20-suite benchmark table (401 PRs)</strong></summary>

<br/>

| Suite | Scope | MutaProof | Baseline / Reference |
| :--- | :--- | :---: | :--- |
| **Diff-scoped H2H** ([stats](./bench/academic-stats-v14-summary.json)) | `N = 50` paired PRs (`itsdangerous`, `semver`, `vercel/ms`) | **`90.0%` acc** · Martian-Py `1.000`/`0.800` (`0` FP) · Martian-TS `0.889` (`0` FP) | `mutmut 3.10.0` & `StrykerJS 10.1.1`: `64.0%` acc (`p = 0.000977`), `11` & `5` comment FPs |
| **3-Lab `SWE-bench Verified`** ([json](./bench/swebench-v14-martian-results.json) · [4-repo](./bench/swebench-4extra-repos-v14-results.json)) | `N = 172` (`Opus`/`Codex`/`Gemini`) + `sphinx`/`pylint` (`N = 178`) | **PR F1 `0.909`** (`0.921` comp., `0/100` crash FP, `5.47s` med) · Django `0.931` · Unseen `0.889` (`4.5%` FP) | `sphinx` `1.000`, `sphinx+pylint` `0.889`; `--coverage-mode strict` = `0.940` (`7.0%` FP) |
| **Wild 2026 Claude PRs** ([json](./bench/wild-2026-claude-prs-v15-results.json)) | `N = 23` merged PRs (`honojs/hono`, `mcp-python-sdk`) | `95.7%` (`22/23`) baseline pass · `0/7` Hono FP · `0/22` crash FP · `9.1%` wild FP | `$0` LLM cost (syscall-free `blockbuster`-safe Python hook) |
| **External R2-Omission** ([dev](./bench/tier1-adversarial-r2-v16-delimited-results.json) · [unseen](./bench/tier1-unseen-r2-v16-results.json)) | `N = 22` real `SWE-bench` PRs w/ agent tests (`12` dev + `10` unseen) | **Tier-1 F1 `0.727`** (`28` exec tests) · Live open PRs (`N = 8`): **`0/8` FP** | Same-model static LLM: `0.250` dev, `0.600` pooled (`0` exec tests) |
| **`SWE-bench` `"RESOLVED"` audit** ([json](./bench/swebench-resolved-triple-oracle-audit-v17-results.json)) | `N = 30` official `"RESOLVED"` patches | `24/30` silent (`10/10` Codex) · `1/30` Opus-only regression (`sympy-15017`) · `5/30` shared in gold incl. Django `#31124` | `4/6` flagged patches (`8/8` findings) healed in 1 attempt & passed 100% official tests |
| **Fresh late-2026 `Opus 5.5`/`Sonnet 5.5` + `Gemini Neon` audit** ([json](./bench/wild-dec2026-latest-models-results.json)) | `N = 8` live merged PRs (`hono` `Opus 5.5`/`Sonnet 5.5`/`Opus 5` + Dec 2026 `mcp-python-sdk`) | `7/8` baseline pass · **`0/7` Tier-0 FP** (`3.5–9.3s`) · **`0/6` `Gemini Neon (Medium)` Tier-1 FP** | Zero noise on real late-2026 frontier-agent production PRs |
| **Closed-loop rescue ablation** ([single](./bench/tier2-frontier-rescue-v17-results.json) · [joint](./bench/tier2-joint-frontier-rescue-v18-results.json) · [CEGIS](./bench/tier2-cegis-frontier-rescue-v19-results.json) · [Neon](./bench/tier2-neon-frontier-rescue-results.json)) | `N = 8` official `UNRESOLVED` PRs (blind) | **`Gemini Neon (Medium)` CEGIS:** **`8/8` (`100%`) blind detected** (`25` tests), **`6/8` (`75%`) blind healed** (`4/8` converged, `2/8` rolled back), **`1/8` (`django-15127`) rescued 4/4 runs** | Default-low CEGIS: `5/8` detected, `3/8` healed, `1/8` rescued (`33.3%` given heal) |
| **Spec-Contract, Weak-Test & Multi-Service** | `N = 36` (`12` Wrong-Spec, `12` Weak-Test, `12` PG 18.6 + CDP) | `F1 = 1.000` (`6/6` TP, `0/6` FP each, `$0`) | Live PostgreSQL 18.6 (`--pg-url`) + 2-process Auth/Gateway CDP |
| **Red-Team PR corpus** ([json](./bench/red-team-sandbox-v19-results.json)) | `N = 6` malicious PR attacks | **`6/6` blocked** under `--sandbox-node-perm` | Closes bare-host FS escape (`rt-5`) & outbound socket (`rt-6`); `--sandbox-docker` covers all languages |
| **Multi-tenant enterprise server (private)** ([json](./bench/saas-a2z-v15-results.json)) | `N = 24` concurrent webhooks + `8` HTTP security probes | `8/8` security probes · `68.6–74.0 PRs/min` · `10ms` overhead · `24/24` Ed25519 + SARIF | `0/4` canary secret leaks, `F1 = 0.923`, `$0` LLM cost (server code kept private) |

</details>

---

## Security & Scope Boundaries

- **Local-first, zero telemetry:** MutaProof sends no analytics, update pings, or code off your machine. Outbound calls happen only if you explicitly pass `--llm-url`.
- **Sandboxing:** `--sandbox-node-perm` enforces Node 24 filesystem confinement (`ERR_ACCESS_DENIED`) and blocks JS network modules (`6/6` Red-Team attacks blocked). For untrusted fork PRs in Python, Go, Rust, Ruby, Java, or native addons, use `--sandbox-docker` (`--network=none --read-only --cap-drop=ALL`). See [docs/THREAT_MODEL.md](./docs/THREAT_MODEL.md).
- **Honest scope boundaries:**
  1. **Unstated intent & architecture:** Execution cannot infer unwritten product rules or architectural preferences when a PR has 100% test coverage and no written spec/doctest/intent.
  2. **Environment parity:** MutaProof runs inside your CI/Docker environment rather than provisioning vendor-hosted multi-container stacks (e.g., Sentry, Keycloak).
  3. **Blind rescue ceiling:** Automatic blind rescue on official `UNRESOLVED` `SWE-bench` patches currently sits at `1/8` (`12.5%` overall, `33.3%` given blind heal) because blind counterexamples do not always capture every hidden test edge case.
  4. **Adoption stage:** Verified locally (`44` engine tests, `0` lint violations across `80` files); external production org adoption has not happened yet.

---

## Development & License

```bash
pnpm install && pnpm run build && pnpm run bundle:standalone && pnpm run lint && pnpm test
```

*Legacy compatibility:* The `conclave-diff` binary alias and `.conclave.json` config files remain supported for backward compatibility with earlier internal benchmark artifacts.

Licensed under [Apache-2.0](./LICENSE).
