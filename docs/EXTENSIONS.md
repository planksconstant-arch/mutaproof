# MutaProof Optional Extensions

The core MutaProof CLI focuses on diff-scoped PR verification (Tier-0 deterministic checks + optional Tier-1 falsification / Tier-2 self-healing). The repository also includes four self-hosted extensions built with zero runtime npm dependencies:

---

## 1. Live PostgreSQL DDL Migration Verification (`--pg-url` / `--pg-container`)
Executes raw PostgreSQL DDL migrations (`CREATE EXTENSION`, `ENUM`, `JSONB`, `jsonb_set()`, `CREATE INDEX CONCURRENTLY`, populated-table `NOT NULL`) against an ephemeral per-PR database rather than SQLite regex emulation:

```bash
node bin/mutaproof.mjs --diff origin/main --pg-url postgresql://user:pass@127.0.0.1:5432/postgres
```

- Verified on live PostgreSQL 18.6 (`N = 6`: `3/3` TP, `0/3` FP, `0.9–1.1s/PR`; see [`bench/multiservice-v14-results.json`](../bench/multiservice-v14-results.json)).

---

## 2. Multi-Service Chrome CDP Differential E2E (`--service-cmd` / `--app-cmd`)
Boots auxiliary microservices (`;;`-delimited on ephemeral `$SERVICE_PORT`) alongside your main web app (`$PORT`) on `base` vs. `PR`, then probes routes via Node's built-in `WebSocket` Chrome DevTools Protocol client to catch cross-service RBAC auth bypasses (`401 -> 200`), HTTP `5xx` click regressions, and uncaught SPA errors:

```bash
node bin/mutaproof.mjs --diff origin/main \
  --service-cmd "node services/auth.mjs" \
  --app-cmd "node services/gateway.mjs" \
  --app-routes "/,/admin" \
  --app-auth-header "Authorization: Bearer test-token"
```

- Verified on 2-process Auth + Gateway SPA stack (`N = 6`: `3/3` TP, `0/3` FP; [`bench/multiservice-v14-results.json`](../bench/multiservice-v14-results.json)).

---

## 3. Supply-Chain Provenance & Enterprise Policy (`--attest`, `--sarif`, `--policy`)
- **CI-Only Ed25519 `in-toto` Statement v1 (`--attest`):** Refuses local same-host signing; requires `CI=true` + externally injected `CONCLAVE_AUTHORITY_PRIVATE_KEY_PEM`. Verify offline with `--verify-attestation <file.intoto.json> --trusted-key <pub.pem>`.
- **OASIS SARIF 2.1.0 (`--sarif mutaproof.sarif`):** Exports mechanically proven findings for GitHub Code Scanning.
- **Enterprise Policy Gate (`--policy policy.json` / `--air-gapped`):** Enforces minimum kill rate, blocks external LLM egress, and fails on proven bugs.

---

## 4. Reference Multi-Tenant Two-Stage Server Prototype (`packages/saas-server`)
A zero-dependency Node.js + SQLite WAL reference control plane separating untrusted Stage-1 PR execution (scrubbed env, bounded concurrency) from Stage-2 Ed25519 signing, GitHub Check Runs/Reviews, Prometheus `/metrics`, and an HTML ROI dashboard:
- Unit & HTTP integration tests: [`packages/saas-server/test/saas-server.test.ts`](../packages/saas-server/test/saas-server.test.ts) (`3/3` passing)
- Load & security benchmark (`N = 24` concurrent signed webhooks + `8/8` HTTP security probes, `68.6–74.0 PRs/min`, `10ms` overhead): [`bench/saas-a2z-v15-results.json`](../bench/saas-a2z-v15-results.json)
