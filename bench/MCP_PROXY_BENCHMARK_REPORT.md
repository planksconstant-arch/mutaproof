# Conclave MCP Inline Proxy — Empirical Latency & Mechanism Report (Optional Companion Tool)

> **Scope & Provenance Note:** This is an internal engineering benchmark report for Conclave's optional MCP inline proxy (not a published conference paper). Per [`docs/THREAT_MODEL.md`](../docs/THREAT_MODEL.md), this proxy covers **MCP JSON-RPC traffic only** (it does not intercept native shell, file, or network calls outside MCP), and the `T1–T6` checks below are internal synthetic regression checks rather than an independent external attack corpus with measured benign false-positive rates.

- **Source Data:** [`bench/usenix-mcp-security-results.json`](./usenix-mcp-security-results.json)
- **Runtime:** Node `v24.19.0` on `win32 x64`
- **Executed:** `2026-11-30` (with persistent HTTP/1.1 keep-alive + `TCP_NODELAY` pooling enabled in `HttpStreamableMcpSecurityProxy`)

---

## Experiment 1: Public MCP Registry Snapshot (`N = 500` Unique Servers)

We paginated **23 live pages** (`2,300` raw server release entries) from the official public MCP Registry (`https://registry.modelcontextprotocol.io/v0/servers`) and deduplicated by canonical server name to inspect **`N = 500` distinct public MCP servers**:

| Metric | Measured Count | Share of `N = 500` | Observation |
| :--- | :---: | :---: | :--- |
| Unique public MCP servers inspected | **500** (`2,300` raw releases) | `100.0%` | First 23 pages of public registry pagination |
| Remote Streamable HTTP / SSE servers | **455** | **`91.0%`** | Remote endpoints can change tool schemas post-install without a local client update |
| Package-based `stdio` servers | **54** *(9 offer both)* | `10.8%` | Local subprocesses run with host privileges unless explicitly sandboxed |
| Unpinned schema / missing SHA-256 digest | **498 / 500** | `99.6%` | Expected baseline since the MCP protocol itself currently has no built-in schema pinning mechanism |
| Requests secret credentials / API tokens | **81 / 500** | `16.2%` | Servers configured with secrets have higher blast radius if compromised |

---

## Experiment 2: 1,000-Call Live Inline Proxy Throughput & Overhead

Measured across `1,000` live JSON-RPC `tools/call` round-trips per transport path (with persistent HTTP/1.1 keep-alive + `TCP_NODELAY` pooling) + `1,000`-entry SQLite SHA-256 audit-chain verification:

| Transport / Operation | Direct `p50` | Direct `p95` | Direct `p99` | Proxied `p50` | Proxied `p95` | Proxied `p99` | Added Overhead (`p50` / `p95`) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **Stdio JSON-RPC (`1,000` calls)** | `0.352 ms` | `0.860 ms` | `2.133 ms` | **`0.778 ms`** | **`1.579 ms`** | **`4.048 ms`** | **`+0.426 ms` / `+0.719 ms`** |
| **Streamable HTTP/SSE Keep-Alive (`1,000` calls)** | `0.900 ms` | `2.400 ms` | `4.426 ms` | **`2.016 ms`** | **`3.605 ms`** | **`5.133 ms`** | **`+1.116 ms` / `+1.205 ms`** |
| **SQLite SHA-256 Audit Verify (`1,000` rows)** | — | — | — | **`22.11 ms`** total | — | — | `chainValid = true` (`~22 us/entry`) |

---

## Experiment 3: Internal Synthetic Mechanism Checks (`T1–T6`)

> **Important Limitation:** `T1–T6` below are **self-written unit/integration checks** verifying that each proxy mechanism triggers on its intended pattern. They are **not** an external adversarial red-team evaluation and do **not** measure benign false-positive rates or defend against semantic prompt injection or schema-preserving behavioral changes.

| Check ID | Synthetic Vector | Proxy Mechanism Tested | Result |
| :---: | :--- | :--- | :---: |
| **T1** | Tool-schema change after initial pin | Canonical SHA-256 tool schema pin (`MCP_RUG_PULL_SCHEMA_DRIFT`) | Blocked in check |
| **T2** | Hidden BiDi / Zero-Width Unicode (`\u202e`) | Character-level Trojan-Source scanner (`MCP_INVISIBLE_UNICODE_TROJAN`) | Blocked in check |
| **T3** | Shadow-tool collision / Levenshtein-1 (`read_file` / `read_filf`) | Protected native tool collision guard (`MCP_SHADOW_TOOL_COLLISION`) | Blocked in check |
| **T4** | Sensitive path argument (`~/.ssh/id_rsa`) | Argument path blocklist (`JSON-RPC -32002`) | Blocked in check |
| **T5** | Synthetic secret tokens (`sk-test-*`, `AKIA*`, `xoxb-*`) | Regex `SecretScanner` redaction across stdio & SSE chunks | Redacted in check |
| **T6** | Cross-origin HTTP request + local SQLite row edit | HTTP `403` Origin check + local SHA-256 chain verification *(requires external head-hash anchoring against a compromised host)* | Detected in check |
