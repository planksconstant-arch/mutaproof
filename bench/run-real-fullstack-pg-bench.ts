/**
 * Strictly Frozen Conclave v8.0 Enterprise Authenticated SPA, PostgreSQL DDL,
 * Air-Gap Policy & OASIS SARIF 2.1.0 Benchmark (`bench/run-real-fullstack-pg-bench.ts`).
 *
 * N = 10 balanced enterprise cases (5 BUGGY + 5 CLEAN):
 *   - Track A (N = 5): Authenticated SPA full-stack app (`--app-auth-header`, Next.js/React error
 *     boundary, `console.error` unhandled rejection, button-click 500 API regression, 2 clean refactors).
 *   - Track B (N = 5): PostgreSQL DDL migrations (`CREATE EXTENSION`, `ENUM`, `BIGSERIAL`, `UUID`,
 *     `JSONB`, `TIMESTAMPTZ DEFAULT NOW()`, `CREATE INDEX CONCURRENTLY`, `::jsonb`).
 *   - Track C: Live CLI verification of `--policy`, `--air-gapped` egress block, and OASIS SARIF 2.1.0 export.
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
const EXPECTED_V80_FROZEN_SHA256 = '14BEBF4809DC7F1F8F4E9B7AAE7A970B39A11FAC98CD4ED1AD7834BE0A410BBD';

function computeSha(): string {
  return crypto.createHash('sha256').update(fs.readFileSync(BUNDLE_PATH)).digest('hex').toUpperCase();
}

const AUTH_SPA_SERVER = [
  'import http from "node:http";',
  'const port = Number(process.env.PORT || 3000);',
  'const srv = http.createServer((req, res) => {',
  '  if (req.url === "/admin" || req.url === "/api/admin/revoke") {',
  '    if (req.headers.authorization !== "Bearer ent-token-42") {',
  '      res.writeHead(401, { "content-type": "application/json" });',
  '      res.end(JSON.stringify({ error: "unauthorized" }));',
  '      return;',
  '    }',
  '  }',
  '  if (req.url === "/api/admin/revoke") {',
  '    res.writeHead(200, { "content-type": "application/json" });',
  '    res.end(JSON.stringify({ revoked: true }));',
  '    return;',
  '  }',
  '  if (req.url === "/admin") {',
  '    res.writeHead(200, { "content-type": "text/html" });',
  '    res.end("<!doctype html><html><body><div id=\\"root\\"><h1>Enterprise Admin Console</h1><p>Tenant: Acme Corp</p><button data-conclave-action=\\"1\\" onclick=\\"fetch(\'/api/admin/revoke\', { headers: { Authorization: \'Bearer ent-token-42\' } })\\">Revoke Session</button></div></body></html>");',
  '    return;',
  '  }',
  '  res.writeHead(200, { "content-type": "text/plain" });',
  '  res.end("ok");',
  '});',
  'srv.listen(port, "127.0.0.1");',
  ''
].join('\n');

const PG_SCHEMA_INIT = [
  'CREATE EXTENSION IF NOT EXISTS "uuid-ossp";',
  "CREATE TYPE org_tier AS ENUM ('free', 'pro', 'enterprise');",
  "CREATE TABLE accounts (id BIGSERIAL PRIMARY KEY, uid UUID DEFAULT gen_random_uuid(), email VARCHAR(255), meta JSONB DEFAULT '{}'::jsonb, active BOOLEAN DEFAULT TRUE, created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW());",
  'CREATE INDEX CONCURRENTLY idx_accounts_uid ON accounts(uid);',
  ''
].join('\n');

interface EntCase {
  id: string;
  track: 'auth-spa-cdp' | 'postgres-ddl';
  category: 'BUGGY' | 'CLEAN';
  description: string;
  baseFiles: Record<string, string>;
  prFiles: Record<string, string>;
  appCmd?: string;
  appRoutes?: string[];
  appAuthHeader?: string;
}

const CASES: EntCase[] = [
  // --- Track A: Authenticated Enterprise SPA + Chrome CDP (3 BUGGY + 2 CLEAN) ---
  {
    id: 'ent-e2e-bug-1',
    track: 'auth-spa-cdp',
    category: 'BUGGY',
    description: 'Authenticated `/admin` renders Next.js/React error boundary ("Application error: a client-side exception") on HTTP 200',
    baseFiles: { 'package.json': '{"name":"ent-app","type":"module"}', 'server.mjs': AUTH_SPA_SERVER },
    prFiles: {
      'server.mjs': AUTH_SPA_SERVER.replace(
        '<h1>Enterprise Admin Console</h1>',
        '<div id=\\"__next_error__\\"><h2>Application error: a client-side exception has occurred</h2></div>'
      )
    },
    appCmd: `"${process.execPath}" server.mjs`,
    appRoutes: ['/admin'],
    appAuthHeader: 'Authorization: Bearer ent-token-42'
  },
  {
    id: 'ent-e2e-bug-2',
    track: 'auth-spa-cdp',
    category: 'BUGGY',
    description: 'Authenticated `/admin` logs unhandled console error (`Hydration failed: TypeError: null`) on load',
    baseFiles: { 'package.json': '{"name":"ent-app","type":"module"}', 'server.mjs': AUTH_SPA_SERVER },
    prFiles: {
      'server.mjs': AUTH_SPA_SERVER.replace(
        '<p>Tenant: Acme Corp</p>',
        '<p>Tenant: Acme Corp</p><script>console.error(\'Hydration failed: TypeError: cannot read tenant.id\');</script>'
      )
    },
    appCmd: `"${process.execPath}" server.mjs`,
    appRoutes: ['/admin'],
    appAuthHeader: 'Authorization: Bearer ent-token-42'
  },
  {
    id: 'ent-e2e-bug-3',
    track: 'auth-spa-cdp',
    category: 'BUGGY',
    description: 'Authenticated `/admin` button click ("Revoke Session") hits HTTP 500 on `/api/admin/revoke`',
    baseFiles: { 'package.json': '{"name":"ent-app","type":"module"}', 'server.mjs': AUTH_SPA_SERVER },
    prFiles: {
      'server.mjs': AUTH_SPA_SERVER.replace(
        'res.writeHead(200, { "content-type": "application/json" });\n    res.end(JSON.stringify({ revoked: true }));',
        'res.writeHead(500, { "content-type": "application/json" });\n    res.end(JSON.stringify({ error: "redis session store unreachable" }));'
      )
    },
    appCmd: `"${process.execPath}" server.mjs`,
    appRoutes: ['/admin'],
    appAuthHeader: 'Authorization: Bearer ent-token-42'
  },
  {
    id: 'ent-e2e-clean-1',
    track: 'auth-spa-cdp',
    category: 'CLEAN',
    description: 'Clean authenticated `/admin` UI copy update (0 errors, 200 OK button click)',
    baseFiles: { 'package.json': '{"name":"ent-app","type":"module"}', 'server.mjs': AUTH_SPA_SERVER },
    prFiles: {
      'server.mjs': AUTH_SPA_SERVER.replace('Enterprise Admin Console', 'Enterprise Security Console')
    },
    appCmd: `"${process.execPath}" server.mjs`,
    appRoutes: ['/admin'],
    appAuthHeader: 'Authorization: Bearer ent-token-42'
  },
  {
    id: 'ent-e2e-clean-2',
    track: 'auth-spa-cdp',
    category: 'CLEAN',
    description: 'Clean authenticated `/admin` DOM attribute hydration script (0 errors, 200 OK)',
    baseFiles: { 'package.json': '{"name":"ent-app","type":"module"}', 'server.mjs': AUTH_SPA_SERVER },
    prFiles: {
      'server.mjs': AUTH_SPA_SERVER.replace(
        '<p>Tenant: Acme Corp</p>',
        '<p>Tenant: Acme Corp</p><script>document.getElementById(\'root\').dataset.hydrated=\'true\';</script>'
      )
    },
    appCmd: `"${process.execPath}" server.mjs`,
    appRoutes: ['/admin'],
    appAuthHeader: 'Authorization: Bearer ent-token-42'
  },

  // --- Track B: PostgreSQL DDL Live Migration Sandbox (2 BUGGY + 3 CLEAN) ---
  {
    id: 'ent-pg-bug-1',
    track: 'postgres-ddl',
    category: 'BUGGY',
    description: 'Broken PostgreSQL migration referencing missing column (`no such column: legacy_sso`)',
    baseFiles: { 'migrations/001_pg.sql': PG_SCHEMA_INIT, 'migrations/002_pg.sql': '-- noop\n' },
    prFiles: { 'migrations/002_pg.sql': 'UPDATE accounts SET legacy_sso = TRUE WHERE id = 1;\n' }
  },
  {
    id: 'ent-pg-bug-2',
    track: 'postgres-ddl',
    category: 'BUGGY',
    description: 'Unbounded PostgreSQL `DELETE FROM accounts;` wiping all 3 seeded rows (3 -> 0)',
    baseFiles: { 'migrations/001_pg.sql': PG_SCHEMA_INIT, 'migrations/002_pg.sql': '-- noop\n' },
    prFiles: { 'migrations/002_pg.sql': 'DELETE FROM accounts;\n' }
  },
  {
    id: 'ent-pg-clean-1',
    track: 'postgres-ddl',
    category: 'CLEAN',
    description: 'Clean PostgreSQL `ADD COLUMN IF NOT EXISTS` with `VARCHAR(32)` + `DEFAULT`',
    baseFiles: { 'migrations/001_pg.sql': PG_SCHEMA_INIT, 'migrations/002_pg.sql': '-- noop\n' },
    prFiles: { 'migrations/002_pg.sql': "ALTER TABLE accounts ADD COLUMN IF NOT EXISTS region VARCHAR(32) DEFAULT 'us-east-1';\n" }
  },
  {
    id: 'ent-pg-clean-2',
    track: 'postgres-ddl',
    category: 'CLEAN',
    description: 'Clean PostgreSQL `CREATE INDEX CONCURRENTLY`',
    baseFiles: { 'migrations/001_pg.sql': PG_SCHEMA_INIT, 'migrations/002_pg.sql': '-- noop\n' },
    prFiles: { 'migrations/002_pg.sql': 'CREATE INDEX CONCURRENTLY idx_accounts_email ON accounts(email);\n' }
  },
  {
    id: 'ent-pg-clean-3',
    track: 'postgres-ddl',
    category: 'CLEAN',
    description: 'Clean PostgreSQL `WHERE`-guarded `UPDATE` with `::jsonb` cast',
    baseFiles: { 'migrations/001_pg.sql': PG_SCHEMA_INIT, 'migrations/002_pg.sql': '-- noop\n' },
    prFiles: { 'migrations/002_pg.sql': "UPDATE accounts SET meta = '{\"v\":2}'::jsonb WHERE id = 1;\n" }
  }
];

function computeMetrics<T extends { category: 'BUGGY' | 'CLEAN' }>(rows: T[], pred: (r: T) => boolean) {
  let tp = 0, fp = 0, fn = 0, tn = 0;
  for (const r of rows) {
    const p = pred(r);
    if (r.category === 'BUGGY') { if (p) tp++; else fn++; }
    else { if (p) fp++; else tn++; }
  }
  const precision = tp + fp > 0 ? tp / (tp + fp) : 1;
  const recall = tp + fn > 0 ? tp / (tp + fn) : 0;
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;
  return { tp, fp, fn, tn, precision: Number(precision.toFixed(4)), recall: Number(recall.toFixed(4)), f1: Number(f1.toFixed(4)) };
}

function main() {
  const sha = computeSha();
  if (sha !== EXPECTED_V80_FROZEN_SHA256) {
    throw new Error(`FREEZE VIOLATION: expected ${EXPECTED_V80_FROZEN_SHA256}, got ${sha}`);
  }
  console.log(`Frozen Conclave v8.0 SHA-256: ${sha}`);
  console.log(`\n=== ENTERPRISE AUTH SPA + POSTGRES DDL + SARIF + AIR-GAP BENCHMARK (N=${CASES.length}) ===`);

  const results: Array<{
    id: string;
    track: string;
    category: 'BUGGY' | 'CLEAN';
    provenBugsCount: number;
    bugClasses: string[];
    signatures: string[];
    sarifResultsCount: number;
    policyExitCode: number;
    totalDurationMs: number;
  }> = [];

  for (const c of CASES) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `conclave-v8-ent-${c.id}-`));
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

      const policyPath = path.join(tmp, 'conclave.policy.json');
      fs.writeFileSync(policyPath, JSON.stringify({ failOnProvenBugs: true, airGapped: true }), 'utf8');
      const sarifPath = path.join(tmp, 'out.sarif');

      const cliArgs = [
        BUNDLE_PATH,
        '--diff', 'HEAD',
        '--test', `"${process.execPath}" -e "process.exit(0)"`,
        '--no-fuzz',
        '--policy', policyPath,
        '--sarif', sarifPath
      ];
      if (c.appCmd) cliArgs.push('--app-cmd', c.appCmd);
      if (c.appRoutes) cliArgs.push('--app-routes', c.appRoutes.join(','));
      if (c.appAuthHeader) cliArgs.push('--app-auth-header', c.appAuthHeader);

      const proc = spawnSync(process.execPath, cliArgs, {
        cwd: tmp,
        encoding: 'utf8',
        timeout: 90_000,
        maxBuffer: 16 * 1024 * 1024,
        windowsHide: true
      });
      const out = (proc.stdout ?? '').trim();
      const s = out.indexOf('{');
      const e = out.lastIndexOf('}');
      if (s < 0 || e <= s) throw new Error(`Failed ${c.id}: exit=${proc.status} stderr=${(proc.stderr ?? '').slice(0, 300)}`);
      const rep = JSON.parse(out.slice(s, e + 1));
      const sarif = fs.existsSync(sarifPath) ? JSON.parse(fs.readFileSync(sarifPath, 'utf8')) : null;
      const sarifResultsCount = sarif?.runs?.[0]?.results?.length ?? 0;
      const bugs = (rep.provenProductionBugs ?? []) as Array<{ bugClass?: string; errorSignature?: string }>;

      const row = {
        id: c.id,
        track: c.track,
        category: c.category,
        provenBugsCount: bugs.length,
        bugClasses: bugs.map((b) => String(b.bugClass ?? '')),
        signatures: bugs.map((b) => String(b.errorSignature ?? '').slice(0, 140)),
        sarifResultsCount,
        policyExitCode: Number(proc.status ?? -1),
        totalDurationMs: Number(rep.totalDurationMs ?? 0)
      };
      results.push(row);
      console.log(
        `  ${row.id.padEnd(15)} [${row.track.padEnd(12)}] [${row.category.padEnd(5)}] ` +
          `bugs=${row.provenBugsCount} sarif=${row.sarifResultsCount} exit=${row.policyExitCode} (${(row.totalDurationMs / 1000).toFixed(1)}s)`
      );
      if (row.signatures.length > 0) console.log(`      sig: ${row.signatures.join(' | ')}`);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }

  // Track C: Live CLI air-gap egress block check (must exit 2 before calling OpenAI)
  const airGapProc = spawnSync(
    process.execPath,
    [BUNDLE_PATH, '--diff', 'HEAD', '--air-gapped', '--llm-url', 'https://api.openai.com/v1'],
    { cwd: ROOT, encoding: 'utf8', timeout: 15_000, windowsHide: true }
  );
  const airGapBlockedExternal = airGapProc.status === 2 && /AIR_GAP_VIOLATION/.test(airGapProc.stderr ?? '');
  console.log(`\n  Air-Gap CLI Egress Check (https://api.openai.com/v1): blocked=${airGapBlockedExternal} (exit=${airGapProc.status})`);

  const overall = computeMetrics(results, (r) => r.provenBugsCount > 0);
  const spaMetrics = computeMetrics(results.filter((r) => r.track === 'auth-spa-cdp'), (r) => r.provenBugsCount > 0);
  const pgMetrics = computeMetrics(results.filter((r) => r.track === 'postgres-ddl'), (r) => r.provenBugsCount > 0);

  const outPath = path.join(ROOT, 'bench', 'enterprise-fullstack-pg-v8-results.json');
  fs.writeFileSync(
    outPath,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        frozenBundleSha256: sha,
        totalCases: results.length,
        airGapBlockedExternal,
        overallStrictBug: overall,
        authSpaCdpTrack: spaMetrics,
        postgresDdlTrack: pgMetrics,
        results
      },
      null,
      2
    ) + '\n',
    'utf8'
  );
  console.log(`\nSaved Enterprise Full-Stack + Postgres + SARIF benchmark -> ${outPath}`);
  console.log('Overall Strict Bug:', JSON.stringify(overall));
  console.log('Auth SPA CDP Track:', JSON.stringify(spaMetrics));
  console.log('Postgres DDL Track:', JSON.stringify(pgMetrics));
}

main();
