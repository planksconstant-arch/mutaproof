/**
 * Strictly Frozen Conclave v7.0 Live Full-Stack E2E & SQLite Migration Benchmark
 * (`bench/run-fullstack-e2e-bench.ts`).
 *
 * Evaluates strictly frozen Conclave v7.0 (`packages/check-diff/dist/conclave-diff.cjs`)
 * across N = 12 balanced full-stack cases (6 BUGGY + 6 CLEAN):
 *   - Track A (N = 6): Real Headless Google Chrome CDP differential sandbox booting live
 *     full-stack Node HTTP apps (base vs PR), navigating routes, detecting uncaught browser
 *     JS crashes, blank-screen regressions, and clicking buttons to catch live 5xx API failures.
 *   - Track B (N = 6): Real ephemeral `node:sqlite` DatabaseSync(':memory:') differential
 *     migration execution against prior schema + 3 seeded rows/table.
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
const EXPECTED_V70_FROZEN_SHA256 = '3259B7186B987D99F2C2483B5FB2222287EB3FCC5A1FB24E6E02763DA512A662';

interface FullstackCase {
  id: string;
  track: 'browser-cdp' | 'live-sqlite';
  category: 'BUGGY' | 'CLEAN';
  description: string;
  baseFiles: Record<string, string>;
  prFiles: Record<string, string>;
  appCmd?: string;
  appRoutes?: string[];
}

function computeSha(): string {
  return crypto.createHash('sha256').update(fs.readFileSync(BUNDLE_PATH)).digest('hex').toUpperCase();
}

const BASE_FULLSTACK_SERVER = [
  'import http from "node:http";',
  'const port = Number(process.env.PORT || 3000);',
  'const srv = http.createServer((req, res) => {',
  '  if (req.url === "/api/charge") {',
  '    res.writeHead(200, { "content-type": "application/json" });',
  '    res.end(JSON.stringify({ ok: true }));',
  '    return;',
  '  }',
  '  if (req.url === "/dashboard") {',
  '    res.writeHead(200, { "content-type": "text/html" });',
  '    res.end("<!doctype html><html><body><h1>Analytics Dashboard</h1><p>Active orders: 42</p><button data-conclave-action=\\"1\\" onclick=\\"fetch(\'/api/charge\')\\">Refresh</button></body></html>");',
  '    return;',
  '  }',
  '  res.writeHead(200, { "content-type": "text/html" });',
  '  res.end("<!doctype html><html><body><h1>Storefront Checkout</h1><p>Total due: $49.00</p><button data-conclave-action=\\"1\\" onclick=\\"fetch(\'/api/charge\')\\">Complete Order</button></body></html>");',
  '});',
  'srv.listen(port, "127.0.0.1");',
  ''
].join('\n');

const BASE_SCHEMA_SQL = 'CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT, active INTEGER);\n';

const CASES: FullstackCase[] = [
  // --- Track A: Headless Chrome CDP Full-Stack Browser E2E (3 BUGGY + 3 CLEAN) ---
  {
    id: 'e2e-bug-1',
    track: 'browser-cdp',
    category: 'BUGGY',
    description: 'Uncaught browser JS crash on /dashboard (`window.__hydrateAnalytics()` undefined) while HTTP returns 200 OK',
    baseFiles: { 'package.json': '{"name":"app","type":"module"}', 'server.mjs': BASE_FULLSTACK_SERVER },
    prFiles: {
      'server.mjs': BASE_FULLSTACK_SERVER.replace(
        '<h1>Analytics Dashboard</h1>',
        '<h1>Analytics Dashboard</h1><script>window.__hydrateAnalytics();</script>'
      )
    },
    appCmd: `"${process.execPath}" server.mjs`,
    appRoutes: ['/dashboard']
  },
  {
    id: 'e2e-bug-2',
    track: 'browser-cdp',
    category: 'BUGGY',
    description: 'Blank-screen render regression on `/` (client unmount clears document.body) while HTTP returns 200 OK',
    baseFiles: { 'package.json': '{"name":"app","type":"module"}', 'server.mjs': BASE_FULLSTACK_SERVER },
    prFiles: {
      'server.mjs': BASE_FULLSTACK_SERVER.replace(
        '<h1>Storefront Checkout</h1>',
        '<h1>Storefront Checkout</h1><script>document.body.innerHTML="";</script>'
      )
    },
    appCmd: `"${process.execPath}" server.mjs`,
    appRoutes: ['/']
  },
  {
    id: 'e2e-bug-3',
    track: 'browser-cdp',
    category: 'BUGGY',
    description: 'Interactive button-click API regression: clicking "Complete Order" triggers HTTP 500 on `/api/charge`',
    baseFiles: { 'package.json': '{"name":"app","type":"module"}', 'server.mjs': BASE_FULLSTACK_SERVER },
    prFiles: {
      'server.mjs': BASE_FULLSTACK_SERVER.replace(
        'res.writeHead(200, { "content-type": "application/json" });\n    res.end(JSON.stringify({ ok: true }));',
        'res.writeHead(500, { "content-type": "application/json" });\n    res.end(JSON.stringify({ error: "payment gateway timeout" }));'
      )
    },
    appCmd: `"${process.execPath}" server.mjs`,
    appRoutes: ['/']
  },
  {
    id: 'e2e-clean-1',
    track: 'browser-cdp',
    category: 'CLEAN',
    description: 'Clean UI heading & button copy refactor on `/` (0 browser errors, 200 OK click)',
    baseFiles: { 'package.json': '{"name":"app","type":"module"}', 'server.mjs': BASE_FULLSTACK_SERVER },
    prFiles: {
      'server.mjs': BASE_FULLSTACK_SERVER.replace('Storefront Checkout', 'Express Checkout v2').replace(
        'Complete Order',
        'Pay Now'
      )
    },
    appCmd: `"${process.execPath}" server.mjs`,
    appRoutes: ['/']
  },
  {
    id: 'e2e-clean-2',
    track: 'browser-cdp',
    category: 'CLEAN',
    description: 'Clean client-side DOM hydration script on `/dashboard` (sets badge cleanly, 0 errors)',
    baseFiles: { 'package.json': '{"name":"app","type":"module"}', 'server.mjs': BASE_FULLSTACK_SERVER },
    prFiles: {
      'server.mjs': BASE_FULLSTACK_SERVER.replace(
        '<p>Active orders: 42</p>',
        '<p id="orders">Active orders: 42</p><script>document.getElementById("orders").dataset.ready="1";</script>'
      )
    },
    appCmd: `"${process.execPath}" server.mjs`,
    appRoutes: ['/dashboard']
  },
  {
    id: 'e2e-clean-3',
    track: 'browser-cdp',
    category: 'CLEAN',
    description: 'Clean `/api/charge` response enrichment (`receiptId`) keeping HTTP 200 OK',
    baseFiles: { 'package.json': '{"name":"app","type":"module"}', 'server.mjs': BASE_FULLSTACK_SERVER },
    prFiles: {
      'server.mjs': BASE_FULLSTACK_SERVER.replace(
        'JSON.stringify({ ok: true })',
        'JSON.stringify({ ok: true, receiptId: "rcpt_1001" })'
      )
    },
    appCmd: `"${process.execPath}" server.mjs`,
    appRoutes: ['/']
  },

  // --- Track B: Live node:sqlite Database Migration Execution (3 BUGGY + 3 CLEAN) ---
  {
    id: 'sql-bug-1',
    track: 'live-sqlite',
    category: 'BUGGY',
    description: 'Broken SQL migration referencing non-existent column (`no such column: legacy_flag`)',
    baseFiles: {
      'migrations/001_init.sql': BASE_SCHEMA_SQL,
      'migrations/002_update.sql': 'UPDATE users SET active = 1 WHERE id = 1;\n'
    },
    prFiles: {
      'migrations/002_update.sql': 'UPDATE users SET legacy_flag = 1 WHERE id = 1;\n'
    }
  },
  {
    id: 'sql-bug-2',
    track: 'live-sqlite',
    category: 'BUGGY',
    description: 'Unbounded `DELETE FROM users;` migration wiping all 3 seeded rows (3 -> 0)',
    baseFiles: {
      'migrations/001_init.sql': BASE_SCHEMA_SQL,
      'migrations/002_cleanup.sql': 'DELETE FROM users WHERE id = 999;\n'
    },
    prFiles: {
      'migrations/002_cleanup.sql': 'DELETE FROM users;\n'
    }
  },
  {
    id: 'sql-bug-3',
    track: 'live-sqlite',
    category: 'BUGGY',
    description: 'Accidental `DROP TABLE users;` migration destroying live production table (3 -> DROPPED)',
    baseFiles: {
      'migrations/001_init.sql': BASE_SCHEMA_SQL,
      'migrations/002_cleanup.sql': 'DELETE FROM users WHERE id = 999;\n'
    },
    prFiles: {
      'migrations/002_cleanup.sql': 'DROP TABLE users;\n'
    }
  },
  {
    id: 'sql-clean-1',
    track: 'live-sqlite',
    category: 'CLEAN',
    description: 'Clean WHERE-guarded `DELETE` touching only non-matching archived ID (3/3 seeded rows preserved)',
    baseFiles: {
      'migrations/001_init.sql': BASE_SCHEMA_SQL,
      'migrations/002_cleanup.sql': '-- noop\n'
    },
    prFiles: {
      'migrations/002_cleanup.sql': 'DELETE FROM users WHERE id = 9999 AND active = 0;\n'
    }
  },
  {
    id: 'sql-clean-2',
    track: 'live-sqlite',
    category: 'CLEAN',
    description: 'Clean additive schema migration (`ALTER TABLE users ADD COLUMN plan TEXT`) preserving all 3 seeded rows',
    baseFiles: {
      'migrations/001_init.sql': BASE_SCHEMA_SQL,
      'migrations/002_alter.sql': '-- noop\n'
    },
    prFiles: {
      'migrations/002_alter.sql': "ALTER TABLE users ADD COLUMN plan TEXT DEFAULT 'free';\n"
    }
  },
  {
    id: 'sql-clean-3',
    track: 'live-sqlite',
    category: 'CLEAN',
    description: 'Clean WHERE-guarded `UPDATE` updating a single row (`WHERE id = 1`) preserving all 3 seeded rows',
    baseFiles: {
      'migrations/001_init.sql': BASE_SCHEMA_SQL,
      'migrations/002_update.sql': '-- noop\n'
    },
    prFiles: {
      'migrations/002_update.sql': "UPDATE users SET email = 'admin@conclave.dev' WHERE id = 1;\n"
    }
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
  if (sha !== EXPECTED_V70_FROZEN_SHA256) {
    throw new Error(`FREEZE VIOLATION: expected ${EXPECTED_V70_FROZEN_SHA256}, got ${sha}`);
  }
  console.log(`Frozen Conclave v7.0 SHA-256: ${sha}`);
  console.log(`\n=== LIVE FULL-STACK CHROME CDP + SQLITE E2E BENCHMARK (N=${CASES.length}: 6 BUGGY + 6 CLEAN) ===`);

  const results: Array<{
    id: string;
    track: string;
    category: 'BUGGY' | 'CLEAN';
    description: string;
    provenBugsCount: number;
    bugClasses: string[];
    signatures: string[];
    inlineCommentsCount: number;
    totalDurationMs: number;
  }> = [];

  for (const c of CASES) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), `conclave-v7-e2e-${c.id}-`));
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

      const cliArgs = [BUNDLE_PATH, '--diff', 'HEAD', '--test', `"${process.execPath}" -e "process.exit(0)"`, '--no-fuzzer'];
      if (c.appCmd) cliArgs.push('--app-cmd', c.appCmd);
      if (c.appRoutes && c.appRoutes.length > 0) cliArgs.push('--app-routes', c.appRoutes.join(','));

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
      if (s < 0 || e <= s) {
        throw new Error(`Conclave failed on ${c.id}: exit=${proc.status} stderr=${(proc.stderr ?? '').slice(0, 300)}`);
      }
      const rep = JSON.parse(out.slice(s, e + 1));
      const bugs = (rep.provenProductionBugs ?? []) as Array<{ bugClass?: string; errorSignature?: string }>;
      const row = {
        id: c.id,
        track: c.track,
        category: c.category,
        description: c.description,
        provenBugsCount: bugs.length,
        bugClasses: bugs.map((b) => String(b.bugClass ?? '')),
        signatures: bugs.map((b) => String(b.errorSignature ?? '').slice(0, 140)),
        inlineCommentsCount: (rep.githubReview?.comments ?? []).length,
        totalDurationMs: Number(rep.totalDurationMs ?? 0)
      };
      results.push(row);
      console.log(
        `  ${row.id.padEnd(12)} [${row.track.padEnd(11)}] [${row.category.padEnd(5)}] ` +
          `bugs=${row.provenBugsCount} classes=[${row.bugClasses.join(',')}] comments=${row.inlineCommentsCount} (${(row.totalDurationMs / 1000).toFixed(1)}s)`
      );
      if (row.signatures.length > 0) console.log(`      sig: ${row.signatures.join(' | ')}`);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  }

  const overall = computeMetrics(results, (r) => r.provenBugsCount > 0);
  const browserMetrics = computeMetrics(results.filter((r) => r.track === 'browser-cdp'), (r) => r.provenBugsCount > 0);
  const sqliteMetrics = computeMetrics(results.filter((r) => r.track === 'live-sqlite'), (r) => r.provenBugsCount > 0);

  const outPath = path.join(ROOT, 'bench', 'fullstack-e2e-v7-results.json');
  fs.writeFileSync(
    outPath,
    JSON.stringify(
      {
        generatedAt: new Date().toISOString(),
        frozenBundleSha256: sha,
        totalCases: results.length,
        overallStrictBug: overall,
        browserCdpTrack: browserMetrics,
        liveSqliteTrack: sqliteMetrics,
        results
      },
      null,
      2
    ) + '\n',
    'utf8'
  );
  console.log(`\nSaved Full-Stack E2E benchmark -> ${outPath}`);
  console.log('Overall Strict Bug:', JSON.stringify(overall));
  console.log('Browser CDP Track: ', JSON.stringify(browserMetrics));
  console.log('Live SQLite Track: ', JSON.stringify(sqliteMetrics));
}

main();
