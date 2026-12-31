# MutaProof

<a href="https://github.com/planksconstant-arch/mutaproof/actions/workflows/ci.yml"><img src="https://github.com/planksconstant-arch/mutaproof/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
<a href="https://github.com/planksconstant-arch/mutaproof/releases"><img src="https://img.shields.io/badge/release-v1.0.0-blue.svg" alt="Release v1.0.0" /></a>
<a href="./LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-green.svg" alt="License: Apache-2.0" /></a>
<img src="https://img.shields.io/badge/node-%3E%3D22.14-informational.svg" alt="Node >= 22.14" />

Execution-backed pull request verification for AI and human diffs, with zero runtime dependencies and zero LLM cost by default.

MutaProof runs your existing test suite against diff-scoped structural hunk reverts, targeted AST mutations, differential crash fuzzing, and literal specification checks. Every reported finding is mechanically reproduced by code execution — a surviving mutant on an uncovered diff path, a reproduced runtime crash, or a failing counterexample test.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/benchmark-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/assets/benchmark-light.svg" />
    <img alt="MutaProof vs diff-scoped StrykerJS and mutmut PR verification accuracy across 50 paired PRs." src="./docs/assets/benchmark-light.svg" />
  </picture>
</p>

<p align="center">
  <i>Paired diff-scoped PR verification accuracy against StrykerJS 10.1.1 and mutmut 3.10.0 (<a href="./bench/academic-stats-v14-summary.json">raw benchmark data</a>).</i>
</p>

## Highlights

- **Zero LLM cost by default (`$0.0000`):** Tier-0 runs purely deterministically using your repository's existing test runner, with no API keys and no external network calls.
- **Zero runtime dependencies:** Ships as a single self-contained bundle requiring only Node.js `>= 22.14` and `git`.
- **Differential false-positive suppression:** AST-modulo-refactoring and base-vs-PR mutant filtering skip behavior-preserving refactors that cause noisy alerts in `StrykerJS` and `mutmut`.
- **Multi-language diff verification:** Supports Python, TypeScript, JavaScript, Go, Rust, Ruby, and Java out of the box.
- **Opt-in adversarial falsification & self-healing:** Optionally escalate silent diffs to an OpenAI-compatible local or cloud model (`--adversarial-falsify`, `--self-heal`) to synthesize and verify executable counterexample tests and surgical fixes.
- **Sandboxed execution:** Supports Node.js `--permission` filesystem/network confinement (`--sandbox-node-perm`) and Docker container isolation (`--sandbox-docker`).
- **Native CI & coding-agent integrations:** Includes a standalone GitHub Action (`action.yml`), SARIF 2.1.0 output, Ed25519 `in-toto` attestations, and an MCP server for Claude Code, Cursor, and Antigravity.

## Example

Consider a one-line TypeScript change in `vercel/ms` that replaces optional chaining with an unguarded `.valueOf()` call:

```diff
- return options?.long ? fmtLong(ms) : fmtShort(ms);
+ return options && (options.long as boolean).valueOf() ? fmtLong(ms) : fmtShort(ms);
```

The repository's Jest suite passes (`167/167` tests green). Running MutaProof on the same diff reproduces the unhandled crash deterministically in ~4 seconds with zero LLM calls:

```text
$ node bin/mutaproof.mjs --diff HEAD --test "npx jest" --markdown

Input `(0, {})` executed cleanly on base `HEAD` without error,
but now throws unhandled `TypeError: Cannot read properties of undefined (reading 'valueOf')`.

Minimal Reproduction:
  import { format } from "./src/index.ts";
  format(0, {});

Verdict: BLOCKED | Proven Bugs: 1 | Cost: $0.0000 | Elapsed: 4.1s
```

On clean refactors (such as extracting `const threshold = n * 1.5;`), diff-scoped `StrykerJS 10.1.1` flags an inherited surviving `EqualityOperator` mutant while MutaProof verifies `0` false positives in `4.1s`.

## Quick Start

### Prerequisites

- **Node.js `>= 22.14`** and **`git`**
- Your project's existing test runner (`pytest`, `vitest`, `jest`, `node --test`, `go test`, or `cargo test`)

### Local CLI

```bash
git clone https://github.com/planksconstant-arch/mutaproof.git
cd mutaproof

# Run zero-LLM ($0) verification against origin/main in any git repository
cd /path/to/your-repo
node /path/to/mutaproof/bin/mutaproof.mjs --diff origin/main --markdown

# Interactive setup wizard (.mutaproof.json, GitHub Actions workflow, .mcp.json)
node /path/to/mutaproof/bin/mutaproof.mjs init
```

### GitHub Action

Use the composite action defined in [`action.yml`](./action.yml):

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

### Common CLI Flags

| Flag | Default | Description |
| :--- | :--- | :--- |
| `--diff <ref>` | `HEAD~1` | Git base ref to compare against (e.g. `origin/main`). |
| `--test <cmd>` | auto-detect | Explicit test command overriding runner auto-detection. |
| `--coverage-mode <mode>` | `auto` | Coverage gating mode: `auto`, `coverage`, or `strict`. |
| `--min-kill <ratio>` | `0.75` | Minimum non-equivalent mutant kill threshold (`0` to `1`). |
| `--enforce` | `false` | Exit non-zero (`2`) if a proven bug is found or kill score is below `--min-kill`. |
| `--intent <text>` | none | Issue/PR specification for literal spec checks and opt-in Tier-1 falsification. |
| `--sarif <path>` | none | Write an OASIS SARIF 2.1.0 report for GitHub Code Scanning. |
| `--sandbox-node-perm` | `false` | Enforce Node.js `--permission` filesystem and network confinement. |
| `--sandbox-docker <img>` | none | Execute untrusted PR code inside an isolated container (`--network=none --read-only --cap-drop=ALL`). |
| `--air-gapped` | `false` | Block non-localhost `--llm-url` endpoints. |
| `--adversarial-falsify` | `false` | Opt-in Tier-1 LLM synthesis of executable counterexample tests (requires `--llm-url`). |
| `--self-heal` | `false` | Opt-in Tier-2 verified patch synthesis against proven Tier-1 counterexamples. |

## Supported Languages & Runners

| Language | Auto-Detected Runners | Tier-0 Techniques |
| :--- | :--- | :--- |
| **Python** | `pytest`, `unittest` | Structural hunk revert, AST diff mutation, warm `os.fork()` runner, crash fuzzing, doctest/spec checks |
| **TypeScript / JS** | `vitest`, `jest`, `node --test` | Structural hunk revert, source-mapped V8/Jest coverage, AST diff mutation, crash fuzzing, JSDoc `@example` checks |
| **Go** | `go test` | Diff-scoped AST mutation, structural hunk revert, execution verification |
| **Rust** | `cargo test` | Diff-scoped AST mutation, structural hunk revert, execution verification |
| **Ruby** | `rspec`, `minitest` | Diff-scoped AST mutation, structural hunk revert |
| **Java** | `mvn test`, `gradle test` | Diff-scoped AST mutation, structural hunk revert |

## Architecture

MutaProof separates deterministic execution verification from opt-in LLM escalation:

1. **Tier-0 — Deterministic Verification (`$0`, default):**
   - **AST-Modulo-Refactoring Hunk Revert:** Computes structural diff equivalence to skip pure refactors, then reverts modified behavioral hunks to check whether existing tests actually exercise the change.
   - **Diff-Scoped Mutation & Coverage:** Mutates only changed lines and filters inherited base survivors using source-mapped JS/TS and syscall-free Python coverage hooks.
   - **Differential Crash Fuzzer & Spec Oracle:** Fuzzes changed entrypoints for base-PASS / PR-CRASH regressions and evaluates literal examples from `--intent`, Python doctests, and JSDoc `@example`.
2. **Tier-1 — Adversarial Falsification (opt-in `--adversarial-falsify`):**
   - Prompts a local (`Ollama` / `vLLM`) or remote OpenAI-compatible model to write executable counterexample tests grounded in the issue statement and sibling tests. Candidates are discarded unless they fail cleanly on the PR and pass validation gates.
3. **Tier-2 — Verified Self-Healing (opt-in `--self-heal` / `--cegis-rounds 2`):**
   - Synthesizes a minimal fix that satisfies all proven counterexamples and 100% of the repository's existing test suite simultaneously, rolling back atomically if any check fails.

## Benchmarks

All raw evaluation outputs are committed under [`bench/`](./bench/). Full methodology, confidence intervals, and failure taxonomy are documented in [`docs/RESEARCH_PAPER.md`](./docs/RESEARCH_PAPER.md) and [`docs/paper/fse2027_tool_demo.tex`](./docs/paper/fse2027_tool_demo.tex).

| Benchmark | Dataset | MutaProof Result | Baseline / Reference | Artifact |
| :--- | :--- | :--- | :--- | :--- |
| **Diff-scoped Mutation H2H** | 50 paired PRs (`itsdangerous`, `semver`, `vercel/ms`) | **90.0%** accuracy (`0` comment FPs; `1.64×` faster median than `mutmut`) | `StrykerJS 10.1.1` & `mutmut 3.10.0`: **64.0%** accuracy (`5` & `11` FPs; McNemar `p = 0.00098`) | [JSON](./bench/academic-stats-v14-summary.json) |
| **SWE-bench Verified (3 Labs, `$0`)** | 172 real Claude / Codex / Gemini PRs | **0.909** PR F1 (`0.921` completed; `0/100` crash FPs; `5.47s` median) | Unseen split `0.889` (`4.5%` FP); `--coverage-mode strict` `0.940` | [JSON](./bench/swebench-v14-martian-results.json) |
| **Real Merged OSS PRs (`$0`)** | 23 merged Claude PRs (`honojs/hono`, `mcp-python-sdk`) | **95.7%** (`22/23`) baseline pass; `0/7` Hono FP; `0/22` crash FP | Zero-LLM cost across real TypeScript and Python PRs | [JSON](./bench/wild-2026-claude-prs-v15-results.json) |
| **External R2-Omission (Tier-1)** | 22 SWE-bench PRs with agent-written tests | **0.727** F1 (`28` executable counterexample tests); `0/8` FP on live open PRs | Same-model static LLM review: **0.600** pooled F1 (`0` executable tests) | [JSON](./bench/tier1-unseen-r2-v16-results.json) |
| **SWE-bench `"RESOLVED"` Audit** | 30 official `"RESOLVED"` patches | Flagged real Django `#31124` regression (`django-11999`) & Opus `sympy-15017` edge-case regression (`24/30` silent) | `4/6` flagged patches healed in 1 attempt while passing 100% official tests | [JSON](./bench/swebench-resolved-triple-oracle-audit-v17-results.json) |
| **Red-Team PR Sandbox** | 6 adversarial PR payloads | **6/6** blocked under `--sandbox-node-perm` | Blocks env exfiltration, key reads, sockets, shell spawns, and symlink escapes | [JSON](./bench/red-team-sandbox-v19-results.json) |

## Upstream Bug Reports & Pull Requests

MutaProof has been used to verify diffs and surface edge-case regressions on public open-source repositories:

- [`psf/requests#7662`](https://github.com/psf/requests/issues/7662) — Reported `guess_filename()` failing to filter `<...>` pseudo-filenames on `bytes` inputs (confirmed and fixed upstream in `#7671`).
- [`apache/casbin-rs#439`](https://github.com/apache/casbin-rs/pull/439) — Reported and verified IPv4-mapped IPv6 matching bugs in `try_ip_match` (confirmed by maintainer and fixed on `master` in [`92de34bf`](https://github.com/apache/casbin-rs/commit/92de34bf)).
- [`secure-systems-lab/securesystemslib#1265`](https://github.com/secure-systems-lab/securesystemslib/pull/1265) *(merged)* & [`#1266`](https://github.com/secure-systems-lab/securesystemslib/pull/1266) *(maintainer LGTM, CI passing)* — Caught a missing `get_hash_algorithm("sha224")` test prior to PR submission.
- [`in-toto/in-toto-rs#127`](https://github.com/in-toto/in-toto-rs/pull/127) *(merged)* & [`#128`](https://github.com/in-toto/in-toto-rs/pull/128) *(merged)* — Verified Rust API and Clippy fixes.
- [`authlib/authlib#1118`](https://github.com/authlib/authlib/pull/1118) *(reviewed LGTM, 14/14 CI checks passing)* — OIDC falsy claim validation fixes verified at `100%` (`16/16`) mutant kill.

## Security & Limitations

- **Local-first, zero telemetry:** MutaProof sends no analytics or code off your machine. Network calls occur only when `--llm-url` is explicitly configured.
- **Untrusted PR isolation:** Use `--sandbox-node-perm` for JS/TS confinement or `--sandbox-docker` (`--network=none --read-only --cap-drop=ALL`) for untrusted fork PRs in any language. See [`docs/THREAT_MODEL.md`](./docs/THREAT_MODEL.md).
- **Known scope boundaries:**
  - **Unwritten intent:** Deterministic execution cannot infer unstated product rules when a diff has 100% test coverage and no written spec, doctest, or `--intent`.
  - **Environment parity:** MutaProof relies on the target repository's own test runner/CI environment rather than provisioning vendor-hosted multi-container stacks.
  - **Blind self-healing ceiling:** In blind `UNRESOLVED` SWE-bench rescue ablations (`N = 8`), automatic repair rescued `1/8` patches (`django-15127`, 4/4 independent runs); complex multi-file bugs still require human review.

## Documentation

- [Threat Model & Sandbox Architecture](./docs/THREAT_MODEL.md)
- [Optional Extensions (PostgreSQL DDL, Chrome CDP, Attestations)](./docs/EXTENSIONS.md)
- [Full Research Report & Ablations](./docs/RESEARCH_PAPER.md)
- [FSE 2027 Tool Demo Paper (LaTeX)](./docs/paper/fse2027_tool_demo.tex)
- [Project Status](./STATUS.md) · [Changelog](./CHANGELOG.md) · [Contributing](./CONTRIBUTING.md) · [Security Policy](./SECURITY.md)

## Development

```bash
pnpm install
pnpm run build
pnpm run bundle:standalone
pnpm run lint
pnpm test
```

> **Compatibility note:** The legacy `conclave-diff` binary alias and `.conclave.json` config filename remain supported for backward compatibility.

## License

Licensed under the [Apache License 2.0](./LICENSE).
