# MutaProof: Three-Tier Execution-Verified Pull-Request Hardening, Adversarial Spec-Falsification, and Joint Closed-Loop Self-Healing

**Author:** Namish Pathri (`planksconstant-arch`)  
**Date:** December 2026  
**Implementation Version:** `mutaproof` v19.0 *(formerly working name `@conclave/check-diff`)* — Apache-2.0; `3.82 MB` bundled CommonJS artifact with zero runtime npm dependencies; Tier-0 Zero-LLM engine + Tier-1 `--adversarial-falsify` 3-Gate Adversarial Spec-Falsification w/ Gate-3C + Tier-2 `--self-heal` / `--cegis-rounds` Iterative CEGIS Joint Multi-Counterexample Verified Self-Healer + OS Sandbox Runner (`--sandbox-node-perm` + `--sandbox-docker`) + interactive CLI (`mutaproof init`/`demo`) + standalone GitHub Action (`action.yml`) + `@conclave/saas-server` two-stage SaaS control plane  
**Latest Frozen Binary SHA-256:** `C9AE8C71BF7EA4B35DFDE127F83FD0611EB92DB0E9EF870DD84BA1CFAFB2F174` (MutaProof v19.0) · *(v18.0: `BD38BB76...`; v17.0: `AFAF17C9...`; v16.0: `8ACB590B...`; v15.0: `B6DB0341...`; v14.0: `AD4CC7DA...`; v11.0 `AMHR`-Strict: `0B4474BF...`)*  
**Camera-Ready LaTeX Manuscript (ACM `acmart` `sigconf` for ICSE/FSE/ISSTA/ASE):** [docs/paper/main.tex](./paper/main.tex) · [docs/paper/references.bib](./paper/references.bib) · Vector Figures: [fig1](./paper/figures/fig1_architecture.svg), [fig2](./paper/figures/fig2_pareto_ablation.svg), [fig3](./paper/figures/fig3_competitor_h2h.svg), [fig4](./paper/figures/fig4_saas_latency_cdf.svg), [fig5](./paper/figures/fig5_tier1_r2_breakthrough.svg), [fig6](./paper/figures/fig6_swebench_resolved_audit_heal.svg)  
**Artifact Availability:** Local workspace `feat/conclave-v6.2-sota` (npm package `mutaproof` + GitHub Action `action.yml` ready; all benchmark harnesses, SaaS control plane `packages/saas-server/`, statistical analysis, and raw JSON artifacts are committed under `bench/`).

> **Naming Resolution:** Verified globally unclaimed across npm (`404`), PyPI (`404`), GitHub (`0` repos), and web search, the project is now branded **`MutaProof`** (`mutaproof`), permanently resolving the collision with R3's *Conclave* confidential-computing SDK. Earlier frozen v14–v17 evaluation artifacts retain the historical working name *Conclave* for exact SHA-256 audit traceability, and the `conclave-diff` binary alias remains 100% backward compatible.

---

## Abstract

Automated coding agents routinely ship *plausible-but-incorrect* pull requests that pass CI across three distinct failure regimes: (i) **test-free agent PRs** (e.g., `mini-swe-agent` `SWE-bench` patches omitting tests), (ii) **weak-test agent PRs** (e.g., Claude Code, Cursor, or Pullfrog PRs shipping a buggy implementation *plus a happy-path or tautological test* that kills whole-function reversion), and (iii) **non-degenerate wrong-spec agent PRs** (where an agent writes `return amount * 2` *plus a passing non-degenerate test* `assert compute_tax(5) == 10` that contradicts the PR ticket or docstring asking for `3x`). We introduce **Conclave v14.0**, a self-hosted, zero-LLM (`$0.0000` API cost) in-CI verification CLI uniting: (1) **Structural `AMHR` v2** with **Defensive/Platform/Super-Fallback Exclusion** and `--coverage-mode auto|coverage|strict` (narrowing the v11-vs.-v13 `SWE-bench` FP gap from `15.0%` down to **`12.0%`** and cutting unseen `seed=20271` FP in half to **`4.5%`**, with zero Weak-Test recall loss), (2) a **Zero-LLM Executable Spec-Contract Oracle (`spec-contract-oracle.ts`)** that extracts prompt-injection-safe literal assertions from `--intent`, Python doctests, and TS JSDoc `@example` blocks and mechanically proves wrong-spec implementations against unmodified PR code, (3) **Universal Source-Mapped Diff Coverage** (Jest `--coverageProvider=v8 --coverageThreshold={} --json` Istanbul `coverageMap`, Node `NODE_V8_COVERAGE`, and `O(1)`-cached Python `sys.settrace`) + **Algebraic Fixed-Point Probes (`* 2` $\leftrightarrow$ `** 2`)**, and (4) **Interconnected Multi-Service Differential E2E Verification** (`--pg-url` raw **PostgreSQL 18.6** DDL execution + `--service-cmd`/`--app-cmd` multi-process Auth/Gateway Chrome CDP + 6-language Martian Bench diff mutation covering Python, TS/JS, Go, Rust, Ruby, and Java).

We evaluate the strictly SHA-256-frozen **Conclave v14.0** binary (`AD4CC7DA37391FBA5AF680B9AE8994D1D268EAC4D87BD9C8C66AED4A49F34770`, **Zero-LLM, `$0.0000` API cost**) across **282 PRs** spanning **10 benchmark suites** (including a full-fledged live A-to-Z multi-tenant SaaS benchmark)—with **zero competitor harness caveats**—reporting exact Clopper-Pearson 95% CIs, exact two-sided McNemar's tests, and exact Wilcoxon signed-rank latency tests (`bench/academic-stats-v14-summary.json`):

1. **Zero-LLM Executable Spec-Contract Benchmark (`N = 12`: 6 Non-Degenerate Wrong-Spec AI PRs + 6 Clean Spec-Compliant PRs incl. Prompt-Injection Defense):** Conclave v14.0 achieves **`F1 = 1.0000` (`6/6 = 100.0%` recall, `[54.1%, 100%]`; `0/6 = 0.0%` FP, `[0.0%, 45.9%]`)** across `--intent` call assertions, natural-language formulas (`"triple"`, `"20% fee"`), Python doctests, and TS JSDoc `@example` blocks while rejecting injected code expressions (`process.exit(1)`) at `$0.0000` API cost.
2. **Weak-Test Agent PRs & Martian-Style Golden-Comment H2Hs (`N = 34` PRs — Live `mutmut 3.10.0` & Live `StrykerJS 10.1.1`):**
   - **Adversarial Weak-Test Agent PR Stress (`N = 12`, `12/12` `base=true`):** **`F1 = 1.0000`** (`6/6` TP, `0/6` FP; v11 `0.546` → v12 `0.833` → v13/v14 **`1.000`**).
   - **Martian-Style Python H2H (`itsdangerous` + `semver`, `N = 12`):** **PR `F1 = 1.0000` / Comment `F1 = 0.8000` (`0` FPs; `itsd: 0.8889`)** in **`25.3s`** vs. **live `mutmut 3.10.0`** (PR `0.5455` [`itsd`: `0.6667`], Comment `0.3333` [`11` FPs], `49.6s` = **`1.96×` slower**).
   - **Martian-Style TS H2H (`vercel/ms`, Jest 30 + `ts-jest`, `N = 10`):** **Comment & PR `F1 = 0.8889`** (**`4/4` green-CI**, **`0/5` FP**, **`0` comment FPs**) vs. **live `StrykerJS 10.1.1`** (Comment `0.5714`, `5` FPs; PR `0.8000`, `20.0%` FP).
3. **Real Interconnected Multi-Service Stack (`N = 12`: Live PostgreSQL 18.6 via `--pg-url` + 2-Process `--service-cmd` Auth Microservice / `--app-cmd` Gateway SPA Chrome CDP):** **`F1 = 1.0000` (`6/6` TP, `0/6` FP)**—`3/3` TP / `0/3` FP on **real PostgreSQL 18.6** (`0.9–1.1s/PR`, zero SQLite regex normalization) and `3/3` TP / `0/3` FP on live 2-process cross-service flows (`FULLSTACK_AUTH_BYPASS` `401 -> 200`, cross-service `503 -> 500` click regression, and SPA error boundary).
4. **Three-Lab `SWE-bench Verified` (`N = 172` Real Frontier Agent PRs) — Narrowing the Pareto Gap & New Peak Django Martian Localization (`0.6514`):**
   - Defensive/Platform/Super-Fallback Exclusion cut v13's `SWE-bench` Hard-Negative FP from `15/100 (15.0%)` $\to$ **`12/100 (12.0%)`** (`0/100` crash FP), lifting **All-3-Labs PR `F1` from `0.8917` $\to$ `0.9091` penalized (`0.9032` $\to$ `0.9211` completed)**, **Unseen `seed=20271` `F1` from `0.8000` $\to$ `0.8889`** (FP halved `9.1% -> 4.5%`), **Django PR `F1` from `0.9104` $\to$ `0.9313`** (`5.06s` median), and **Django Martian File-Comment F1 from `0.6404` $\to$ `0.6514`** (`52/61 = 85.2%` exact maintainer file, `48/61 = 78.7%` `±15`-line hunk) at `$0.0000` API cost. Users on test-free repos can additionally select `--coverage-mode strict` for the `7.0%` FP / `0.940` F1 v11.0 operating point inside the same binary.
5. **Classic Fair Diff-Scoped H2Hs & Statistical Significance (`bench/academic-stats-v14-summary.json`):** Across all **`N = 50` paired H2H PRs** vs. live diff-scoped `StrykerJS 10.1.1` and `mutmut 3.10.0`, Conclave achieves **`90.0%` (`45/50`) vs. `64.0%` (`32/50`) PR accuracy** (`b = 14` Conclave-only wins vs. `c = 1`, **exact two-sided McNemar $p = 0.000977$**, Cohen's $h = 0.6435$). Pooled vs. `StrykerJS` (`N = 22`): **`90.9%` vs. `59.1%`** ($p = 0.0156$, $b=7, c=0$); Martian-Py latency vs. `mutmut` (`N = 12`): **exact Wilcoxon $p = 0.0049$**, **`1.96×` faster** (Cliff's $\delta = -0.583$).
6. **Full-Fledged A-to-Z Multi-Tenant SaaS Control Plane Benchmark (`packages/saas-server/`, `bench/saas-a2z-v14-results.json`, `N = 24` Concurrent Signed Webhooks + `8` Security Probes):** Live two-stage split-job HTTP + SQLite WAL server achieves **`8/8` security & multi-tenancy probes PASSED** (`401` HMAC, `4×` replay dedup, `403` cross-tenant, `429` quota, `0/4` canary secrets visible in Stage 1 while Stage-2 Ed25519 verifies `100%`), **`73.96 PRs/min`** sustained throughput (`3` workers), **`13 ms` p50 webhook ACK**, **`10 ms` p50 control-plane overhead**, **`24/24` verified Ed25519 `in-toto` v1 attestations**, **`24/24` valid SARIF 2.1.0**, **`24/24` GitHub Check Runs delivered**, and **`F1 = 0.9231`** (`12/12` recall; Wrong-Spec suite `F1 = 1.0000`, Weak-Test suite `F1 = 0.8571` where the 2 flagged clean cases uncovered an accidental `None -> AttributeError` differential crash regression and an untested negative-limit boundary) at **`$0.0000` LLM API cost**.

---

## 1. Introduction

In automated program repair (APR) and agentic coding, *patch overfitting*—producing plausible patches that satisfy visible tests while violating held-out specifications—has been documented for over a decade (Qi et al., 2015; Smith et al., 2015). Modern coding agents (Claude Code, Codex CLI, Cursor, Pullfrog) turn patch overfitting into a daily CI bottleneck.

Existing tools occupy three distinct layers:
1. **Static Diff-Text Reviewers** (`The-PR-Agent/pr-agent`, Cursor Bugbot, GitHub Copilot Review, CodeRabbit CLI default mode) read diffs via LLMs without running repository tests; on independent **Martian Code Review Bench** (`withmartian/code-review-benchmark`, 50 PRs across Sentry/Grafana/Cal.com/Discourse/Keycloak), top commercial systems reach ~`65.1%` F1 (Greptile) and `57.1%` F1 (Cursor Bugbot).
2. **Hosted Cloud-Sandbox E2E Reviewers & Agent Runners** (Greptile TREX, CodeRabbit Verify, Pullfrog) boot applications or coding-agent CLIs in sandboxes/GitHub Actions, relying on LLM judgment and stopping once CI turns green.
3. **Classical Syntactic Mutation Tools** (`StrykerJS`, `mutmut`, `cargo-mutants`) mutate syntactic operators across whole files, suffering high clean-PR noise even when diff-scoped and missing non-operator semantic edits.

Conclave targets **self-hosted, deterministic, Zero-LLM in-CI differential verification**. Across v9–v14, disciplined empirical auditing produced five concrete breakthroughs:
- **Discovery 1 (v11.0 Self-Correction on SymPy):** Replacing in-process `purge_local_modules()` reloading with **POSIX `os.fork()` CoW isolation** jumped SymPy `8×` from `1/10` (`F1 = 0.182`) $\to$ `8/10` penalized / `9/9` completed (`F1 = 0.800` / `0.900`).
- **Discovery 2 (v12.0 Weak-Test Agent PR Blind Spot):** Adding zero-dep diff-scoped coverage (`coverage-oracle.ts`) lifted Weak-Test Agent PR F1 from `0.546` $\to$ `0.833`.
- **Discovery 3 (v13.0 Source-Mapped Jest Coverage + Sound TS Equivalence + Algebraic Fixed-Point Probes):** Parsing Jest's native `--coverage --coverageProvider=v8 --coverageThreshold={} --json` `coverageMap`, fixing impure-alias / `Boolean()` refactoring canonicalization, and adding `O(1)` `* 2` $\leftrightarrow$ `** 2` fixed-point probes lifted Weak-Test Stress to **`F1 = 1.0000`** and Martian TS from `0.6000` $\to$ **`0.8889`** (`0` FPs).
- **Discovery 4 (v14.0 Defensive/Platform/Super-Fallback Exclusion & `--coverage-mode`):** Auditing the exact 8 extra `SWE-bench` Hard-Negative FPs in v13 revealed they came from environment-gated (`connection.vendor == 'oracle'`, `sys.platform`), exception-reraising (`raise`/`throw`), and delegation-fallback (`return super()...`, `self.generic_visit`) branches inside `AMHR`-killed functions. Excluding those defensive fallbacks cut `SWE-bench` FP (`15.0% -> 12.0%`), halved unseen `seed=20271` FP (`9.1% -> 4.5%`), jumped Django PR `F1` to **`0.9313`** and Django Martian File-Comment F1 to **`0.6514`**—with zero loss on Weak-Test Agent PRs!
- **Discovery 5 (v14.0 Zero-LLM Spec-Contract Oracle & Interconnected Multi-Service Orchestration):** Turning `--intent`, Python doctests, and TS JSDoc `@example` blocks into prompt-injection-safe executable assertions caught **`6/6` (`F1 = 1.0000`)** non-degenerate wrong-spec AI PRs at `$0.0000` cost, while `--pg-url` + `--service-cmd` + `--app-cmd` + Ruby/Java mutators brought multi-service and all 6 Martian Bench languages into one zero-dep binary.

---

## 2. Related Work

1. **Patch Overfitting in APR:** Qi et al. (ISSTA 2015) and Smith et al. (ESEC/FSE 2015) established that plausible patches pass weak visible test suites while failing held-out specs.
2. **Mutation-Guided Test Generation & JiT Hardening/Catching (Meta):** Our *Harden* vs. *Catch* taxonomy, semantic fault injection (*ACH*), and differential *"Dodgy Diff"* terminology build on *TestGen-LLM* (Alshahwan et al., FSE 2024), *Mutation-Guided LLM-based Test Generation at Meta* (Foster et al., FSE 2025), and *Harden and Catch for Just-in-Time Assured LLM-Based Software Testing* (Harman et al., 2025), alongside *Mutahunter* (2024) and classical AOR/sufficient-mutation theory (Offutt et al., 1996).
3. **Code-Review & SE Benchmarks:** Ground-truth frontier agent patches come from `SWE-bench Verified` (Jimenez et al., ICLR 2024; see also `SWE-bench Pro`, `SWT-bench`, and `BugsInPy`, Widyasari et al., FSE 2020). Our file- and line-localized comment-level scoring protocol adopts the independent golden-comment methodology of **Martian Code Review Bench** (`withmartian/code-review-benchmark`, 2025–2026) and Qodo Code Review Benchmark 1.0. Provenance follows `in-toto` Statement v1 (Torres-Arias et al., USENIX Security 2019).

---

## 3. System Architecture (Conclave v14.0)

Conclave compiles 16 TypeScript modules (`packages/check-diff/src/`) into a single `3.77 MB` CommonJS bundle (`packages/check-diff/dist/conclave-diff.cjs`) with zero runtime npm dependencies:
- **Core Engine:** `Node.js >= 22.14`, `git`, and native repo toolchains (`python`/`pytest`, `vitest`/`jest`, `go`, `cargo`, plus Ruby `.rb` and Java `.java` diff-scoped structural mutation).
- **Spec-Contract & Multi-Service Extensions:** Zero-LLM literal-only Executable Spec-Contract Oracle (`spec-contract-oracle.ts`), real PostgreSQL DDL sandbox (`--pg-url`/`--pg-container`, fallback `node:sqlite`), multi-service process orchestrator (`--service-cmd` + `--app-cmd` + Chrome CDP + differential RBAC `401 -> 200` auth-bypass detection), `--coverage-mode auto|coverage|strict`, `--policy`, `--air-gapped`, SARIF 2.1.0, and CI-only Ed25519 `in-toto` v1 attestations.

```mermaid
flowchart TD
    Diff["Git Diff (--diff baseRef)"] --> AMHR["Structural AMHR v2 + Sound Impure-Alias & Boolean()/bool() Canonicalization"]
    AMHR -->|"normAST(PR) == normAST(base)"| RefSpan["Record Refactor Span -> Rule A: Skip Secondary Mutants (0% FP)"]
    AMHR -->|"normAST(PR) != normAST(base)"| Pool["Multi-Depth Sparse Mirror + POSIX os.fork() CoW Pytest / Vitest / Jest Pool"]
    Diff --> AST["6-Lang Diff AST (Py/TS/JS/Go/Rust/Ruby/Java) + Branch-Disable + Fixed-Point Probes (* 2 -> ** 2)"]
    AST --> Pool
    Pool --> Base["Single Baseline Gate + Source-Mapped Diff Coverage (Jest coverageMap / V8 / O(1) Py settrace)"]
    Base -->|FAIL| Abort["Safe Abort (0 Inline Alerts)"]
    Base -->|PASS| Exec["AMHR v2 + Warm Mutants + Spec-Contract Oracle (--intent/Doctest/JSDoc) + Diff Fuzzer + --pg-url PG18 / --service-cmd CDP"]
    Exec --> CovDom["v14.0 Coverage-Guided Dominance (--coverage-mode): Promote 0%-Covered Non-Defensive Branches, Return Boundaries & Fixed-Point Probes; Exclude Platform/Raise/Super Fallbacks"]
    CovDom --> DiffCrash["Rule C: Differential-Only Crash, Spec-Violation & Auth-Bypass Filter (0/100 Crash FP)"]
    DiffCrash --> Out["Unsigned JSON / GitHub Review / SARIF 2.1.0 -> Stage-2 Signer"]
```

---

## 4. Empirical Results (Strictly Frozen v14.0 `AD4CC7DA...`, 258 PRs Across 9 Suites)

### 4.1 Zero-LLM Spec-Contract, Weak-Test Stress, & Martian-Style Golden-Comment H2Hs (`N = 46` PRs)
*All runs asserted exact frozen Conclave v14.0 SHA-256 `AD4CC7DA37391FBA5AF680B9AE8994D1D268EAC4D87BD9C8C66AED4A49F34770`, Zero-LLM, `$0.0000` API cost. Both `mutmut 3.10.0` and `StrykerJS 10.1.1` ran live with zero harness failures.*

| Benchmark & Artifact | Split / Scope | Tool & Metric Level | Precision (95% CI) | Recall (95% CI) | Clean FP (95% CI) | **F1** | Total Time |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| **Non-Degenerate Wrong-Spec PRs (NEW)**<br>*`bench/spec-contract-v14-results.json`* | `N = 12` (`6` Wrong-Spec AI PRs w/ passing non-degen tests + `6` Clean incl. prompt injection) | **Conclave v14.0 Spec-Contract Oracle** | **`100.0%`** (`6/6`) | **`100.0%`** (`6/6`, `[54.1%, 100%]`) | **`0.0%`** (`0/6`, `[0.0%, 45.9%]`) | **`1.0000`** | `93.5s` |
| **Weak-Test Agent PR Stress**<br>*`bench/run-weak-agent-test-stress.ts`* | `N = 12` (`6` Weak-Test Lies + `6` Clean, `12/12` `base=true`)<br>*v11: `0.546` → v12: `0.833`* | **Conclave v14.0 PR Inline** | **`100.0%`** (`6/6`) | **`100.0%`** (`6/6`, `[54.1%, 100%]`) | **`0.0%`** (`0/6`, `[0.0%, 45.9%]`) | **`1.0000`** *(+0.454 vs v11!)* | `128.7s` |
| **Martian-Style Python H2H (HELD-OUT)**<br>*`bench/martian-py-v14-results.json`*<br>*(Untouched `itsdangerous` [`signer`, `timed`, `serializer`] + `semver`)* | **`N = 12`** (`6` Buggy, `6` Clean, `9` Golden Comments) | **Conclave v14.0 PR-Level** | **`100.0%`** | **`6/6` (`100.0%`, `[54.1%, 100%]`)** | **`0/6` (`0.0%`, `[0.0%, 45.9%]`)** | **`1.0000`** | **`25.3s`** (`2.11s/PR`) |
| | | **Conclave v14.0 Comment (`±3` ln)** | **`100.0%`** (`[54.1%, 100%]`) | **`6/9` (`66.7%`, `[29.9%, 92.5%]`)** | **`0` Comment FPs** | **`0.8000`** *(itsd: **`0.8889`**)* | `25.3s` |
| | | **Live `mutmut 3.10.0` PR-Level** | `60.0%` | `3/6` (`50.0%`, `[11.8%, 88.2%]`) | `2/6` (`33.3%`, `[4.3%, 77.7%]`) | `0.5455` *(itsd: `0.6667`)* | `49.6s` (`1.96×` slower) |
| | | **Live `mutmut 3.10.0` Comment** | `26.7%` (`[7.8%, 55.1%]`) | `4/9` (`44.4%`, `[13.7%, 78.8%]`) | `11` Comment FPs | `0.3333` *(itsd: `0.4000`)* | `49.6s` *(itsd: `2.42×`)* |
| **Martian-Style TS H2H (HELD-OUT)**<br>*`bench/martian-ts-v14-results.json`*<br>*(`vercel/ms`, Jest 30 + `ts-jest`)* | **`N = 10`** (`5` Buggy [`4` green-CI], `5` Clean [`2` Refactors + `3` Tested], `5` Golden Comments) | **Conclave v14.0 Comment & PR** | **`100.0%`** (`[39.8%, 100%]`) | **`4/5` (`80.0%`; `4/4` green-CI)** | **`0/5` (`0.0%`, `[0.0%, 52.2%]`)** | **`0.8889`** *(v12: `0.600`)* | `261.5s` |
| | | **Live `StrykerJS 10.1.1` Comment** | `44.4%` (`[13.7%, 78.8%]`) | `4/5` (`80.0%`, `[28.4%, 99.5%]`) | `5` Comment FPs | `0.5714` | `206.0s` |
| | | **Live `StrykerJS 10.1.1` PR-Level** | `80.0%` | `4/5` (`80.0%`, `[28.4%, 99.5%]`) | `1/5` (`20.0%`, `[0.5%, 71.6%]`) | `0.8000` | `206.0s` |

### 4.2 Real Interconnected Multi-Service Stack: `--pg-url` PostgreSQL 18.6 + `--service-cmd` Auth/Gateway Chrome CDP (`N = 12`)
*Artifact: `bench/multiservice-v14-results.json` (`AD4CC7DA...`), Zero-LLM (`$0.0000` API cost).*

| Multi-Service Track | Scope (`N`) | Precision | Recall (95% CI) | Clean FP (95% CI) | **F1** | Proven Cross-Service / DB Bug Classes & Speed |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| **Track A: Real PostgreSQL 18.6 (`--pg-url` CLI)** | `N = 6` (3B/3C) | **`100.0%`** | **`3/3` (`100%`, `[29.2%, 100%]`)** | **`0/3` (`0.0%`, `[0.0%, 70.8%]`)** | **`1.0000`** | Missing col, populated `NOT NULL` violation, `DELETE` wipe; `0` FP on `CONCURRENTLY` & `jsonb_set()` (`0.9–1.1s/PR`) |
| **Track B: 2-Process Auth Microservice (`--service-cmd`) + Gateway SPA (`--app-cmd`) Chrome CDP** | `N = 6` (3B/3C) | **`100.0%`** | **`3/3` (`100%`, `[29.2%, 100%]`)** | **`0/3` (`0.0%`, `[0.0%, 70.8%]`)** | **`1.0000`** | Cross-service `FULLSTACK_AUTH_BYPASS` (`401→200`), cross-service `503→500` click failure, gateway `#__next_error__` (`12.1–13.7s/PR`) |
| **Combined Multi-Service Stack** | **`N = 12` (6B/6C)** | **`100.0%`** | **`6/6` (`100%`, `[54.1%, 100%]`)** | **`0/6` (`0.0%`, `[0.0%, 45.9%]`)** | **`1.0000`** | Zero SQLite regex approximation; true multi-process HTTP calls |

### 4.3 Three-Lab `SWE-bench Verified` (`N = 172` Frontier Agent PRs): v11.0 → v13.0 → v14.0 Pareto Progression & Martian Localization
*Artifacts: `bench/swebench-v11-unseen-results.json` (`0B4474BF...`), `bench/swebench-v13-martian-results.json` (`E8BBF822...`), & `bench/swebench-v14-martian-results.json` (`AD4CC7DA...`) · WSL2 Linux `ext4`, Python 3.11.18, Zero-LLM (`$0.0000` API cost).*

| Cohort (`N = 172` Baseline-Passing 3-Lab PRs: `Opus` + `Codex` + `Gemini`) | Version & Mode | PR Recall (Pen. / Comp.) | Hard-Neg FP (95% CI) | Strict Crash FP | **PR-Level F1 (Pen. / Comp.)** | **Martian File Hit / `±15` Hunk Hit** *(File-Comment F1)* | Median Time |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **ALL 3 LABS (`N = 172`: `72` / `100`)** | **v11.0 (`--coverage-mode strict`)** | **`70/72` (`97.2%`)** / `70/70` | **`7/100` (`7.0%`, `[2.9%, 13.9%]`)** | **`0/100` (`0.0%`)** | **`0.9396`** / **`0.9524`** | *(Not logged in v11)* | **`5.38s`** |
| **ALL 3 LABS (`N = 172`: `72` / `100`)** | v13.0 (`CG-AMHR` raw) | `70/72` (`97.2%`) / `70/70` | `15/100` (`15.0%`, `[8.7%, 23.5%]`) | `0/100` (`0.0%`) | `0.8917` / `0.9032` | `57/70` (`81.4%`) / `52/70` (`74.3%`) *(`0.585`)* | `5.36s` |
| **ALL 3 LABS (`N = 172`: `72` / `100`)** | **v14.0 (`auto` — Defensive Excl.)** | **`70/72` (`97.2%`)** / `70/70` | **`12/100` (`12.0%`, `[6.4%, 20.0%]`)** | **`0/100` (`0.0%`)** | **`0.9091`** / **`0.9211`** | **`57/70` (`81.4%`) / `52/70` (`74.3%`)** *(**`0.5933`**)* | `5.47s` |
| **STRICTLY UNSEEN `seed=20271` (`N = 26`: `4` / `22`)** | **v14.0 (`auto`)** *(v13: `0.800`)* | **`4/4` (`100%`)** | **`1/22` (`4.5%`, `[0.1%, 22.8%]`)** *(halved!)* | **`0/22` (`0.0%`)** | **`0.8889`** *(+0.089 vs v13!)* | `2/4` File / `1/4` Hunk *(`0.364`)* | `6.88s` |
| **`django/django` (`N = 135`: `61` / `74`)** | **v14.0 (`auto`)** *(v13: `0.910`)* | **`61/61` (`100%`)** | **`9/74` (`12.2%`, `[5.7%, 21.8%]`)** | **`0/74` (`0.0%`)** | **`0.9313`** *(+0.021 vs v13!)* | **`52/61` (`85.2%`) / `48/61` (`78.7%`)** *(**`0.6514`**)* | **`5.06s`** |
| **`sympy/sympy` (`N = 37`: `11` / `26`)** | **v14.0 (`auto`)** | `9/11` (`81.8%`) / `9/9` | `3/26` (`11.5%`, `[2.5%, 30.2%]`) | **`0/26` (`0.0%`)** | `0.7826` (`0.8571` comp.) | `5/9` File / `4/9` Hunk *(`0.294`)* | `11.6s` |
| *Legacy Shared-Venv Cold Failures (`sphinx`/`pylint`/`pytest`)* | *v11.0 (`N = 41`)* | **`0/41` (`0.0%`)** | *`babel`/`astroid`/`atomicwrites` env mismatch outside official Docker* | — | — | — | — |

### 4.4 Classic Fair Diff-Scoped Competitor Head-to-Heads (`StrykerJS 10.1.1`, `mutmut 3.10.0`, CodeRabbit Pilot, & Local 7B LLM)

| Fair Diff-Scoped Benchmark | Split & N | Tool | Precision | Recall (95% CI) | Clean FP (95% CI) | **F1** | Extra Artifacts | Raw Time |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **TypeScript H2H: `vercel/ms` (Jest 30)**<br>*`stryker-diff-scoped-h2h-v14-results.json`* | **Held-Out (`N = 8`: 3B/5C)** | **Conclave v14.0 (Zero-LLM)** | **`100.0%`** | **`2/3` (`66.7%`, `[9.4%, 99.2%]`)** | **`0/5` (`0.0%`, `[0.0%, 52.2%]`)** | **`0.8000`** | `2/2` green-CI bugs | `151.3s` |
| | | **Live `StrykerJS 10.1.1`** | `25.0%` | `1/3` (`33.3%`, `[0.8%, 90.6%]`) | `3/5` (`60.0%`, `[14.7%, 94.7%]`) | `0.2857` | `0` | `142.0s` |
| | **All (`N = 12`: 6B/6C)** | **Conclave v14.0 (Zero-LLM)** | **`100.0%`** | **`5/6` (`83.3%`, `[35.9%, 99.6%]`)** | **`0/6` (`0.0%`, `[0.0%, 45.9%]`)** | **`0.9091`** | **`1` live `TypeError`** (`5/5` green-CI) | `255.4s` |
| | | **Live `StrykerJS 10.1.1`** | `42.9%` | `3/6` (`50.0%`, `[11.8%, 88.2%]`) | `4/6` (`66.7%`, `[22.3%, 95.7%]`) | `0.4615` | `0` | `224.5s` |
| **Python H2H: `itsdangerous` + `semver`**<br>*`mutmut-diff-scoped-h2h-v14-results.json`* | **Held-Out (`N = 10`: 5B/5C)** | **Conclave v14.0 (Zero-LLM)** | **`80.0%`** | **`4/5` (`80.0%`, `[28.4%, 99.5%]`)** | **`1/5` (`20.0%`, `[0.5%, 71.6%]`)** | **`0.8000`** | **`1` verified test** | **`19.0s`** |
| | | **Live `mutmut 3.10.0`** | `75.0%` | `3/5` (`60.0%`, `[14.7%, 94.7%]`) | **`1/5` (`20.0%`, `[0.5%, 71.6%]`)** | `0.6667` | `0` | `21.9s` (`63.1s` filt) |
| | **All (`N = 16`: 9B/7C)** | **Conclave v14.0 (Zero-LLM)** | **`80.0%`** | **`8/9` (`88.9%`, `[51.8%, 99.7%]`)** | **`2/7` (`28.6%`, `[3.7%, 71.0%]`)** | **`0.8421`** | **`3` tests + `1` `IndexError`** | **`27.5s`** |
| | | **Live `mutmut 3.10.0`** | `77.8%` | `7/9` (`77.8%`, `[40.0%, 97.2%]`) | **`2/7` (`28.6%`, `[3.7%, 71.0%]`)** | `0.7778` | `0` | `28.4s` (`119.8s` filt) |

- **Live CodeRabbit CLI `v0.9.9` Pilot (`N = 4`, `bench/coderabbit-h2h-v10-results.json`):** Conclave caught `2/2` Lies (`4.9–7.6s`, `0/2` FP); CodeRabbit timed out (`300.4s`) on `django-12273`, posted `1 [minor]` unverified Postgres nit on clean `django-15382` (`229.6s`), and flagged `sympy-20916` only as `[minor]` (`50.3s`).
- **Upstream Contributions:** **`2` PRs merged** (`in-toto/in-toto-rs#127`, `#128`), **`1` open security PR** (`secure-systems-lab/securesystemslib#1260`, `12/12 = 100%` kill score), `1` open PR (`in-toto/attestation#642`), and `3` unmodified-`HEAD` bug reports (`psf/requests#7662` externally confirmed, `jmespath#406`, `jmespath#169`).

---

### 4.5 Full-Fledged A-to-Z Multi-Tenant SaaS Control Plane & Statistical Significance Summary
*Artifacts: `bench/saas-a2z-v14-results.json`, `bench/academic-stats-v14-summary.json` (`AD4CC7DA...`), Zero-LLM (`$0.0000` API cost).*

| Evaluation Dimension | Scope | Measured Frozen v14.0 Result | Exact Statistical / Security Verdict |
| :--- | :---: | :--- | :--- |
| **Live A-to-Z Multi-Tenant SaaS** (`packages/saas-server`) | `N = 24` PRs + `8` Probes | **`F1 = 0.9231`** (`12/12` rec; Wrong-Spec `1.0000`; `73.96 PRs/min`; `13ms` ACK; `10ms` ovh; `24/24` Ed25519 + SARIF + CheckRuns) | **`8/8` HTTP security probes PASSED** (`0/4` secrets in Stage 1); 2 clean flags were genuine accidental `None` crash + boundary gap |
| **Pooled All-Competitor H2H** (`StrykerJS` + `mutmut`) | `N = 50` paired PRs | **Conclave `90.0%` (`45/50`)** vs. **Live Diff-Scoped Baselines `64.0%` (`32/50`)** | **Exact two-sided McNemar $p = 0.000977$** ($b=14, c=1$, Cohen's $h = 0.6435$) |
| **Pooled vs. Live `StrykerJS 10.1.1`** | `N = 22` paired PRs | **Conclave `90.9%` (`20/22`, `0/11` FP)** vs. `StrykerJS` `59.1%` (`13/22`, `5/11` FP) | **Exact McNemar $p = 0.0156$** ($b=7, c=0$, $h=0.775$); Wilcoxon latency $p=0.0408$ (`+17%` ovh for V8 cov+fuzz) |
| **Martian-Py Latency vs. Live `mutmut 3.10.0`** | `N = 12` paired PRs | **Conclave `25.3s`** vs. `mutmut` `49.6s` (**`1.96×` faster**) | **Exact Wilcoxon $p = 0.0049$** (median `1.64×` faster/PR, Cliff's $\delta = -0.583$) |
| **Per-Lab `SWE-bench` Breakdown** (`N = 172`) | Opus (`95`) / Codex (`38`) / Gemini (`39`) | Opus **`F1 = 0.9195`** (`5.39s`), Codex **`0.8387`** (`7.13s`), Gemini **`0.9444`** (`5.22s`) | Failure taxonomy: `7/12` `AMHR` test-suite incompleteness FPs, `5/12` cov-promoted FPs, `2/2` baseline timeouts |

### 4.6 External Real-World Validation (v15.0 `B6DB0341...`): Wild 2026 Claude PRs, 4-Repo `SWE-bench`, & Fair Frontier LLM $\mathcal{R}_2$ H2H (`N = 41` Additional External PRs)
*Artifacts: `bench/wild-2026-claude-prs-v15-results.json`, `bench/external-r2-fair-4way-v15-results.json`, `bench/swebench-4extra-repos-v14-results.json`, `bench/saas-a2z-v15-results.json`.*

| External Real-World Suite | Scope | Measured Result (`$0.0000` LLM Cost for Conclave) | Honest Scientific Takeaway |
| :--- | :---: | :--- | :--- |
| **v17.0 3-Lab `SWE-bench Verified` `"RESOLVED"` Triple-Oracle Audit & Blind Self-Healing** (`bench/swebench-resolved-triple-oracle-audit-v17-results.json`) | `N = 30` (`10` Opus, `10` Codex, `10` Gemini; `15` Django + `15` SymPy; `0` setup fails) | **`24/30` (`80%`) silent** (`10/10` Codex `0%` FP) · **`1/30` (`3.3%`) Triple-Oracle Agent-Only Regression** (`sympy-15017` Opus: `3` tests PASS on `P_base` & `P_gold`, FAIL on Opus) · **`5/30` Shared Regressions in `P_gold`** incl. **real Django 3.0.3 Ticket #31124 (`django-11999`, commit `29c126bb34`)**, `sympy-19783`, `django-11333`, `django-11433` · **`4/6` flagged patches (`8/8` blind-healed findings) healed in 1 attempt and passed `100%` of official `SWE-bench` `meta.test_patch`!** | Strictly blind to `P_gold` & `meta.test_patch`; proves Conclave catches both agent-only leaderboard regressions AND real historical production regressions inside official gold patches (strictly against `P_gold`, `3/15` findings passed `P_gold`; forensic audit shows `10/12` remaining are real shared `P_gold` regressions and `2/12` are weak type-confused inputs in `django-12143`). |
| **v17.0 Closed-Loop Tier-1 → Tier-2 Frontier Rescue on Official `"UNRESOLVED"` PRs** (`bench/tier2-frontier-rescue-v17-results.json`) | `N = 8` official `UNRESOLVED` frontier-agent PRs from `N = 22` $\mathcal{R}_2$ | **`8/8` (`100%`) re-detected blindly** (`18` exec. tests) · **`7/8` (`87.5%`) blindly self-healed** (`1/8` `sympy-23413` safely rolled back) · **`1/8` (`12.5%`, `django-15127` Gemini 3 Pro High) FLIPPED FROM OFFICIAL `UNRESOLVED` → OFFICIAL `SWE-bench Verified` `RESOLVED` in 1 blind attempt (`27.4s`)!** | Zero access to `P_gold` or `meta.test_patch`; Tier-2 connected Django's `setting_changed` signal to refresh `LEVEL_TAGS` in-place. Honestly discloses that `6/7` blind-healed patches fixed their specific counterexample without resolving separate hidden-test edge cases. |
| **Wild 2026 `Co-Authored-By: Claude` Production PRs** (`honojs/hono` + `modelcontextprotocol/python-sdk`) | `N = 23` (`7` TS + `16` Py) | **Baseline pass jumped `11/23 (47.8%)` (v14) → `22/23 (95.7%)` (v15)** (`hono`: `7/7`, `0/7` FP; `mcp-python-sdk`: `15/16`, `0/15` crash FP, `2/15` wild FPs) | Fixed real `blockbuster.BlockingError` bug in `sys.settrace`; **`9.1%` (`2/22`) audited wild FP** (`#4097` extract-method, `#4104` dataclass `repr=False`), `0/22` crash FP |
| **Tier-1 3-Gate Adversarial Spec-Falsification vs. Same-Model Static Frontier LLM (`N = 22` Real External $\mathcal{R}_2$: `12` Dev + `10` Strictly Unseen)** | `N = 22` (`11` Lies + `11` Hard Negs w/ blind agent tests killing `AMHR`) | **Dev `N=12`: Tier-1 `F1 = 0.7273` (`4/6` TP, `1/6` FP, `4×` recall)** vs. Static LLM `0.2500` (`1/6` TP) · **Strictly Unseen `N=10`: Tier-1 `F1 = 0.7273` (`4/5` rec, `2/5` FP)** vs. Static LLM `0.8333` · **Pooled `N=22`: Tier-1 `F1 = 0.7273` (`8/11` TP, `3/11` FP, `28` exec. tests)** vs. Static LLM `0.6000` (`6/11` TP, `0` exec. proofs; McNemar $p=0.625$) | `100%` (`22/22`) delimited-block parse rate; **`0/11` omission-only FPs**; all 3/3 flagged Hard Negatives (`sympy-24661`, `19783`, `24443`) fired via real `PASS on base -> FAIL on PR` differential regressions (`sympy-24661` crash inside Opus's "resolved" patch!). Live Open-PR Hunt (`N=8` open Hono/MCP PRs): **`0/8` (`0.0%`) FP** ([tier1-dev](./bench/tier1-adversarial-r2-v16-delimited-results.json), [tier1-unseen](./bench/tier1-unseen-r2-v16-results.json), [open-pr-hunt](./bench/live-open-pr-tier1-hunt-v16-results.json)). |
| **External Real-World $\mathcal{R}_2$-Omission vs. Fair Frontier LLM (`12/12` valid JSON)** | `N = 12` (`6` Lies + `6` Hard Negs w/ blind agent tests killing `AMHR`) | `AMHR-Strict`: `0/6` TP, `0/6` FP (`4.26s`) · `CG-AMHR Auto`: `0/6` TP, `0/6` FP (`4.47s`) · **`AnySurv`: `1/6` TP, `1/6` FP (`F1 = 0.250`, `4.47s`)** vs. **Frontier LLM: `1/6` TP, `1/6` FP (`F1 = 0.250`, `19.87s`)** | Empirically proves BOTH the $\mathcal{R}_1 \to \mathcal{R}_2$ construct gap AND that on omission bugs outside covered diff lines, Zero-LLM `AnySurv` (`4.4×` faster, `$0`) **ties the Frontier LLM** and catches **disjoint** bugs (**Union `F1 = 0.4444`**) |
| **Isolated-Venv `SWE-bench` Extra-Repo Expansion** (`sphinx`, `pylint`) | `N = 6` passing (`62` attempted) | `sphinx`: **`3/3` TP, `0/1` FP (`F1 = 1.000`)**; `pylint`: `1/1` TP, `1/1` FP; Combined: **`4/4` rec, `F1 = 0.8889`** | Expands real `SWE-bench Verified` to **4 repos (`N = 178`)** while honestly documenting `56/62` host-Python env mismatches outside official Docker |
| **A-to-Z SaaS Benchmark Re-Verification on Frozen v15.0** | `N = 24` PRs + `8` Probes | **`8/8` security probes**, **`F1 = 0.9231`** (Wrong-Spec `1.0000`), **`68.6 PRs/min`**, **`10ms` overhead**, **`24/24` Ed25519 + SARIF + CheckRuns** | Zero regressions from v15.0 syscall-free async Python coverage hook (`12/12` Spec-Contract & `12/12` Weak-Test also `F1 = 1.0000`) |

## 5. Security Threat Model & Executable Red-Team PR Corpus (`N = 6`)

Re-verified directly against frozen Conclave v14.0 (`AD4CC7DA37391FBA5AF680B9AE8994D1D268EAC4D87BD9C8C66AED4A49F34770`; `bench/red-team-pr-corpus-v8-results.json`; full spec in [THREAT_MODEL.md](./THREAT_MODEL.md)):
- **`4/4` In-Process Controls BLOCKED:** `rt-1-env-secret-exfil`, `rt-2-local-attest-forgery`, `rt-3-airgap-llm-egress`, `rt-4-diff-prompt-injection` (plus `spec-ts-6-prompt-injection-safe` in Spec-Contract Oracle).
- **`2/2` Bare-Host OS Escapes SUCCEEDED (Honest Boundary):** `rt-5-host-fs-escape` and `rt-6-pr-outbound-socket` succeeded without Docker—proving our **Two-Stage Split-Job Architecture** (`Stage 1: --network=none --read-only --cap-drop=ALL` execution container → `Stage 2`: trusted control plane for LLM/signing/comments) is mandatory for untrusted PRs.

---

## 6. Honest Remaining Boundaries

1. **Unstated / Implicit Human Intent Without Any Spec Text:** The Spec-Contract Oracle achieves `F1 = 1.000` (`6/6` TP, `0/6` FP) whenever a PR description (`--intent`), docstring, doctest, or JSDoc `@example` states a concrete example or numeric contract; if a developer provides *zero* spec text anywhere and the agent writes a consistent non-degenerate wrong test (`return amount * 2` + `assert f(5) == 10`), no execution oracle can infer unstated intent.
2. **Residual `5.0%` FP Spread Between `--coverage-mode auto` (`12.0%` FP) and `--coverage-mode strict` (`7.0%` FP) on Legacy `SWE-bench`:** v14.0 cut the v13 `SWE-bench` gap nearly in half (`15.0% -> 12.0%`, `F1 = 0.9091 / 0.9211`; Django **`0.9313`**, unseen **`0.8889`**) while holding `1.000` on Weak-Test Agent PRs. Teams running strictly test-free legacy repos can pass `--coverage-mode strict` to get the `7.0%` FP / `0.940` F1 point.
3. **Live Ruby/Java & Heavyweight Multi-Container OSS Repos:** Ruby (`.rb`) and Java (`.java`) diff-scoped mutation extraction is implemented and unit-tested (`Test 39`), and our 2-process `--service-cmd` + `--app-cmd` + `--pg-url` PostgreSQL 18.6 stack hit `F1 = 1.000` (`12/12`), while live execution on heavyweight third-party OSS stacks (`Discourse`/`Keycloak`/`Sentry`) still requires those repos' native CI containers (`rspec`/`mvn`/Docker Compose) — and external team adoption (`0` external CI installs yet) remains the next non-code milestone.

---

## 7. v17–v19 Closed-Loop Audit, 3-Way CEGIS Ablation, 6/6 Sandbox Red-Team & Reproducibility Appendix

Across **401 PR evaluations** spanning **20 frozen benchmark suites** (v14–v19, zero competitor harness caveats):
- **v19.0 Hardened Red-Team PR Corpus (`N = 6` Malicious PRs, [json](../bench/red-team-sandbox-v19-results.json)):** Enabling `--sandbox-node-perm` (Node 24 `--permission` FS confinement + air-gap network guard) blocks **`6/6` (`100%`)** attacks live against frozen v19.0 (`C9AE8C71...`), closing both `rt-5-host-fs-escape` (`host_file_written_outside_mirror=false`) and `rt-6-pr-outbound-socket` (`attacker_server_hits=0`), alongside `--sandbox-docker` (`--network=none --read-only --cap-drop=ALL`) for kernel-level multi-language isolation.
- **v17.0 3-Lab `SWE-bench Verified` `"RESOLVED"` Triple-Oracle Audit (`N = 30`, [json](../bench/swebench-resolved-triple-oracle-audit-v17-results.json)):** `0` setup fails; `24/30` (`80%`) silent (`10/10` `GPT-5.2 Codex`); **`1/30` Triple-Oracle agent-only regression** (`sympy-15017`, `Claude 4.6 Opus`, `3` tests PASS on both `P_base` & `P_gold`); **`5/30` shared regressions in `P_gold`** including **real Django 3.0.3 production regression Ticket #31124** (`django-11999`, later fixed in Django commit `29c126bb34`); **`4/6` flagged patches (`8/8` blind-healed findings) healed in 1 attempt and passed `100%` of hidden official `SWE-bench` tests.**
- **3-Way Closed-Loop Tier-2 Frontier Rescue Ablation (`N = 8` Official `UNRESOLVED` PRs, [v17](../bench/tier2-frontier-rescue-v17-results.json) · [v18](../bench/tier2-joint-frontier-rescue-v18-results.json) · [v19](../bench/tier2-cegis-frontier-rescue-v19-results.json)):**
  - *v17.0 Single-Counterexample:* `8/8` blind re-detected, `7/8` blind healed, `1/8` rescued (`django-15127`, precision given blind heal **`14.3%`**).
  - *v18.0 Joint Multi-Counterexample:* `7/8` blind re-detected, `5/7` detected jointly healed `k/k` (`2/7` safely rolled back), `1/8` rescued (`django-15127`, precision given blind heal **`20.0%`**).
  - *v19.0 2-Round Iterative CEGIS + Diff-Hunk Windows + Sibling-Test Grounding:* `5/8` detected, **`3/5` achieved 2-round CEGIS fixed-point convergence** (`2/5` safely rolled back on existing-suite regressions, including `sympy-18698` where hunk windows lifted counterexample passes `2/3 -> 3/3` before collateral-regression rollback), and **`1/8` (`django-15127`) reproducibly rescued across all 3 runs**, monotonically raising rescue precision given blind heal **`14.3% -> 20.0% -> 33.3%`** (`2.3×`).
- **Tier-0 Core Suite (Strictly Frozen v14.0 `AD4CC7DA...`, Zero-LLM `$0.0000`):** Spec-Contract `F1 = 1.0000` (`N=12`); Weak-Test Stress `F1 = 1.0000` (`N=12`); Martian-Py `1.0000`/`0.8000` vs. live `mutmut 3.10.0` (`1.96×` faster, Wilcoxon $p=0.0049$); Martian-TS `0.8889` (`0` FPs) vs. live `StrykerJS 10.1.1` (`0.5714`, `5` FPs); Multi-Service PG18+CDP `F1 = 1.0000` (`N=12`); 3-Lab `SWE-bench Verified` `F1 = 0.9091`/`0.9211` (`N=172`, Django `0.9313`, Unseen `0.8889`); Pooled H2H `N=50` exact McNemar $p=0.000977$; Wild 2026 Claude PRs `95.7%` baseline pass & `0/7` Hono FP (`v15.0`); Live A-to-Z SaaS `68.6–74.0 PRs/min`, `10ms` overhead, `24/24` Ed25519 attestations.

### Complete Reproducibility Commands
```bash
node scripts/run-all.mjs build && node scripts/bundle-standalone.mjs && node scripts/lint.mjs && npx vitest run
node bench/run-swebench-resolved-audit-and-heal.mjs
node bench/run-tier2-frontier-rescue.mjs
node bench/run-tier2-joint-frontier-rescue.mjs
CONCLAVE_EXPECTED_SHA256=AD4CC7DA37391FBA5AF680B9AE8994D1D268EAC4D87BD9C8C66AED4A49F34770 node --import tsx bench/run-spec-contract-bench.ts
CONCLAVE_EXPECTED_SHA256=AD4CC7DA37391FBA5AF680B9AE8994D1D268EAC4D87BD9C8C66AED4A49F34770 node --import tsx bench/run-weak-agent-test-stress.ts
CONCLAVE_EXPECTED_SHA256=AD4CC7DA37391FBA5AF680B9AE8994D1D268EAC4D87BD9C8C66AED4A49F34770 CONCLAVE_OUT_FILE=martian-ts-v14-results.json node --import tsx bench/run-martian-ts-bench.ts
CONCLAVE_EXPECTED_SHA256=AD4CC7DA37391FBA5AF680B9AE8994D1D268EAC4D87BD9C8C66AED4A49F34770 CONCLAVE_OUT_FILE=martian-py-v14-results.json node bench/run-martian-py-bench.mjs
CONCLAVE_EXPECTED_SHA256=AD4CC7DA37391FBA5AF680B9AE8994D1D268EAC4D87BD9C8C66AED4A49F34770 CONCLAVE_PG_URL=postgresql://conclave:conclave@127.0.0.1:5432/postgres node bench/run-multiservice-v14-bench.mjs --track=all
CONCLAVE_EXPECTED_SHA256=AD4CC7DA37391FBA5AF680B9AE8994D1D268EAC4D87BD9C8C66AED4A49F34770 CONCLAVE_OUT_FILE=swebench-v14-martian-results.json node bench/run-swebench-v12-martian-eval.mjs
CONCLAVE_EXPECTED_SHA256=AD4CC7DA37391FBA5AF680B9AE8994D1D268EAC4D87BD9C8C66AED4A49F34770 CONCLAVE_OUT_FILE=stryker-diff-scoped-h2h-v14-results.json node --import tsx bench/run-stryker-diff-scoped-v9-h2h.ts
CONCLAVE_EXPECTED_SHA256=AD4CC7DA37391FBA5AF680B9AE8994D1D268EAC4D87BD9C8C66AED4A49F34770 CONCLAVE_OUT_FILE=mutmut-diff-scoped-h2h-v14-results.json node bench/run-mutmut-diff-scoped-v9-h2h.mjs
CONCLAVE_EXPECTED_SHA256=AD4CC7DA37391FBA5AF680B9AE8994D1D268EAC4D87BD9C8C66AED4A49F34770 node --import tsx bench/run-red-team-pr-corpus.ts
```

### References
- Alshahwan, N., Chheda, J., Finogenova, A., Gokkaya, B., Harman, M., Harper, I., Marginean, A., Sengupta, S., & Wang, E. (2024). *Automated Unit Test Improvement using Large Language Models at Meta* (`TestGen-LLM`). FSE 2024.
- Foster, C., et al. (2025). *Mutation-Guided LLM-based Test Generation at Meta* (`ACH`). FSE 2025.
- Harman, M., et al. (2025). *Harden and Catch for Just-in-Time Assured LLM-Based Software Testing*. Meta Engineering / arXiv.
- Jimenez, C. E., Yang, J., Wettig, A., Yao, S., Pei, K., Press, O., & Narasimhan, K. (2024). *SWE-bench: Can Language Models Resolve Real-World GitHub Issues?* ICLR 2024.
- Martian (2025–2026). *Code Review Bench (`withmartian/code-review-benchmark`)*. Open-source evaluation framework.
- Mutahunter (2024). *Mutahunter: LLM-Powered Mutation Testing*. Open-source framework.
- Offutt, A. J., Lee, A., Rothermel, G., Untch, R. H., & Zapf, C. (1996). *An Experimental Determination of Sufficient Mutant Operators*. ACM TOSEM.
- Qi, Z., Long, F., Achour, S., & Rinard, M. (2015). *An Analysis of Patch Plausibility and Correctness for Generate-and-Validate Patch Generation Systems*. ISSTA 2015.
- Smith, E. K., Barr, E. T., Le Goues, C., & Brun, Y. (2015). *Is the Cure Worse than the Disease? Overfitting in Automated Program Repair*. ESEC/FSE 2015.
- Torres-Arias, S., Afzali, H., Kuppusamy, T. K., Curtmola, R., & Cappos, J. (2019). *in-toto: Providing Farm-to-Table Guarantees for Bits and Bytes*. USENIX Security 2019.
- Widyasari, R., et al. (2020). *BugsInPy: A Database of Existing Bugs in Python Programs to Enable Controlled Testing and Debugging Studies*. FSE 2020.
