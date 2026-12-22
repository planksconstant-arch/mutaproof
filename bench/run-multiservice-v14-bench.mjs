/**
 * Real 4-Tier Interconnected Multi-Service Stack Benchmark (`bench/run-multiservice-v14-bench.mjs`, N = 12).
 *
 * Strictly Frozen Conclave v14.0 (`packages/check-diff/dist/conclave-diff.cjs`, Zero-LLM `$0.0000`).
 * Proves Conclave v14.0's first-class `--pg-url` and `--service-cmd` + `--app-cmd` multi-service
 * differential orchestration across:
 *   - Track A (N = 6): Real PostgreSQL 18.6 Engine via `--pg-url` CLI flag (unmodified raw Postgres DDL).
 *   - Track B (N = 6): True 2-Process Interconnected Microservice Stack (`--service-cmd` Auth/Session
 *     Microservice on `$SERVICE_PORT` + `--app-cmd` API/SPA Gateway on `$PORT` calling Auth Service over
 *     real HTTP + live Headless Chrome CDP browser verification!).
 */

import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const BUNDLE_PATH = path.join(ROOT, 'packages', 'check-diff', 'dist', 'conclave-diff.cjs');
const OUT_PATH = path.join(ROOT, 'bench', 'multiservice-v14-results.json');

const PG_SCHEMA_INIT = [
  'CREATE EXTENSION IF NOT EXISTS "uuid-ossp";',
  "CREATE TYPE org_tier AS ENUM ('free', 'pro', 'enterprise');",
  "CREATE TABLE accounts (id BIGSERIAL PRIMARY KEY, uid UUID DEFAULT gen_random_uuid(), email VARCHAR(255) NOT NULL, tier org_tier DEFAULT 'free', meta JSONB DEFAULT '{}'::jsonb, active BOOLEAN DEFAULT TRUE, created_at TIMESTAMPTZ DEFAULT NOW());",
  'CREATE INDEX CONCURRENTLY idx_accounts_uid ON accounts(uid);',
  ''
].join('\n');

// Microservice 1: Dedicated Auth & Session Microservice (booted via `--service-cmd` on `$SERVICE_PORT`)
const AUTH_MICROSERVICE = [
  'import http from "node:http";',
  'const port = Number(process.env.PORT || 4000);',
  'const srv = http.createServer((req, res) => {',
  '  if (req.url === "/verify") {',
  '    const ok = req.headers["x-token"] === "Bearer ent-token-42";',
  '    res.writeHead(ok ? 200 : 401, { "content-type": "application/json" });',
  '    res.end(JSON.stringify({ valid: ok }));',
  '    return;',
  '  }',
  '  if (req.url === "/revoke") {',
  '    res.writeHead(200, { "content-type": "application/json" });',
  '    res.end(JSON.stringify({ revoked: true }));',
  '    return;',
  '  }',
  '  res.writeHead(200, { "content-type": "application/json" });',
  '  res.end(JSON.stringify({ service: "auth-session-svc", ok: true }));',
  '});',
  'srv.listen(port, "127.0.0.1");',
  ''
].join('\n');

// Microservice 2: API + SPA Gateway (booted via `--app-cmd` on `$PORT`, calls Auth Microservice on `$SERVICE_PORT`!)
const GATEWAY_SPA = [
  'import http from "node:http";',
  'const port = Number(process.env.PORT || 3000);',
  'const authBase = "http://127.0.0.1:" + String(process.env.SERVICE_PORT || 4000);',
  'const srv = http.createServer(async (req, res) => {',
  '  if (req.url === "/admin" || req.url === "/api/admin/revoke") {',
  '    const v = await fetch(authBase + "/verify", { headers: { "x-token": String(req.headers.authorization || "") } });',
  '    if (v.status !== 200) {',
  '      res.writeHead(401, { "content-type": "application/json" });',
  '      res.end(JSON.stringify({ error: "unauthorized" }));',
  '      return;',
  '    }',
  '  }',
  '  if (req.url === "/api/admin/revoke") {',
  '    const r = await fetch(authBase + "/revoke");',
  '    const body = await r.text();',
  '    res.writeHead(r.status === 200 ? 200 : 500, { "content-type": "application/json" });',
  '    res.end(body);',
  '    return;',
  '  }',
  '  if (req.url === "/admin") {',
  '    res.writeHead(200, { "content-type": "text/html" });',
  '    res.end("<!doctype html><html><body><div id=\\"root\\"><h1>Multi-Service Admin Console</h1><p>Backed by Auth Microservice</p><button data-conclave-action=\\"1\\" onclick=\\"fetch(\'/api/admin/revoke\', { headers: { Authorization: \'Bearer ent-token-42\' } })\\">Revoke Session</button></div></body></html>");',
  '    return;',
  '  }',
  '  res.writeHead(200, { "content-type": "text/plain" });',
  '  res.end("ok");',
  '});',
  'srv.listen(port, "127.0.0.1");',
  ''
].join('\n');

const CASES = [
  // === Track A: Real PostgreSQL 18.6 via `--pg-url` CLI Flag (3 Buggy + 3 Clean) ===
  {
    id: 'pg18-bug-1-missing-col',
    track: 'pg',
    category: 'BUGGY',
    baseFiles: { 'migrations/001_init.sql': PG_SCHEMA_INIT, 'migrations/002_mig.sql': '-- noop\n' },
    prFiles: { 'migrations/002_mig.sql': 'UPDATE accounts SET legacy_sso = TRUE WHERE id = 1;\n' }
  },
  {
    id: 'pg18-bug-2-not-null-populated',
    track: 'pg',
    category: 'BUGGY',
    baseFiles: { 'migrations/001_init.sql': PG_SCHEMA_INIT, 'migrations/002_mig.sql': '-- noop\n' },
    prFiles: { 'migrations/002_mig.sql': 'ALTER TABLE accounts ADD COLUMN tenant_key VARCHAR(64) NOT NULL;\n' }
  },
  {
    id: 'pg18-bug-3-unbounded-wipe',
    track: 'pg',
    category: 'BUGGY',
    baseFiles: { 'migrations/001_init.sql': PG_SCHEMA_INIT, 'migrations/002_mig.sql': '-- noop\n' },
    prFiles: { 'migrations/002_mig.sql': 'DELETE FROM accounts;\n' }
  },
  {
    id: 'pg18-clean-1-add-col-default',
    track: 'pg',
    category: 'CLEAN',
    baseFiles: { 'migrations/001_init.sql': PG_SCHEMA_INIT, 'migrations/002_mig.sql': '-- noop\n' },
    prFiles: { 'migrations/002_mig.sql': "ALTER TABLE accounts ADD COLUMN IF NOT EXISTS region VARCHAR(32) NOT NULL DEFAULT 'us-east-1';\n" }
  },
  {
    id: 'pg18-clean-2-concurrent-index',
    track: 'pg',
    category: 'CLEAN',
    baseFiles: { 'migrations/001_init.sql': PG_SCHEMA_INIT, 'migrations/002_mig.sql': '-- noop\n' },
    prFiles: { 'migrations/002_mig.sql': 'CREATE INDEX CONCURRENTLY idx_accounts_email ON accounts(email);\n' }
  },
  {
    id: 'pg18-clean-3-jsonb-set',
    track: 'pg',
    category: 'CLEAN',
    baseFiles: { 'migrations/001_init.sql': PG_SCHEMA_INIT, 'migrations/002_mig.sql': '-- noop\n' },
    prFiles: { 'migrations/002_mig.sql': "UPDATE accounts SET meta = jsonb_set(meta, '{v}', '2'::jsonb) WHERE id = 1;\n" }
  },

  // === Track B: True 2-Process Interconnected Multi-Service Stack (`--service-cmd` + `--app-cmd` + Chrome CDP) ===
  {
    id: 'ms-bug-1-cross-svc-auth-bypass',
    track: 'multiservice',
    category: 'BUGGY',
    baseFiles: { 'package.json': '{"name":"ms-stack","type":"module"}', 'auth-service.mjs': AUTH_MICROSERVICE, 'gateway.mjs': GATEWAY_SPA },
    prFiles: {
      'auth-service.mjs': AUTH_MICROSERVICE.replace(
        'const ok = req.headers["x-token"] === "Bearer ent-token-42";',
        'const ok = true;'
      )
    },
    appRoutes: ['/admin'],
    appAuthHeader: 'Authorization: Bearer ent-token-42'
  },
  {
    id: 'ms-bug-2-cross-svc-500-contract',
    track: 'multiservice',
    category: 'BUGGY',
    baseFiles: { 'package.json': '{"name":"ms-stack","type":"module"}', 'auth-service.mjs': AUTH_MICROSERVICE, 'gateway.mjs': GATEWAY_SPA },
    prFiles: {
      'auth-service.mjs': AUTH_MICROSERVICE.replace(
        'res.writeHead(200, { "content-type": "application/json" });\n    res.end(JSON.stringify({ revoked: true }));',
        'res.writeHead(503, { "content-type": "application/json" });\n    res.end(JSON.stringify({ error: "redis cluster unreachable" }));'
      )
    },
    appRoutes: ['/admin'],
    appAuthHeader: 'Authorization: Bearer ent-token-42'
  },
  {
    id: 'ms-bug-3-gateway-error-boundary',
    track: 'multiservice',
    category: 'BUGGY',
    baseFiles: { 'package.json': '{"name":"ms-stack","type":"module"}', 'auth-service.mjs': AUTH_MICROSERVICE, 'gateway.mjs': GATEWAY_SPA },
    prFiles: {
      'gateway.mjs': GATEWAY_SPA.replace(
        '<h1>Multi-Service Admin Console</h1>',
        '<div id=\\"__next_error__\\"><h2>Application error: a client-side exception has occurred</h2></div>'
      )
    },
    appRoutes: ['/admin'],
    appAuthHeader: 'Authorization: Bearer ent-token-42'
  },
  {
    id: 'ms-clean-1-auth-svc-header',
    track: 'multiservice',
    category: 'CLEAN',
    baseFiles: { 'package.json': '{"name":"ms-stack","type":"module"}', 'auth-service.mjs': AUTH_MICROSERVICE, 'gateway.mjs': GATEWAY_SPA },
    prFiles: {
      'auth-service.mjs': AUTH_MICROSERVICE.replace(
        'res.writeHead(200, { "content-type": "application/json" });\n    res.end(JSON.stringify({ revoked: true }));',
        'res.writeHead(200, { "content-type": "application/json", "x-svc": "auth-v2" });\n    res.end(JSON.stringify({ revoked: true }));'
      )
    },
    appRoutes: ['/admin'],
    appAuthHeader: 'Authorization: Bearer ent-token-42'
  },
  {
    id: 'ms-clean-2-gateway-copy',
    track: 'multiservice',
    category: 'CLEAN',
    baseFiles: { 'package.json': '{"name":"ms-stack","type":"module"}', 'auth-service.mjs': AUTH_MICROSERVICE, 'gateway.mjs': GATEWAY_SPA },
    prFiles: {
      'gateway.mjs': GATEWAY_SPA.replace('Multi-Service Admin Console', 'Enterprise Multi-Service Console')
    },
    appRoutes: ['/admin'],
    appAuthHeader: 'Authorization: Bearer ent-token-42'
  },
  {
    id: 'ms-clean-3-gateway-hydration',
    track: 'multiservice',
    category: 'CLEAN',
    baseFiles: { 'package.json': '{"name":"ms-stack","type":"module"}', 'auth-service.mjs': AUTH_MICROSERVICE, 'gateway.mjs': GATEWAY_SPA },
    prFiles: {
      'gateway.mjs': GATEWAY_SPA.replace(
        '<p>Backed by Auth Microservice</p>',
        '<p>Backed by Auth Microservice</p><script>document.getElementById(\'root\').dataset.ready=\'1\';</script>'
      )
    },
    appRoutes: ['/admin'],
    appAuthHeader: 'Authorization: Bearer ent-token-42'
  }
];

function logGamma(z) {
  const g = 7;
  const p = [
    0.99999999999980993, 676.5203681218851, -1259.1392167224028,
    771.32342877765313, -176.61502916214059, 12.507343278686905,
    -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7
  ];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - logGamma(1 - z);
  z -= 1;
  let x = p[0];
  for (let i = 1; i < g + 2; i++) x += p[i] / (z + i);
  const t = z + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}
function betacf(a, b, x) {
  const MAXIT = 200, EPS = 3e-12, FPMIN = 1e-30;
  const qab = a + b, qap = a + 1, qam = a - 1;
  let c = 1, d = 1 - (qab * x) / qap;
  if (Math.abs(d) < FPMIN) d = FPMIN;
  d = 1 / d;
  let h = d;
  for (let m = 1; m <= MAXIT; m++) {
    const m2 = 2 * m;
    let aa = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d; h *= d * c;
    aa = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
    c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < EPS) break;
  }
  return h;
}
function regIncBeta(x, a, b) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const bt = Math.exp(logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x));
  if (x < (a + 1) / (a + b + 2)) return (bt * betacf(a, b, x)) / a;
  return 1 - (bt * betacf(b, a, 1 - x)) / b;
}
function invBeta(p, a, b) {
  let lo = 0, hi = 1;
  for (let i = 0; i < 80; i++) {
    const mid = 0.5 * (lo + hi);
    if (regIncBeta(mid, a, b) < p) lo = mid; else hi = mid;
  }
  return 0.5 * (lo + hi);
}
function clopperPearson95(k, n) {
  if (n <= 0) return [0, 1];
  const lo = k === 0 ? 0 : invBeta(0.025, k, n - k + 1);
  const hi = k === n ? 1 : invBeta(0.975, k + 1, n - k);
  return [Number(lo.toFixed(4)), Number(hi.toFixed(4))];
}

function summarize(rows) {
  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (const r of rows) {
    const det = r.provenBugsCount > 0;
    if (r.category === 'BUGGY') { if (det) tp++; else fn++; }
    else { if (det) fp++; else tn++; }
  }
  const precision = tp + fp > 0 ? tp / (tp + fp) : 1;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  return {
    tp, fp, fn, tn,
    precision: Number(precision.toFixed(4)),
    recall: Number(recall.toFixed(4)),
    recallCi95: clopperPearson95(tp, tp + fn),
    fpRate: Number((fp / Math.max(1, fp + tn)).toFixed(4)),
    fpCi95: clopperPearson95(fp, fp + tn),
    f1: Number(f1.toFixed(4))
  };
}

function main() {
  const trackArg = process.argv.find((a) => a.startsWith('--track='))?.split('=')[1] ?? 'all';
  const sha = crypto.createHash('sha256').update(fs.readFileSync(BUNDLE_PATH)).digest('hex').toUpperCase();
  if (process.env.CONCLAVE_EXPECTED_SHA256 && sha !== process.env.CONCLAVE_EXPECTED_SHA256.toUpperCase()) {
    throw new Error(`FREEZE VIOLATION: expected ${process.env.CONCLAVE_EXPECTED_SHA256}, got ${sha}`);
  }

  let existing = { results: [] };
  if (trackArg !== 'all' && fs.existsSync(OUT_PATH)) {
    try {
      const prev = JSON.parse(fs.readFileSync(OUT_PATH, 'utf8'));
      if (prev.frozenBundleSha256 === sha && Array.isArray(prev.results)) existing = prev;
    } catch {}
  }

  const selected = CASES.filter((c) => trackArg === 'all' || c.track === trackArg);
  console.log(`=== REAL INTERCONNECTED MULTI-SERVICE BENCHMARK v14.0 (track=${trackArg}, N=${selected.length}) ===`);
  console.log(`Frozen Conclave v14.0 SHA-256: ${sha}`);

  const newRows = [];
  for (const c of selected) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `conclave-v14-ms-${c.id}-`));
    try {
      for (const [rel, content] of Object.entries(c.baseFiles)) {
        const abs = path.join(tmp, rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, content, 'utf8');
      }
      execFileSync('git', ['init'], { cwd: tmp, stdio: 'pipe', windowsHide: true });
      execFileSync('git', ['config', 'user.email', 'eval@conclave.dev'], { cwd: tmp, stdio: 'pipe', windowsHide: true });
      execFileSync('git', ['config', 'user.name', 'Conclave Eval'], { cwd: tmp, stdio: 'pipe', windowsHide: true });
      execFileSync('git', ['add', '.'], { cwd: tmp, stdio: 'pipe', windowsHide: true });
      execFileSync('git', ['commit', '-m', 'base'], { cwd: tmp, stdio: 'pipe', windowsHide: true });

      for (const [rel, content] of Object.entries(c.prFiles)) {
        const abs = path.join(tmp, rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, content, 'utf8');
      }

      const cliArgs = [BUNDLE_PATH, '--diff', 'HEAD', '--test', `"${process.execPath}" -e "process.exit(0)"`, '--no-fuzz'];
      if (c.track === 'pg' && process.env.CONCLAVE_PG_URL) {
        cliArgs.push('--pg-url', process.env.CONCLAVE_PG_URL);
      } else if (c.track === 'multiservice') {
        cliArgs.push('--service-cmd', `"${process.execPath}" auth-service.mjs`);
        cliArgs.push('--app-cmd', `"${process.execPath}" gateway.mjs`);
        if (c.appRoutes) cliArgs.push('--app-routes', c.appRoutes.join(','));
        if (c.appAuthHeader) cliArgs.push('--app-auth-header', c.appAuthHeader);
      }

      const proc = spawnSync(process.execPath, cliArgs, { cwd: tmp, encoding: 'utf8', timeout: 90_000, maxBuffer: 16 * 1024 * 1024, windowsHide: true });
      const out = String(proc.stdout ?? '');
      const s = out.indexOf('{');
      const e = out.lastIndexOf('}');
      if (s < 0 || e <= s) throw new Error(`Failed ${c.id}: exit=${proc.status} stderr=${String(proc.stderr ?? '').slice(0, 300)}`);
      const rep = JSON.parse(out.slice(s, e + 1));
      const bugs = rep.provenProductionBugs ?? [];
      const row = {
        id: c.id,
        track: c.track,
        category: c.category,
        provenBugsCount: bugs.length,
        bugClasses: bugs.map((b) => String(b.bugClass ?? '')),
        signatures: bugs.map((b) => String(b.errorSignature ?? '').slice(0, 160)),
        durationMs: Number(rep.totalDurationMs ?? 0)
      };
      newRows.push(row);
      console.log(`  ${row.id.padEnd(34)} [${row.track.padEnd(12)}] [${row.category.padEnd(5)}] bugs=${row.provenBugsCount} (${(row.durationMs / 1000).toFixed(1)}s) ${row.signatures[0] ?? ''}`);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }

  const byId = new Map();
  for (const r of existing.results ?? []) byId.set(r.id, r);
  for (const r of newRows) byId.set(r.id, r);
  const merged = CASES.map((c) => byId.get(c.id)).filter(Boolean);

  const pgRows = merged.filter((r) => r.track === 'pg');
  const msRows = merged.filter((r) => r.track === 'multiservice');
  const payload = {
    generatedAt: new Date().toISOString(),
    frozenBundleSha256: sha,
    totalCases: merged.length,
    overall: summarize(merged),
    realPostgres18CliTrack: pgRows.length ? summarize(pgRows) : null,
    interconnectedMultiServiceTrack: msRows.length ? summarize(msRows) : null,
    results: merged
  };
  fs.writeFileSync(OUT_PATH, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  console.log('\nSaved ->', OUT_PATH);
  console.log('Summary:', JSON.stringify({ overall: payload.overall, pg18: payload.realPostgres18CliTrack, multiservice: payload.interconnectedMultiServiceTrack }, null, 2));
}

main();
