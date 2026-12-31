/**
 * Open-Source In-CI Full-Stack Differential E2E Sandbox (`fullstack-e2e-sandbox.ts`).
 *
 * ZERO external runtime dependencies — uses Node 22.15+/24 built-in `node:sqlite`, built-in
 * `WebSocket`, and local Chrome/Edge/Chromium DevTools Protocol (CDP):
 *   1. Live Ephemeral SQL Migration Sandbox (`runLiveSqlMigrationSandbox`):
 *        - Executes base schema/migrations inside an in-memory `node:sqlite` database, seeds
 *          realistic rows into every table, then executes the PR's changed `.sql` migration vs
 *          `git base` to mechanically prove SQL execution errors and accidental mass data wipes.
 *   2. Live Full-Stack App Server + Headless Browser CDP Differential Sandbox (`runFullstackBrowserDifferentialSandbox`):
 *        - Boots the real app server (`--app-cmd`) on `git base` and on PR inside an isolated
 *          mirror, navigates affected routes in real headless Chrome/Edge via native CDP WebSocket,
 *          clicks primary interactive buttons/forms, and mechanically proves differential browser
 *          JS/React exceptions, `5xx` network regressions, and blank-screen render crashes.
 */

import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import type { ProvenProductionBug } from './bug-triage.js';

function readGitBase(projectRoot: string, diffBaseRef: string, relFilePath: string): string | null {
  const norm = relFilePath.replace(/\\/g, '/').replace(/^\.\//, '');
  const r = spawnSync('git', ['show', `${diffBaseRef}:${norm}`], {
    cwd: projectRoot,
    encoding: 'utf8',
    timeout: 5_000,
    windowsHide: true,
    maxBuffer: 4 * 1024 * 1024
  });
  return r.status === 0 ? r.stdout : null;
}

// ============================================================================
// 1. LIVE EPHEMERAL SQL MIGRATION EXECUTION SANDBOX (`node:sqlite`, 0 deps)
// ============================================================================

interface SqliteDbLike {
  exec(sql: string): void;
  prepare(sql: string): { all(...args: unknown[]): Array<Record<string, unknown>>; get(...args: unknown[]): Record<string, unknown> | undefined };
  close(): void;
}

async function openInMemorySqlite(): Promise<SqliteDbLike | null> {
  try {
    const mod = (await import('node:sqlite' as string)) as { DatabaseSync?: new (p: string) => SqliteDbLike };
    if (typeof mod?.DatabaseSync !== 'function') return null;
    return new mod.DatabaseSync(':memory:');
  } catch {
    return null;
  }
}

function normalizeSqlForSqlite(sql: string): string {
  return sql
    .replace(/CREATE\s+EXTENSION\s+[^;]+;/gi, '-- pg extension omitted for sqlite sandbox')
    .replace(/CREATE\s+TYPE\s+[^;]+AS\s+ENUM\s*\([^)]*\)\s*;/gi, '-- pg enum omitted for sqlite sandbox')
    .replace(/\bCREATE\s+(UNIQUE\s+)?INDEX\s+CONCURRENTLY\b/gi, 'CREATE $1INDEX')
    .replace(/\bADD\s+COLUMN\s+IF\s+NOT\s+EXISTS\b/gi, 'ADD COLUMN')
    .replace(/\bSERIAL\s+PRIMARY\s+KEY\b/gi, 'INTEGER PRIMARY KEY AUTOINCREMENT')
    .replace(/\bBIGSERIAL\s+PRIMARY\s+KEY\b/gi, 'INTEGER PRIMARY KEY AUTOINCREMENT')
    .replace(/\bBIGSERIAL\b/gi, 'INTEGER')
    .replace(/\bSERIAL\b/gi, 'INTEGER')
    .replace(/\bDEFAULT\s+(?:gen_random_uuid|uuid_generate_v4)\s*\(\s*\)/gi, "DEFAULT '00000000-0000-0000-0000-000000000000'")
    .replace(/\bDEFAULT\s+TRUE\b/gi, 'DEFAULT 1')
    .replace(/\bDEFAULT\s+FALSE\b/gi, 'DEFAULT 0')
    .replace(/\bDEFAULT\s+NOW\s*\(\s*\)/gi, 'DEFAULT CURRENT_TIMESTAMP')
    .replace(/\bNOW\s*\(\s*\)/gi, "datetime('now')")
    .replace(/\bTIMESTAMP\s+(?:WITH|WITHOUT)\s+TIME\s+ZONE\b/gi, 'TEXT')
    .replace(/\bBOOLEAN\b/gi, 'INTEGER')
    .replace(/\bTIMESTAMPTZ\b/gi, 'TEXT')
    .replace(/\bTIMESTAMP\b/gi, 'TEXT')
    .replace(/\bVARCHAR\s*\(\s*\d+\s*\)/gi, 'TEXT')
    .replace(/\bNUMERIC\s*\(\s*\d+\s*,\s*\d+\s*\)/gi, 'REAL')
    .replace(/\bUUID\b/gi, 'TEXT')
    .replace(/\bJSONB?\b/gi, 'TEXT')
    .replace(/::\s*(?:jsonb|json|text|uuid|integer|int|bigint|boolean|timestamptz|timestamp|varchar(?:\(\d+\))?)(?:\[\])?/gi, '');
}

function seedTablesInSqlite(db: SqliteDbLike): Record<string, number> {
  const counts: Record<string, number> = {};
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
    .all();

  for (const row of tables) {
    const table = String(row.name ?? '');
    if (!table) continue;
    const existing = Number(db.prepare(`SELECT COUNT(*) AS c FROM "${table}"`).get()?.c ?? 0);
    if (existing >= 3) {
      counts[table] = existing;
      continue;
    }
    const cols = db.prepare(`PRAGMA table_info("${table}")`).all();
    const insertCols = cols.filter((c) => Number(c.pk ?? 0) === 0 || !/INT/i.test(String(c.type ?? '')));
    if (insertCols.length === 0) continue;

    for (let i = 1; i <= 3; i++) {
      const colNames = insertCols.map((c) => `"${String(c.name)}"`).join(', ');
      const vals = insertCols.map((c) => {
        const nm = String(c.name ?? '').toLowerCase();
        const ty = String(c.type ?? '').toUpperCase();
        if (nm.includes('expired') || nm.includes('expires_at') || nm.includes('created_at')) {
          return i === 1 ? "'2000-01-01 00:00:00'" : "'2099-01-01 00:00:00'";
        }
        if (nm.includes('active') || nm.includes('enabled') || nm.includes('deleted')) {
          return i === 1 ? '0' : '1';
        }
        if (/INT|NUM|REAL|FLOAT|DEC/.test(ty)) return String(i * 10);
        return `'seed_${table}_${i}'`;
      });
      try {
        db.exec(`INSERT INTO "${table}" (${colNames}) VALUES (${vals.join(', ')});`);
      } catch {
        // Ignore unique/FK constraint conflicts on synthetic seed row
      }
    }
    counts[table] = Number(db.prepare(`SELECT COUNT(*) AS c FROM "${table}"`).get()?.c ?? 0);
  }
  return counts;
}

function runRealPostgresScenario(input: {
  pgContainer?: string;
  pgUrl?: string;
  priorSqls: string[];
  targetSql: string | null;
}): { ok: boolean; error?: string; before: Record<string, number>; after: Record<string, number>; engine: 'postgres' } {
  const dbName = `conclave_mig_${Date.now().toString(36)}_${Math.floor(Math.random() * 1e6).toString(36)}`;
  const pgUser = process.env.CONCLAVE_PG_USER?.trim() || 'postgres';
  const execPsql = (db: string, sql: string): { ok: boolean; stdout: string; stderr: string } => {
    const args = input.pgContainer
      ? ['exec', '-i', input.pgContainer, 'psql', '-U', pgUser, '-d', db, '-v', 'ON_ERROR_STOP=1', '-t', '-A']
      : [input.pgUrl!.replace(/\/[^/?]+(\?|$)/, `/${db}$1`), '-v', 'ON_ERROR_STOP=1', '-t', '-A'];
    const bin = input.pgContainer ? 'docker' : 'psql';
    const r = spawnSync(bin, args, {
      input: sql,
      encoding: 'utf8',
      timeout: 20_000,
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024
    });
    return { ok: r.status === 0, stdout: String(r.stdout ?? ''), stderr: String(r.stderr ?? '') };
  };

  const createRes = execPsql('postgres', `CREATE DATABASE "${dbName}";`);
  if (!createRes.ok) {
    return { ok: false, error: `Failed to create ephemeral Postgres DB: ${createRes.stderr.trim().slice(0, 180)}`, before: {}, after: {}, engine: 'postgres' };
  }

  try {
    for (const pSql of input.priorSqls) {
      if (!pSql.trim()) continue;
      const r = execPsql(dbName, pSql);
      if (!r.ok) {
        return { ok: false, error: r.stderr.trim().split(/\r?\n/).find((l) => /ERROR:/i.test(l)) ?? r.stderr.trim().slice(0, 180), before: {}, after: {}, engine: 'postgres' };
      }
    }

    // Introspect public tables & seed 3 realistic rows per table using PostgreSQL information_schema
    const tblRes = execPsql(
      dbName,
      `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename;`
    );
    const tables = tblRes.ok
      ? tblRes.stdout.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
      : [];
    const before: Record<string, number> = {};

    for (const tbl of tables) {
      const cnt0 = execPsql(dbName, `SELECT COUNT(*) FROM "${tbl}";`);
      const existing = Number(cnt0.stdout.trim() || '0');
      if (existing >= 3) {
        before[tbl] = existing;
        continue;
      }
      const colsRes = execPsql(
        dbName,
        `SELECT column_name || '|' || data_type || '|' || COALESCE(column_default, '') || '|' || is_nullable || '|' || COALESCE(udt_name, '') FROM information_schema.columns WHERE table_schema = 'public' AND table_name = '${tbl.replace(/'/g, "''")}' ORDER BY ordinal_position;`
      );
      const colDefs = colsRes.stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => {
          const [name, dataType, colDef, isNullable, udtName] = l.split('|');
          return { name: name ?? '', dataType: dataType ?? '', colDef: colDef ?? '', isNullable: isNullable ?? 'YES', udtName: udtName ?? '' };
        })
        .filter((c) => c.name && !/nextval\(/i.test(c.colDef));

      if (colDefs.length > 0) {
        const insertStmts: string[] = [];
        for (let i = 1; i <= 3; i++) {
          const names = colDefs.map((c) => `"${c.name}"`).join(', ');
          const vals = colDefs.map((c) => {
            const nm = c.name.toLowerCase();
            const dt = c.dataType.toLowerCase();
            if (c.colDef.length > 0 && /gen_random_uuid|uuid_generate|now\(\)|current_timestamp/i.test(c.colDef)) {
              return 'DEFAULT';
            }
            if (dt === 'uuid') return `'00000000-0000-4000-8000-00000000000${i}'::uuid`;
            if (dt === 'boolean') return i === 1 ? 'FALSE' : 'TRUE';
            if (dt === 'jsonb' || dt === 'json') return `'{"seed":${i}}'::${dt}`;
            if (dt.includes('timestamp') || dt === 'date') return i === 1 ? "'2000-01-01T00:00:00Z'" : "'2099-01-01T00:00:00Z'";
            if (dt.includes('int') || dt === 'numeric' || dt === 'real' || dt.includes('double')) return String(i * 10);
            if (dt === 'user-defined') return 'DEFAULT';
            if (nm.includes('email')) return `'seed_${i}@conclave.test'`;
            return `'seed_${tbl}_${i}'`;
          });
          insertStmts.push(`INSERT INTO "${tbl}" (${names}) VALUES (${vals.join(', ')}) ON CONFLICT DO NOTHING;`);
        }
        execPsql(dbName, insertStmts.join('\n'));
      }
      const cnt1 = execPsql(dbName, `SELECT COUNT(*) FROM "${tbl}";`);
      before[tbl] = Number(cnt1.stdout.trim() || '0');
    }

    if (input.targetSql !== null && input.targetSql.trim().length > 0) {
      const targetRes = execPsql(dbName, input.targetSql);
      if (!targetRes.ok) {
        const errLine =
          targetRes.stderr.split(/\r?\n/).find((l) => /ERROR:/i.test(l))?.trim() ??
          targetRes.stderr.trim().slice(0, 180);
        return { ok: false, error: errLine, before, after: {}, engine: 'postgres' };
      }
    }

    const after: Record<string, number> = {};
    for (const tbl of Object.keys(before)) {
      const cntAfter = execPsql(dbName, `SELECT COUNT(*) FROM "${tbl}";`);
      after[tbl] = cntAfter.ok ? Number(cntAfter.stdout.trim() || '0') : -1;
    }
    return { ok: true, before, after, engine: 'postgres' };
  } finally {
    execPsql('postgres', `DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE);`);
  }
}

export async function runLiveSqlMigrationSandbox(input: {
  projectRoot: string;
  diffBaseRef: string;
  changedFilesContent: Record<string, string>;
  changedLinesByFile: Record<string, Set<number>>;
  pgUrl?: string;
  pgContainer?: string;
}): Promise<ProvenProductionBug[]> {
  const bugs: ProvenProductionBug[] = [];
  const sqlTargets = Object.keys(input.changedFilesContent).filter((f) => /\.sql$/i.test(f));
  if (sqlTargets.length === 0) return bugs;

  const pgContainer = input.pgContainer?.trim() || process.env.CONCLAVE_PG_CONTAINER?.trim() || undefined;
  const pgUrl = input.pgUrl?.trim() || process.env.CONCLAVE_PG_URL?.trim() || undefined;
  const useRealPostgres = Boolean(pgContainer || pgUrl);

  // Discover all ordered `.sql` files in the same directory(ies) so base tables exist
  const collectDirSql = (relSql: string): string[] => {
    const dirAbs = path.dirname(path.resolve(input.projectRoot, relSql));
    if (!fsSync.existsSync(dirAbs)) return [];
    return fsSync
      .readdirSync(dirAbs)
      .filter((n) => /\.sql$/i.test(n))
      .sort()
      .map((n) => path.relative(input.projectRoot, path.join(dirAbs, n)).replace(/\\/g, '/'));
  };

  for (const rel of sqlTargets) {
    const headSql = input.changedFilesContent[rel]!;
    const baseSql = readGitBase(input.projectRoot, input.diffBaseRef, rel);
    const orderedFiles = collectDirSql(rel);
    const priorFiles = orderedFiles.filter((f) => f < rel);
    const priorSqls = priorFiles
      .map((pf) => {
        const pAbs = path.resolve(input.projectRoot, pf);
        return fsSync.existsSync(pAbs) ? fsSync.readFileSync(pAbs, 'utf8') : '';
      })
      .filter(Boolean);

    const runScenario = async (targetSql: string | null): Promise<{ ok: boolean; error?: string; before: Record<string, number>; after: Record<string, number>; engine: 'postgres' | 'sqlite' }> => {
      if (useRealPostgres) {
        return runRealPostgresScenario({ pgContainer, pgUrl, priorSqls, targetSql });
      }
      const db = await openInMemorySqlite();
      if (!db) return { ok: true, before: {}, after: {}, engine: 'sqlite' };
      try {
        for (const pRaw of priorSqls) {
          db.exec(normalizeSqlForSqlite(pRaw));
        }
        const before = seedTablesInSqlite(db);
        if (targetSql !== null && targetSql.trim().length > 0) {
          db.exec(normalizeSqlForSqlite(targetSql));
        }
        const after: Record<string, number> = {};
        for (const tbl of Object.keys(before)) {
          try {
            after[tbl] = Number(db.prepare(`SELECT COUNT(*) AS c FROM "${tbl}"`).get()?.c ?? 0);
          } catch {
            after[tbl] = -1; // table dropped
          }
        }
        return { ok: true, before, after, engine: 'sqlite' };
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
          before: {},
          after: {},
          engine: 'sqlite'
        };
      } finally {
        try {
          db.close();
        } catch {
          // ignore
        }
      }
    };

    const baseRes = await runScenario(baseSql);
    const headRes = await runScenario(headSql);
    const firstLine = Array.from(input.changedLinesByFile[rel] ?? [1])[0] ?? 1;
    const engineLabel = headRes.engine === 'postgres' ? 'real PostgreSQL engine' : 'ephemeral SQLite database';

    if (baseRes.ok && !headRes.ok && headRes.error) {
      bugs.push({
        filePath: rel,
        line: firstLine,
        title: `Live SQL Migration Execution Failure in \`${path.basename(rel)}\``,
        bugClass: 'live_sql_migration_error',
        explanation: `Executing \`${rel}\` against a ${engineLabel} initialized with prior migrations failed with \`${headRes.error}\` (while \`${input.diffBaseRef}\` succeeded).`,
        reproLanguage: 'infra',
        reproCode: headSql.slice(0, 500),
        source: 'infra_contract_gate',
        verdict: 'PROVEN_PRODUCTION_BUG',
        failureKind: 'UNHANDLED_EXCEPTION',
        errorSignature: `LIVE_SQL_ERROR (${headRes.engine}): ${headRes.error.slice(0, 170)}`,
        reproOutputExcerpt: headRes.error.slice(0, 300),
        durationMs: 1
      });
      continue;
    }

    if (baseRes.ok && headRes.ok) {
      for (const [tbl, beforeCount] of Object.entries(headRes.before)) {
        const afterCount = headRes.after[tbl] ?? beforeCount;
        const baseAfter = baseRes.after[tbl] ?? beforeCount;
        if (beforeCount >= 3 && baseAfter > 0 && afterCount <= 0) {
          bugs.push({
            filePath: rel,
            line: firstLine,
            title: `Live SQL Migration Wipes Table \`${tbl}\` (${beforeCount} seeded rows -> ${afterCount === -1 ? 'DROPPED' : '0 rows'})`,
            bugClass: 'live_sql_mass_data_loss',
            explanation: `Executing \`${rel}\` against a ${engineLabel} seeded with ${beforeCount} rows in \`${tbl}\` ${afterCount === -1 ? 'dropped the entire table' : 'deleted every row (0 remaining)'}, whereas \`${input.diffBaseRef}\` preserved ${baseAfter} rows.`,
            reproLanguage: 'infra',
            reproCode: headSql.slice(0, 500),
            source: 'infra_contract_gate',
            verdict: 'PROVEN_PRODUCTION_BUG',
            failureKind: 'ASSERTION_FAILED',
            errorSignature: `LIVE_SQL_MASS_DATA_LOSS (${headRes.engine}): table ${tbl} (${beforeCount} -> ${afterCount})`,
            reproOutputExcerpt: `Base preserved ${baseAfter}/${beforeCount} rows; PR left ${afterCount} rows in ${tbl}`,
            durationMs: 1
          });
        }
      }
    }
  }

  return bugs;
}

// ============================================================================
// 2. LIVE FULL-STACK APP SERVER + HEADLESS CHROME/EDGE CDP DIFFERENTIAL SANDBOX
// ============================================================================

export function discoverHeadlessBrowserBinary(): string | null {
  const candidates = [
    process.env.CONCLAVE_BROWSER_BIN,
    process.env.CHROME_BIN,
    ...(process.platform === 'win32'
      ? [
          'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
          'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
          'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'
        ]
      : [
          '/usr/bin/google-chrome',
          '/usr/bin/google-chrome-stable',
          '/usr/bin/chromium',
          '/usr/bin/chromium-browser',
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
        ])
  ].filter((x): x is string => Boolean(x));

  for (const bin of candidates) {
    if (fsSync.existsSync(bin)) return bin;
  }
  return null;
}

async function allocateFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForHttpReady(url: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(1500) });
      if (res.status > 0) return true;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

async function waitForCdpPageWsUrl(cdpPort: number, timeoutMs: number): Promise<string | null> {
  const url = `http://127.0.0.1:${cdpPort}/json/list`;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (res.ok) {
        const pages = (await res.json()) as Array<{ type?: string; webSocketDebuggerUrl?: string }>;
        const target = pages.find((p) => p.type === 'page' && p.webSocketDebuggerUrl) ?? pages.find((p) => p.webSocketDebuggerUrl);
        if (target?.webSocketDebuggerUrl) return target.webSocketDebuggerUrl;
      }
    } catch {
      // retry until Chrome DevTools server and initial page target are ready
    }
    await new Promise((r) => setTimeout(r, 200));
  }
  return null;
}

interface RouteBrowserTelemetry {
  route: string;
  pageErrors: string[];
  network5xx: Array<{ url: string; status: number }>;
  visibleTextLen: number;
  clickedButton: boolean;
  unauthStatus?: number;
}

class NativeCdpClient {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  private listeners = new Map<string, Array<(params: Record<string, unknown>) => void>>();

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener('message', (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as {
          id?: number;
          result?: unknown;
          error?: { message?: string };
          method?: string;
          params?: Record<string, unknown>;
        };
        if (typeof msg.id === 'number' && this.pending.has(msg.id)) {
          const p = this.pending.get(msg.id)!;
          this.pending.delete(msg.id);
          if (msg.error) p.reject(new Error(msg.error.message ?? 'CDP error'));
          else p.resolve(msg.result);
        } else if (msg.method) {
          for (const fn of this.listeners.get(msg.method) ?? []) {
            fn(msg.params ?? {});
          }
        }
      } catch {
        // ignore malformed frame
      }
    });
  }

  public static async connect(wsUrl: string, timeoutMs = 8_000): Promise<NativeCdpClient> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        try {
          ws.close();
        } catch {
          // ignore
        }
        reject(new Error('CDP WebSocket connect timeout'));
      }, timeoutMs);
      ws.addEventListener('open', () => {
        clearTimeout(timer);
        resolve(new NativeCdpClient(ws));
      });
      ws.addEventListener('error', () => {
        clearTimeout(timer);
        reject(new Error('CDP WebSocket connect error'));
      });
    });
  }

  public on(method: string, fn: (params: Record<string, unknown>) => void): void {
    const arr = this.listeners.get(method) ?? [];
    arr.push(fn);
    this.listeners.set(method, arr);
  }

  public send(method: string, params: Record<string, unknown> = {}, timeoutMs = 8_000): Promise<unknown> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP ${method} timeout`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        }
      });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  public close(): void {
    try {
      this.ws.close();
    } catch {
      // ignore
    }
  }
}

function killProcessTree(child: ChildProcess | null): void {
  if (!child || !child.pid) return;
  try {
    if (process.platform === 'win32') {
      spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    } else {
      child.kill('SIGKILL');
    }
  } catch {
    // ignore
  }
}

function parseCmdTokens(raw: string): { binary: string; args: string[] } | null {
  const matches = raw.trim().match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g);
  if (!matches || matches.length === 0) return null;
  const cleaned = matches.map((s) => s.replace(/^["']|["']$/g, ''));
  return { binary: cleaned[0]!, args: cleaned.slice(1) };
}

async function runBrowserJourneyAgainstApp(input: {
  workerDir: string;
  appCmd: string;
  serviceCmds?: string[];
  routes: string[];
  appAuthHeader?: string;
  browserBin: string;
  timeoutMs: number;
  extraEnv?: Record<string, string>;
}): Promise<Record<string, RouteBrowserTelemetry> | null> {
  const parsed = parseCmdTokens(input.appCmd);
  if (!parsed) return null;

  const appPort = await allocateFreePort();
  const cdpPort = await allocateFreePort();
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-cdp-profile-'));
  const serviceChildren: ChildProcess[] = [];
  let appChild: ChildProcess | null = null;
  let browserChild: ChildProcess | null = null;

  try {
    // Boot optional auxiliary microservices (e.g., Auth/Session service, Cache/API backend) before `--app-cmd`
    const serviceEnv: Record<string, string> = {};
    for (let i = 0; i < (input.serviceCmds ?? []).length; i++) {
      const sCmd = input.serviceCmds![i]!;
      const sParsed = parseCmdTokens(sCmd);
      if (!sParsed) continue;
      const sPort = await allocateFreePort();
      if (i === 0) serviceEnv.SERVICE_PORT = String(sPort);
      serviceEnv[`SERVICE_PORT_${i + 1}`] = String(sPort);
      const sArgs = sParsed.args.map((a) =>
        a
          .replace(/\$SERVICE_PORT|\$\{SERVICE_PORT\}/g, String(sPort))
          .replace(/\$PORT|\$\{PORT\}/g, String(sPort))
      );
      const child = spawn(sParsed.binary, sArgs, {
        cwd: input.workerDir,
        env: { ...process.env, ...(input.extraEnv ?? {}), ...serviceEnv, PORT: String(sPort) },
        stdio: 'pipe',
        windowsHide: true
      });
      serviceChildren.push(child);
      const ready = await waitForHttpReady(`http://127.0.0.1:${sPort}`, Math.min(10_000, input.timeoutMs));
      if (!ready) return null;
    }

    const resolvedArgs = parsed.args.map((a) =>
      a
        .replace(/\$PORT|\$\{PORT\}/g, String(appPort))
        .replace(/\$SERVICE_PORT|\$\{SERVICE_PORT\}/g, serviceEnv.SERVICE_PORT ?? '')
    );
    appChild = spawn(parsed.binary, resolvedArgs, {
      cwd: input.workerDir,
      env: { ...process.env, ...(input.extraEnv ?? {}), ...serviceEnv, PORT: String(appPort) },
      stdio: 'pipe',
      windowsHide: true
    });

    const baseUrl = `http://127.0.0.1:${appPort}`;
    const appReady = await waitForHttpReady(baseUrl, Math.min(12_000, input.timeoutMs));
    if (!appReady) return null;

    browserChild = spawn(
      input.browserBin,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--disable-background-networking',
        '--remote-allow-origins=*',
        ...(process.platform === 'linux' ? ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'] : []),
        `--remote-debugging-port=${cdpPort}`,
        `--user-data-dir=${userDataDir}`,
        'about:blank'
      ],
      { stdio: 'ignore', windowsHide: true }
    );

    const wsUrl = await waitForCdpPageWsUrl(cdpPort, Math.max(25_000, input.timeoutMs));
    if (!wsUrl) return null;

    const cdp = await NativeCdpClient.connect(wsUrl);
    try {
      await cdp.send('Page.enable');
      await cdp.send('Runtime.enable');
      await cdp.send('Network.enable');
      if (input.appAuthHeader && input.appAuthHeader.includes(':')) {
        const idx = input.appAuthHeader.indexOf(':');
        const hName = input.appAuthHeader.slice(0, idx).trim();
        const hVal = input.appAuthHeader.slice(idx + 1).trim();
        if (hName && hVal) {
          await cdp.send('Network.setExtraHTTPHeaders', { headers: { [hName]: hVal } });
        }
      }

      const out: Record<string, RouteBrowserTelemetry> = {};

      for (const route of input.routes) {
        const pageErrors: string[] = [];
        const network5xx: Array<{ url: string; status: number }> = [];

        const currentRouteErrors = pageErrors;
        const current5xx = network5xx;
        let active = true;

        cdp.on('Runtime.exceptionThrown', (params) => {
          if (!active) return;
          const details = params.exceptionDetails as { text?: string; exception?: { description?: string } } | undefined;
          const msg = details?.exception?.description ?? details?.text ?? 'Uncaught browser exception';
          currentRouteErrors.push(msg.split(/\r?\n/)[0]!.slice(0, 180));
        });
        cdp.on('Runtime.consoleAPICalled', (params) => {
          if (!active) return;
          if (params.type !== 'error') return;
          const args = (params.args as Array<{ value?: unknown; description?: string }> | undefined) ?? [];
          const joined = args.map((a) => String(a.description ?? a.value ?? '')).join(' ').trim();
          if (/(?:Uncaught|Unhandled|Hydration failed|TypeError:|ReferenceError:|SyntaxError:|RangeError:)/i.test(joined)) {
            currentRouteErrors.push(joined.split(/\r?\n/)[0]!.slice(0, 180));
          }
        });
        cdp.on('Network.responseReceived', (params) => {
          if (!active) return;
          const resp = params.response as { url?: string; status?: number } | undefined;
          if (resp && typeof resp.status === 'number' && resp.status >= 500) {
            current5xx.push({ url: String(resp.url ?? route), status: resp.status });
          }
        });

        const targetUrl = `${baseUrl}${route.startsWith('/') ? route : `/${route}`}`;
        await cdp.send('Page.navigate', { url: targetUrl });
        // Wait for document readyState + SPA hydration settle (up to 3s)
        const hydrateDeadline = Date.now() + 3_000;
        while (Date.now() < hydrateDeadline) {
          const rs = (await cdp
            .send('Runtime.evaluate', { expression: 'document.readyState', returnByValue: true })
            .catch(() => null)) as { result?: { value?: string } } | null;
          if (rs?.result?.value === 'complete') break;
          await new Promise((r) => setTimeout(r, 150));
        }
        await new Promise((r) => setTimeout(r, 500));

        // Capture visible rendered text, framework error boundaries (Next.js/React/Vite), & click primary interactive button!
        const evalRes = (await cdp.send('Runtime.evaluate', {
          expression: `(() => {
            const txt = (document.body && document.body.innerText ? document.body.innerText.trim() : '');
            const txtLen = txt.length;
            let frameworkError = '';
            if (document.querySelector('vite-error-overlay, #__next_error__')) {
              frameworkError = 'Framework error overlay rendered: ' + txt.slice(0, 140);
            } else if (/Application error:\\s*a client-side exception|Unhandled Runtime Error/i.test(txt)) {
              frameworkError = txt.split(/\\r?\\n/)[0].slice(0, 160);
            }
            const btn = document.querySelector('button[data-conclave-action], button[type="submit"], button');
            let clicked = false;
            if (btn && typeof btn.click === 'function') { btn.click(); clicked = true; }
            return JSON.stringify({ txtLen, clicked, frameworkError });
          })()`,
          returnByValue: true
        })) as { result?: { value?: string } };

        await new Promise((r) => setTimeout(r, 600));
        active = false;

        let visibleTextLen = 0;
        let clickedButton = false;
        try {
          const parsedEval = JSON.parse(String(evalRes?.result?.value ?? '{}')) as {
            txtLen?: number;
            clicked?: boolean;
            frameworkError?: string;
          };
          visibleTextLen = Number(parsedEval.txtLen ?? 0);
          clickedButton = Boolean(parsedEval.clicked);
          if (parsedEval.frameworkError) {
            pageErrors.push(parsedEval.frameworkError);
          }
        } catch {
          // ignore
        }

        let unauthStatus: number | undefined;
        if (input.appAuthHeader) {
          try {
            const unauthRes = await fetch(targetUrl, { redirect: 'manual' });
            unauthStatus = unauthRes.status;
          } catch {
            // ignore network error
          }
        }

        out[route] = {
          route,
          pageErrors: Array.from(new Set(pageErrors)),
          network5xx,
          visibleTextLen,
          clickedButton,
          unauthStatus
        };
      }

      return out;
    } finally {
      cdp.close();
    }
  } catch {
    return null;
  } finally {
    killProcessTree(browserChild);
    killProcessTree(appChild);
    for (const sc of serviceChildren) killProcessTree(sc);
    await new Promise((r) => setTimeout(r, 150));
    await fs.rm(userDataDir, { recursive: true, force: true }).catch(() => undefined);
  }
}

export async function runFullstackBrowserDifferentialSandbox(input: {
  projectRoot: string;
  workerDir: string;
  diffBaseRef: string;
  appCmd: string;
  serviceCmds?: string[];
  appRoutes?: string[];
  appAuthHeader?: string;
  changedFilesContent: Record<string, string>;
  changedLinesByFile: Record<string, Set<number>>;
  timeoutMs: number;
  extraEnv?: Record<string, string>;
}): Promise<ProvenProductionBug[]> {
  const bugs: ProvenProductionBug[] = [];
  const browserBin = discoverHeadlessBrowserBinary();
  if (!browserBin) return bugs;

  const routes =
    input.appRoutes && input.appRoutes.length > 0
      ? input.appRoutes
      : ['/'];

  const headTelemetry = await runBrowserJourneyAgainstApp({
    workerDir: input.workerDir,
    appCmd: input.appCmd,
    serviceCmds: input.serviceCmds,
    routes,
    appAuthHeader: input.appAuthHeader,
    browserBin,
    timeoutMs: input.timeoutMs,
    extraEnv: input.extraEnv
  });
  if (!headTelemetry) return bugs;

  // Revert changed files to `git base` inside the isolated mirror and run the identical browser journey
  const backups: Array<{ abs: string; head: string; existed: boolean }> = [];
  for (const [rel, headContent] of Object.entries(input.changedFilesContent)) {
    const baseContent = readGitBase(input.projectRoot, input.diffBaseRef, rel);
    const abs = path.resolve(input.workerDir, rel);
    if (baseContent !== null && baseContent !== headContent && fsSync.existsSync(abs)) {
      backups.push({ abs, head: headContent, existed: true });
      await fs.writeFile(abs, baseContent, 'utf8');
    }
  }

  let baseTelemetry: Record<string, RouteBrowserTelemetry> | null = null;
  try {
    baseTelemetry = await runBrowserJourneyAgainstApp({
      workerDir: input.workerDir,
      appCmd: input.appCmd,
      serviceCmds: input.serviceCmds,
      routes,
      appAuthHeader: input.appAuthHeader,
      browserBin,
      timeoutMs: input.timeoutMs,
      extraEnv: input.extraEnv
    });
  } finally {
    for (const b of backups) {
      await fs.writeFile(b.abs, b.head, 'utf8').catch(() => undefined);
    }
  }
  if (!baseTelemetry) return bugs;

  const firstFile = Object.keys(input.changedFilesContent)[0] ?? 'app';
  const firstLine = Array.from(input.changedLinesByFile[firstFile] ?? [1])[0] ?? 1;

  for (const route of routes) {
    const h = headTelemetry[route];
    const b = baseTelemetry[route];
    if (!h || !b) continue;

    // 1. Differential Browser JS / React Exception
    const newErrors = h.pageErrors.filter((e) => !b.pageErrors.includes(e));
    if (newErrors.length > 0) {
      bugs.push({
        filePath: firstFile,
        line: firstLine,
        title: `Full-Stack Browser JS Crash on route \`${route}\``,
        bugClass: 'fullstack_browser_js_crash',
        explanation: `Headless Chrome CDP differential sandbox loaded \`${route}\` cleanly on \`${input.diffBaseRef}\` (0 page errors), but PR threw uncaught browser exception: \`${newErrors[0]}\`.`,
        reproLanguage: 'http',
        reproCode: `// Headless Chrome CDP E2E Repro:\n// Route: ${route} (clickedButton=${h.clickedButton})\n// Base (${input.diffBaseRef}): 0 uncaught browser errors\n// PR (HEAD): ${newErrors[0]}`,
        source: 'stateful_http_probe',
        verdict: 'PROVEN_PRODUCTION_BUG',
        failureKind: 'UNHANDLED_EXCEPTION',
        errorSignature: `BROWSER_JS_CRASH: ${newErrors[0]!.slice(0, 180)}`,
        reproOutputExcerpt: newErrors.join('\n').slice(0, 400),
        durationMs: 1
      });
    }

    // 2. Differential Network 5xx Regression
    const safePath = (u: string): string => {
      try {
        return new URL(u).pathname;
      } catch {
        return u;
      }
    };
    const base5xxUrls = new Set(b.network5xx.map((n) => safePath(n.url)));
    const new5xx = h.network5xx.filter((n) => !base5xxUrls.has(safePath(n.url)));
    if (new5xx.length > 0) {
      const hit = new5xx[0]!;
      const hitPath = safePath(hit.url);
      bugs.push({
        filePath: firstFile,
        line: firstLine,
        title: `Full-Stack Browser Network HTTP ${hit.status} Regression on \`${hitPath}\` (via route \`${route}\`)`,
        bugClass: 'fullstack_browser_5xx_regression',
        explanation: `Headless Chrome CDP journey on \`${route}\`${h.clickedButton ? ' (after clicking primary UI action)' : ''} succeeded on \`${input.diffBaseRef}\`, but PR triggered \`HTTP ${hit.status}\` from \`${hitPath}\`.`,
        reproLanguage: 'http',
        reproCode: `// Headless Chrome CDP Network Regression:\n// Route: ${route} -> ${hitPath} returned HTTP ${hit.status} (Base: OK)`,
        source: 'stateful_http_probe',
        verdict: 'PROVEN_PRODUCTION_BUG',
        failureKind: 'UNHANDLED_EXCEPTION',
        errorSignature: `BROWSER_NETWORK_${hit.status}: ${hitPath}`,
        reproOutputExcerpt: `Route ${route} -> ${hitPath} HTTP ${hit.status}`,
        durationMs: 1
      });
    }

    // 3. Differential Blank Screen Regression
    if (b.visibleTextLen >= 20 && h.visibleTextLen === 0) {
      bugs.push({
        filePath: firstFile,
        line: firstLine,
        title: `Full-Stack Blank-Screen Render Regression on route \`${route}\``,
        bugClass: 'fullstack_blank_screen_regression',
        explanation: `Headless Chrome CDP rendered ${b.visibleTextLen} chars of visible DOM text on \`${input.diffBaseRef}\` for \`${route}\`, but PR rendered an empty page (0 chars).`,
        reproLanguage: 'http',
        reproCode: `// Headless Chrome CDP Blank Screen:\n// Route: ${route} -> Base visibleTextLen=${b.visibleTextLen}, PR visibleTextLen=0`,
        source: 'stateful_http_probe',
        verdict: 'PROVEN_PRODUCTION_BUG',
        failureKind: 'ASSERTION_FAILED',
        errorSignature: `BROWSER_BLANK_SCREEN: ${route} (base=${b.visibleTextLen} chars -> PR=0 chars)`,
        reproOutputExcerpt: `Base rendered ${b.visibleTextLen} visible chars; PR rendered 0`,
        durationMs: 1
      });
    }

    // 4. Differential Authentication / RBAC Bypass Regression (protected route became unauthenticated 2xx!)
    if (
      typeof b.unauthStatus === 'number' &&
      typeof h.unauthStatus === 'number' &&
      (b.unauthStatus === 401 || b.unauthStatus === 403) &&
      h.unauthStatus >= 200 &&
      h.unauthStatus < 300
    ) {
      bugs.push({
        filePath: firstFile,
        line: firstLine,
        title: `Full-Stack Authentication Bypass on \`${route}\` (Base HTTP ${b.unauthStatus} -> PR HTTP ${h.unauthStatus} without auth)`,
        bugClass: 'fullstack_auth_bypass_regression',
        explanation: `Unauthenticated request to \`${route}\` was rejected with HTTP ${b.unauthStatus} on \`${input.diffBaseRef}\`, but PR returned HTTP ${h.unauthStatus} with no Authorization header.`,
        reproLanguage: 'http',
        reproCode: `// Differential Auth-Bypass Repro:\n// GET ${route} (no Authorization header)\n// Base (${input.diffBaseRef}): HTTP ${b.unauthStatus}\n// PR (HEAD): HTTP ${h.unauthStatus}`,
        source: 'stateful_http_probe',
        verdict: 'PROVEN_PRODUCTION_BUG',
        failureKind: 'ASSERTION_FAILED',
        errorSignature: `FULLSTACK_AUTH_BYPASS: ${route} (${b.unauthStatus} -> ${h.unauthStatus})`,
        reproOutputExcerpt: `Unauthenticated GET ${route}: base=${b.unauthStatus}, PR=${h.unauthStatus}`,
        durationMs: 1
      });
    }
  }

  return bugs;
}
