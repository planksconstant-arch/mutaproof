# `@conclave/mcp-pin` (`mcp-pin`)

**A tiny (~270-line), zero-dependency standalone CLI proxy for MCP tool-schema SHA-256 hash pinning.**

- **Zero dependencies:** pure Node.js (`>= 22.0.0`) — installs in < 1 second, zero monorepo baggage.
- **Stdio & Keep-Alive HTTP/SSE:** Pins canonical SHA-256 digests of every tool's `{name, description, inputSchema}` in `.mcp-pins.json` on first clean discovery, quarantines post-approval rug-pull drift (`-32001`), blocks invisible BiDi/zero-width Unicode trojans, and redacts common secret patterns in responses.
- **Honest scope:** Covers MCP JSON-RPC traffic only. Does not intercept native shell/file calls outside MCP or natural-language semantic prompt injection.

```bash
# Wrap any local stdio MCP server
npx @conclave/mcp-pin --server github -- npx -y @modelcontextprotocol/server-github

# Wrap any remote HTTP MCP server with keep-alive + localhost origin enforcement
npx @conclave/mcp-pin --server remote-docs --http https://mcp.example.com/mcp --listen 127.0.0.1:4390

# Inspect pinned SHA-256 tool hashes
npx @conclave/mcp-pin --list-pins
```
