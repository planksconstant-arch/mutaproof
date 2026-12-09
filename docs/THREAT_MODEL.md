# Conclave — Threat Model & Honest Trust Boundaries

Conclave ships two zero-dependency developer tools:

1. **`@conclave/check-diff`** (`conclave-diff`) — Open-Source ACH ("Verify, Don't Opine") hybrid semantic + AST diff-scoped fault injection, auto-verified regression tests, mechanically verified latent-bug probing, 1-tool MCP server, and optional CI-only `in-toto` v1 attestations.
2. **`@conclave/mcp-pin`** (`mcp-pin`) — Tiny (~270-line) standalone MCP tool-schema SHA-256 TOFU pinning proxy (`stdio` + keep-alive HTTP/SSE).

---

## 1. Security Invariants

1. **Isolated Mirror Execution with Scrubbed Credentials:** `@conclave/check-diff` executes tests and candidate repro scripts inside temporary shadow mirrors with sensitive environment variables (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, `GITHUB_TOKEN`, `NPM_TOKEN`, `CONCLAVE_AUTHORITY_PRIVATE_KEY_PEM`, etc.) stripped from every child test process.
2. **Strict CI-Only Attestation Signing (Zero Same-Host Signing Pretense):**
   - Signing an attestation on the same OS account where an AI coding agent runs is **not** a tamper-proof security boundary.
   - Conclave **refuses** to mint ephemeral same-host keys. `--attest` requires an externally injected Ed25519 key (`CONCLAVE_AUTHORITY_PRIVATE_KEY_PEM`) running inside an isolated CI runner (`CI=true`, `GITHUB_ACTIONS=true`, `GITLAB_CI=true`, or `BUILDKITE=true`), and `--verify-attestation` verifies strictly against `signingMode === "ci_isolated_env_key"` with a pinned public key.
3. **Mechanical Proof Over Opinions (Strict Zero-Unverified Inline Policy):**
   - Surviving mutants are reported only after injecting the fault into an isolated mirror and proving the repository's real test suite still passed (`exit 0`).
   - Regression tests are marked verified (`VERIFIED_KILLS_MUTANT`) only after passing on unmodified code and failing on the mutated code. If a generated test still fails verification (`DID_NOT_KILL_MUTANT` or `FAILED_ON_ORIGINAL`) after the bounded 1-turn self-repair retry, it is **strictly suppressed** from inline GitHub PR review comments (`suppressedUnverifiedCount`).
   - Latent production bugs (`PROVEN_PRODUCTION_BUG`) are reported only after a repro script triggers a genuine runtime crash or assertion failure on unmodified code (broken imports and syntax errors are silently discarded).
4. **Container-Hardened Two-Job Fork-PR CI Workflow (`pull_request`, Never `pull_request_target`):**
   - `.github/workflows/conclave-diff.yml` splits execution into two isolated jobs:
     * **Job 1 (`conclave-verify`):** runs untrusted PR code inside an ephemeral `node:22-bookworm-slim` container (`--pids-limit=256 --memory=2g`) with `contents: read` ONLY, zero write tokens, and zero repository secrets — emitting the always-on ROI & COGS summary to `$GITHUB_STEP_SUMMARY` and uploading only the JSON payload artifact.
     * **Job 2 (`publish-inline-review`):** runs ONLY on same-repo non-fork PRs (`github.event.pull_request.head.repo.full_name == github.repository`), never checks out untrusted PR code, and posts strictly verified inline comments (`pull-requests: write`).
5. **Zero-Dependency Local-First Supply Chain:** Both `@conclave/check-diff` (`dist/conclave-diff.cjs`) and `@conclave/mcp-pin` (`bin/mcp-pin.mjs`) have **`0` runtime npm dependencies** and send zero telemetry. Code leaves the host only if the user explicitly configures an external `--llm-url` endpoint.

---

## 2. Explicit Scope Limitations & Non-Goals

Serious security engineering states clearly what a tool **does not** protect against:

1. **Attestations Are Empirical Records, Not Formal Proofs:** An `in-toto` Statement v1 attestation proves only which diff-scoped checks and tests ran in CI — not formal correctness or the absence of vulnerabilities outside the executed tests.
2. **Test Execution Inherits Host OS User Permissions:** Mirror workers isolate files and strip API keys from the child environment, but running repository tests on a host OS without a container still executes arbitrary repository test code under the current OS user. Use container-isolated CI runners for untrusted pull requests.
3. **`@conclave/mcp-pin` Covers MCP JSON-RPC Traffic Only:**
   - **Catches:** silent tool-schema drift / "Day-7 rug pulls" (via SHA-256 TOFU pinning), invisible BiDi/zero-width Unicode trojans in tool metadata, and common token-prefix secrets in tool responses.
   - **Does NOT catch:** native shell commands or direct file writes outside MCP, a remote MCP server that keeps its schema identical while changing server-side behavior, natural-language semantic prompt injection, or custom/obfuscated secret formats.
4. **Advisory Mode Recommended on Legacy Repos:** Diff-scoped fault injection surfaces under-tested code effectively (`66.7%` catch rate on silent AI-patch regressions), but hard-blocking on legacy repos with partial test coverage introduces false-block friction (`66.7%` at `0.75`). Adopt `--advisory` (default) first, and reserve `--enforce` for well-tested or security-critical paths.
