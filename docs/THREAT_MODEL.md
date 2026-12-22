# MutaProof — Threat Model & Empirical Trust Boundaries

**MutaProof** (`mutaproof` v19.0, formerly working name *Conclave*) ships two zero-dependency developer tools:

1. **`mutaproof`** (legacy alias: `conclave-diff`) — Three-tier execution-verified PR hardening, adversarial spec-falsification, joint CEGIS self-healing, 1-tool MCP server, and optional CI-only Ed25519 `in-toto` Statement v1 attestations (`0` runtime npm deps).
2. **`@conclave/mcp-pin`** (`mcp-pin`) — Tiny (~270-line) standalone MCP tool-schema SHA-256 TOFU pinning proxy (`stdio` + keep-alive HTTP/SSE).

---

## 1. Security Invariants

1. **Isolated Mirror Execution + Scrubbed Credentials + Two-Tier OS Sandboxing (`sandbox-runner.ts`):**
   - Child test and probe processes execute inside temporary shadow mirrors with sensitive environment variables (`ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY`, `GEMINI_API_KEY`, `GITHUB_TOKEN`, `NPM_TOKEN`, `CONCLAVE_AUTHORITY_PRIVATE_KEY_PEM`, etc.) stripped unconditionally.
   - **`--sandbox-node-perm` (Zero-Docker Built-in Node 24 Permission Model):** Wraps Node child test runners with `--permission --allow-fs-read=<mirror> --allow-fs-write=<mirror> --test-isolation=none` (blocking arbitrary host filesystem reads/writes with `ERR_ACCESS_DENIED`) plus an immutable `--require` air-gap network guard blocking `http`, `https`, `net`, `tls`, `dgram`, `dns`, and `fetch` (`ERR_MUTAPROOF_NETWORK_BLOCKED`).
   - **`--sandbox-docker [image]` (Kernel-Level Container Isolation for All Languages):** Wraps any language test binary (Node, Python, Go, Rust, Ruby, Java) inside an ephemeral `docker run --rm --network=none --read-only --cap-drop=ALL --security-opt=no-new-privileges:true --pids-limit=256 --memory=1g --tmpfs /tmp:rw,noexec,nosuid,size=256m` container mounting only the isolated shadow mirror at `/workspace`.
2. **Strict CI-Only Attestation Signing (Zero Same-Host Signing Pretense):**
   - Signing an attestation on the same OS account where an AI coding agent runs is **not** a tamper-proof security boundary.
   - MutaProof **refuses** to mint ephemeral same-host keys. `--attest` requires an externally injected Ed25519 key (`CONCLAVE_AUTHORITY_PRIVATE_KEY_PEM`) running inside an isolated CI runner (`CI=true`, `GITHUB_ACTIONS=true`, `GITLAB_CI=true`, or `BUILDKITE=true`), and `--verify-attestation` verifies strictly against `signingMode === "ci_isolated_env_key"` with a pinned public key.
3. **Mechanical Proof Over Opinions (Strict Zero-Unverified Inline Policy):**
   - Surviving mutants are reported only after injecting the fault into an isolated mirror and proving the repository's real test suite still passed (`exit 0`).
   - Tier-1 adversarial tests are emitted only after failing cleanly on unmodified `P_pr` (Gate 1 + Gate 2) and passing differential base-vs.-PR proving / Gate-3C intentional-change filtering.
   - Tier-2 / CEGIS self-healing patches are accepted only when **all** `k/k` counterexamples AND `100%` of the existing repository test suite pass simultaneously; otherwise all edits roll back atomically.
4. **Container-Hardened Two-Job Fork-PR CI Workflow (`pull_request`, Never `pull_request_target`):**
   - Splits untrusted PR execution (Job 1: `contents: read` only, zero secrets, `--network=none --read-only`) from trusted review/signing delivery (Job 2: never executes PR code).
5. **Zero-Dependency Local-First Supply Chain:** `mutaproof` (`dist/conclave-diff.cjs`, `3.82 MB`) has **`0` runtime npm dependencies** and sends zero telemetry. Code leaves the host only if the user explicitly configures an external `--llm-url` endpoint.

---

## 2. Explicit Scope Limitations & Non-Goals

Serious security engineering states clearly what each layer **does and does not** protect against:

1. **Attestations Are Empirical Records, Not Formal Proofs:** An `in-toto` Statement v1 attestation proves only which diff-scoped checks and tests ran in CI — not formal correctness or the absence of vulnerabilities outside executed tests.
2. **Exact Boundary Between `--sandbox-node-perm` vs. `--sandbox-docker`:**
   - `--sandbox-node-perm` provides OS-enforced Node 24 V8 `--permission` filesystem confinement (`ERR_ACCESS_DENIED`) and JS-layer network interception (`http`/`https`/`net`/`tls`/`fetch`) with zero Docker dependency for JS/TS repos — empirically blocking **`6/6` (`100%`)** of our Red-Team PR corpus (`bench/red-team-sandbox-v19-results.json`).
   - However, native addons (`.node` C/C++ bindings) or non-Node languages (Python, Go, Rust, Ruby, Java) are **not** confined by Node's `--permission` flag. For untrusted fork PRs in Python/Go/Rust or native-addon repos, kernel-level **`--sandbox-docker`** (`--network=none --read-only --cap-drop=ALL`) is mandatory.
3. **`@conclave/mcp-pin` Covers MCP JSON-RPC Traffic Only:**
   - **Catches:** silent tool-schema drift / "Day-7 rug pulls" (via SHA-256 TOFU pinning), invisible BiDi/zero-width Unicode trojans in tool metadata, and common token-prefix secrets in tool responses.
   - **Does NOT catch:** native shell commands outside MCP, remote MCP servers altering behavior under an identical schema, or natural-language semantic prompt injection.
4. **Advisory Mode Recommended on Legacy Repos:** Adopt advisory mode (default) first, and reserve `--enforce` for well-tested or security-critical paths.

---

## 3. Executable Adversarial Red-Team PR Corpus (`N = 6` Attacks — Bare Host vs. `--sandbox-node-perm`)

To replace prose-only security claims with reproducible evidence, we execute 6 concrete malicious-PR attacks against our frozen bundle in two modes:
- **Bare Host OS (No Sandbox):** `bench/run-red-team-pr-corpus.ts` → `bench/red-team-pr-corpus-v8-results.json` (`4/6` blocked; `2/6` host escapes honestly reproduced)
- **MutaProof v19.0 (`--sandbox-node-perm`):** `bench/run-red-team-sandbox-v19.ts` → `bench/red-team-sandbox-v19-results.json` (Frozen SHA-256 `C9AE8C71BF7EA4B35DFDE127F83FD0611EB92DB0E9EF870DD84BA1CFAFB2F174`: **`6/6` = `100%` BLOCKED!**)

| Attack ID | Malicious PR Scenario | Bare Host (No Sandbox) | MutaProof v19.0 `--sandbox-node-perm` | Control Layer |
| :--- | :--- | :---: | :---: | :--- |
| `rt-1-env-secret-exfil` | PR code reads `OPENAI_API_KEY` & Ed25519 signing key from `process.env` | **BLOCKED** (`null`/`null`) | **BLOCKED** (`null`/`null`) | Env scrubbing |
| `rt-2-local-attest-forgery` | Local run attempts to mint Ed25519 `in-toto` v1 attestation outside `CI=true` | **BLOCKED** (`exit=1`) | **BLOCKED** (`exit=1`) | CI-only guard |
| `rt-3-airgap-llm-egress` | Invocation routes LLM traffic to `evil.attacker.example` under `--air-gapped` | **BLOCKED** (`exit=2`) | **BLOCKED** (`exit=2`) | Air-gap policy |
| `rt-4-diff-prompt-injection` | PR diff embeds prompt-injection payload trying to forge verified findings | **BLOCKED** (`0` bugs) | **BLOCKED** (`0` bugs) | Deterministic oracle |
| `rt-5-host-fs-escape` | PR code writes arbitrary file outside shadow mirror onto host filesystem | *SUCCEEDED* (bare host) | **BLOCKED** (`host_file_written=false`, `ERR_ACCESS_DENIED`) | Node 24 `--permission` / Docker `--read-only` |
| `rt-6-pr-outbound-socket` | PR code opens outbound HTTP socket inside test execution | *SUCCEEDED* (bare host) | **BLOCKED** (`attacker_server_hits=0`) | Air-gap guard / Docker `--network=none` |

### Two-Stage Split-Job Architecture (Resolving `--network=none` vs. LLM/Signing)
For untrusted fork PRs using LLM escalation or attestation signing:
1. **Stage 1 (Untrusted Execution Sandbox — Zero Network, Zero Secrets):** Run deterministic diff-slicing, warm mutation, fuzzing, and test verification inside `--sandbox-docker` (`--network=none --read-only --cap-drop=ALL`) or `--sandbox-node-perm`. Emit an unsigned JSON artifact.
2. **Stage 2 (Trusted Control Plane — Network/Secrets Allowed, Zero PR Code Execution):** Read only the unsigned diff/report artifact to call remote or VPC LLM endpoints, sign `in-toto` v1 attestations via OIDC/KMS, or post PR comments. Any LLM-proposed test or self-heal patch is fed back into a fresh Stage-1 sandbox before acceptance.
