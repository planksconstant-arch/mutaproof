# `@conclave/check-diff` (`conclave-diff`)

**Self-Contained, Zero-Dependency Open-Source ACH ("Verify, Don't Opine") — Hybrid Semantic + AST Diff Check, Warm Python & Vitest Runners, Mechanically Verified Latent-Bug Detection, Auto-Verified 1-Click Regression Tests, Focused 1-Tool MCP Server, and CI-Only Ed25519 `in-toto` v1 Attestations.**

- **Zero runtime dependencies:** single bundled executable (`dist/conclave-diff.cjs`, Node.js `>= 22.14.0`).
- **Verify, Don't Opine:** never posts an unverified LLM opinion:
  - **Proven Test Gaps:** injects each fault into an isolated reusable worker mirror and proves your real test suite stayed green (`exit 0`).
  - **Proven Production Bugs (`PROVEN_PRODUCTION_BUG`):** probes surviving under-tested branches and mechanically runs repro scripts against **unmodified** code — reporting a bug ONLY when it triggers a real runtime crash or assertion failure.
  - **Auto-Verified Regression Tests (`--apply-tests`):** executes every proposed test on your PR (`PASS`) and on the injected bug (`FAIL`) before showing or applying it (with automatic regression rollback).
- **Warm Single-Process In-Memory Runners:** boots `pytest` (Python) or `Vitest` `vmThreads` (TypeScript) once per worker instead of cold-spawning processes per mutant.

## 10-Second Usage

```bash
# Zero-config advisory PR check (auto-detects pytest / vitest / node --test / go test / cargo test)
npx @conclave/check-diff --diff HEAD --markdown

# Live LLM ACH domain faults + auto-verified regression tests + safe --apply-tests
CONCLAVE_ACH_LLM_URL=http://127.0.0.1:11434/v1 CONCLAVE_ACH_LLM_MODEL=qwen2.5-coder:7b \
  npx @conclave/check-diff --diff origin/main --intent "Preserve Sentinel identity on copy/pickle" --markdown --apply-tests

# CI-only Ed25519 in-toto Statement v1 attestation (refuses local same-host signing!)
CI=true CONCLAVE_AUTHORITY_PRIVATE_KEY_PEM="$CI_ED25519_KEY" \
  npx @conclave/check-diff --diff origin/main --attest .conclave/pr.intoto.json
npx @conclave/check-diff --verify-attestation .conclave/pr.intoto.json --trusted-key ci-authority.pub.pem
```

## Mount as a Focused 1-Tool MCP Server in Claude Code / Cursor / Antigravity

Add to `.mcp.json` or `.cursor/mcp.json` (exposes **strictly 1 tool**: `conclave_check_diff`):

```json
{
  "mcpServers": {
    "conclave-diff": {
      "command": "npx",
      "args": ["@conclave/check-diff", "--mcp"]
    }
  }
}
```
