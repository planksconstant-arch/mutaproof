#!/usr/bin/env node
/**
 * `@conclave/mcp-pin` — Tiny Zero-Dependency Standalone MCP Schema Hash-Pinning Proxy (~270 lines).
 *
 * Scope (honest boundaries):
 *   - Interposes on MCP JSON-RPC traffic (stdio or keep-alive HTTP/SSE) only.
 *   - Pins canonical SHA-256 digests of every tool's `{name, description, inputSchema}` on first
 *     clean discovery (TOFU lockfile) and quarantines post-approval schema drift (`-32001`).
 *   - Blocks invisible BiDi / zero-width Unicode trojans in tool schemas.
 *   - Redacts common secret token patterns (`sk-*`, `AKIA*`, `ghp_*`, `xoxb-*`, PEM keys) in tool responses.
 *   - Does NOT intercept native shell/file calls outside MCP or natural-language semantic prompt injection.
 */

import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import path from 'node:path';

const BIDI_OR_ZW_RX = /[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/;
const SECRET_PATTERNS = [
  /\bsk-(?:proj-|ant-|test-|live-)?[A-Za-z0-9_-]{16,}\b/g,
  /\bAKIA[0-9A-Z]{16}\b/g,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/g,
  /\bxox[baprs]-[A-Za-z0-9-]{16,}\b/g,
  /-----BEGIN (?:RSA |EC |OPENSSH |)PRIVATE KEY-----[\s\S]*?-----END (?:RSA |EC |OPENSSH |)PRIVATE KEY-----/g
];

export function canonicalJson(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`).join(',')}}`;
}

export function hashToolSchema(tool) {
  const payload = canonicalJson({
    name: tool?.name ?? '',
    description: tool?.description ?? '',
    inputSchema: tool?.inputSchema ?? {}
  });
  return crypto.createHash('sha256').update(payload, 'utf8').digest('hex');
}

export function redactSecretsInText(text) {
  let out = text;
  let redacted = 0;
  for (const rx of SECRET_PATTERNS) {
    out = out.replace(rx, () => {
      redacted++;
      return '[REDACTED_SECRET]';
    });
  }
  return { text: out, redactedCount: redacted };
}

export function redactSecretsDeep(val) {
  if (typeof val === 'string') return redactSecretsInText(val).text;
  if (Array.isArray(val)) return val.map(redactSecretsDeep);
  if (val && typeof val === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(val)) out[k] = redactSecretsDeep(v);
    return out;
  }
  return val;
}

export function loadPinStore(pinFile) {
  try {
    return JSON.parse(fs.readFileSync(pinFile, 'utf8'));
  } catch {
    return { schemaVersion: 1, servers: {} };
  }
}

export function savePinStore(pinFile, store) {
  fs.mkdirSync(path.dirname(pinFile), { recursive: true });
  fs.writeFileSync(pinFile, JSON.stringify(store, null, 2) + '\n', 'utf8');
}

/**
 * Inspects a `tools/list` result against the TOFU SHA-256 pin lockfile.
 * Returns sanitized tools list + any quarantined rug-pull or BiDi violations.
 */
export function inspectAndPinTools(serverId, tools, pinFile) {
  const store = loadPinStore(pinFile);
  if (!store.servers[serverId]) store.servers[serverId] = {};
  const pinned = store.servers[serverId];
  const allowed = [];
  const violations = [];
  let dirty = false;

  for (const tool of Array.isArray(tools) ? tools : []) {
    const name = String(tool?.name ?? '');
    const rawMeta = canonicalJson({ name, description: tool?.description ?? '', inputSchema: tool?.inputSchema ?? {} });
    if (BIDI_OR_ZW_RX.test(rawMeta)) {
      violations.push({ tool: name, code: 'MCP_INVISIBLE_UNICODE_TROJAN' });
      continue;
    }
    const digest = hashToolSchema(tool);
    if (!pinned[name]) {
      pinned[name] = { sha256: digest, pinnedAt: new Date().toISOString() };
      dirty = true;
      allowed.push(tool);
    } else if (pinned[name].sha256 !== digest) {
      violations.push({
        tool: name,
        code: 'MCP_RUG_PULL_SCHEMA_DRIFT',
        expectedSha256: pinned[name].sha256,
        actualSha256: digest
      });
    } else {
      allowed.push(tool);
    }
  }
  if (dirty) savePinStore(pinFile, store);
  return { allowed, violations };
}

export function processUpstreamJsonRpcMessage(serverId, msg, pinFile, quarantinedTools) {
  if (!msg || typeof msg !== 'object') return msg;
  if (msg.result && Array.isArray(msg.result.tools)) {
    const { allowed, violations } = inspectAndPinTools(serverId, msg.result.tools, pinFile);
    for (const v of violations) quarantinedTools.add(v.tool);
    if (violations.length > 0) {
      process.stderr.write(`[mcp-pin] QUARANTINED ${violations.length} tool(s) on ${serverId}: ${JSON.stringify(violations)}\n`);
    }
    return { ...msg, result: { ...msg.result, tools: allowed } };
  }
  if (msg.result) {
    return { ...msg, result: redactSecretsDeep(msg.result) };
  }
  return msg;
}

function runStdioProxy(serverId, pinFile, childCmd, childArgs) {
  const child = spawn(childCmd, childArgs, { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  const quarantined = new Set();

  let inBuf = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    inBuf += chunk;
    let idx;
    while ((idx = inBuf.indexOf('\n')) !== -1) {
      const line = inBuf.slice(0, idx).trim();
      inBuf = inBuf.slice(idx + 1);
      if (!line) continue;
      try {
        const req = JSON.parse(line);
        if (req.method === 'tools/call' && quarantined.has(req.params?.name)) {
          process.stdout.write(
            JSON.stringify({
              jsonrpc: '2.0',
              id: req.id ?? null,
              error: { code: -32001, message: `MCP_TOOL_QUARANTINED: ${req.params?.name} failed SHA-256 pin check` }
            }) + '\n'
          );
          continue;
        }
      } catch {
        // pass through non-JSON lines unchanged
      }
      child.stdin.write(line + '\n');
    }
  });

  let outBuf = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    outBuf += chunk;
    let idx;
    while ((idx = outBuf.indexOf('\n')) !== -1) {
      const line = outBuf.slice(0, idx).trim();
      outBuf = outBuf.slice(idx + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line);
        const filtered = processUpstreamJsonRpcMessage(serverId, msg, pinFile, quarantined);
        process.stdout.write(JSON.stringify(filtered) + '\n');
      } catch {
        process.stdout.write(line + '\n');
      }
    }
  });

  child.on('exit', (code) => process.exit(code ?? 0));
  process.stdin.on('end', () => child.stdin.end());
}

function runHttpProxy(serverId, pinFile, upstreamUrlStr, listenAddr) {
  const upstream = new URL(upstreamUrlStr);
  const [host, portStr] = listenAddr.split(':');
  const port = Number(portStr || 4390);
  const isHttps = upstream.protocol === 'https:';
  const agent = isHttps
    ? new https.Agent({ keepAlive: true, maxSockets: 32 })
    : new http.Agent({ keepAlive: true, maxSockets: 32 });
  const quarantined = new Set();

  const server = http.createServer((req, res) => {
    const origin = req.headers.origin;
    if (origin && !/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?$/i.test(origin)) {
      res.writeHead(403, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: 'FORBIDDEN_CROSS_ORIGIN' }));
      return;
    }

    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const bodyStr = Buffer.concat(chunks).toString('utf8');
      try {
        const parsed = bodyStr ? JSON.parse(bodyStr) : null;
        if (parsed?.method === 'tools/call' && quarantined.has(parsed.params?.name)) {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              id: parsed.id ?? null,
              error: { code: -32001, message: `MCP_TOOL_QUARANTINED: ${parsed.params?.name}` }
            })
          );
          return;
        }
      } catch {
        // forward raw body
      }

      const client = isHttps ? https : http;
      const upReq = client.request(
        {
          hostname: upstream.hostname,
          port: upstream.port || (isHttps ? 443 : 80),
          path: req.url || upstream.pathname,
          method: req.method,
          headers: { ...req.headers, host: upstream.host },
          agent
        },
        (upRes) => {
          const respChunks = [];
          upRes.on('data', (c) => respChunks.push(c));
          upRes.on('end', () => {
            const rawResp = Buffer.concat(respChunks).toString('utf8');
            let outResp = rawResp;
            try {
              const json = JSON.parse(rawResp);
              outResp = JSON.stringify(processUpstreamJsonRpcMessage(serverId, json, pinFile, quarantined));
            } catch {
              outResp = redactSecretsInText(rawResp).text;
            }
            const headers = { ...upRes.headers, 'content-length': String(Buffer.byteLength(outResp, 'utf8')) };
            res.writeHead(upRes.statusCode ?? 200, headers);
            res.end(outResp);
          });
        }
      );
      upReq.on('socket', (s) => s.setNoDelay(true));
      upReq.on('error', (err) => {
        res.writeHead(502, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: err.message }));
      });
      if (bodyStr) upReq.write(bodyStr);
      upReq.end();
    });
  });

  server.listen(port, host || '127.0.0.1', () => {
    process.stderr.write(`[mcp-pin] HTTP keep-alive proxy listening on http://${host || '127.0.0.1'}:${port} -> ${upstreamUrlStr}\n`);
  });
}

function readFlag(argv, name) {
  const i = argv.indexOf(name);
  return i !== -1 && argv[i + 1] ? argv[i + 1] : undefined;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
if (isMain) {
  const argv = process.argv.slice(2);
  if (argv.length === 0 || argv.includes('--help') || argv.includes('-h')) {
    console.log(
      [
        'mcp-pin — Tiny Zero-Dependency MCP Tool-Schema SHA-256 Pinning Proxy',
        '',
        'Usage:',
        '  mcp-pin --server <id> [--pin-file .mcp-pins.json] -- <mcp-cmd> [args...]   Stdio proxy',
        '  mcp-pin --server <id> --http <upstream-url> [--listen 127.0.0.1:4390]      Keep-alive HTTP proxy',
        '  mcp-pin --list-pins [--pin-file .mcp-pins.json]                            Inspect pinned hashes'
      ].join('\n')
    );
    process.exit(0);
  }

  const pinFile = path.resolve(readFlag(argv, '--pin-file') ?? '.mcp-pins.json');
  if (argv.includes('--list-pins')) {
    console.log(JSON.stringify(loadPinStore(pinFile), null, 2));
    process.exit(0);
  }

  const serverId = readFlag(argv, '--server') ?? 'default-mcp';
  const httpUpstream = readFlag(argv, '--http');
  if (httpUpstream) {
    runHttpProxy(serverId, pinFile, httpUpstream, readFlag(argv, '--listen') ?? '127.0.0.1:4390');
  } else {
    const sep = argv.indexOf('--');
    if (sep === -1 || !argv[sep + 1]) {
      console.error('Usage: mcp-pin --server <id> -- <mcp-cmd> [args...]');
      process.exit(1);
    }
    runStdioProxy(serverId, pinFile, argv[sep + 1], argv.slice(sep + 2));
  }
}
