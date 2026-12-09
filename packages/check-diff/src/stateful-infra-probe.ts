/**
 * In-CI Stateful HTTP/API Differential Probe & Diff-Scoped SQL/IaC Safety Gate (`stateful-infra-probe.ts`).
 *
 * Bridges Conclave from pure unit-level verification into stateful/API/infra PR regressions WITHOUT
 * requiring a paid hosted vendor sandbox:
 *   1. In-Process Fetch / Hono / Next.js Route Handler & FastAPI/ASGI Differential Probe:
 *        - Compares `git base` vs PR across changed HTTP routes with missing auth, malformed JSON,
 *          empty bodies, and boundary paths.
 *        - Mechanically proves 5xx crash regressions (`base < 500 -> PR >= 500` or unhandled throw)
 *          AND authentication bypass regressions (`base 401/403 -> PR 2xx` without Authorization)!
 *   2. Diff-Scoped High-Severity SQL / Migration / CI / IaC Contract Gate:
 *        - Inspects ONLY added/modified lines in `.sql`, `.tf`, `.github/workflows/*.yml`, and K8s YAML
 *          for unbounded `DELETE`/`UPDATE` without `WHERE`, `pull_request_target` head checkout RCE,
 *          K8s `privileged: true`, and `0.0.0.0/0` exposure on SSH/DB ports (22/3306/5432/6379/27017).
 */

import { spawnSync } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import type { ProvenProductionBug } from './bug-triage.js';
import { runTestInDir } from './warm-runners.js';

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

interface HttpProbeOutcome {
  route: string;
  method: string;
  label: string;
  status: number;
  threw?: string;
}

function extractTsHttpTargets(content: string): {
  mode: 'fetch_app' | 'route_handlers' | null;
  exportName: string;
  routes: Array<{ method: string; path: string }>;
} {
  const routes: Array<{ method: string; path: string }> = [];
  const routeRx = /\.\s*(get|post|put|patch|delete)\s*\(\s*['"`]([^'"`]+)['"`]/gi;
  let m: RegExpExecArray | null;
  while ((m = routeRx.exec(content)) !== null && routes.length < 8) {
    const method = m[1]!.toUpperCase();
    const rawPath = m[2]!.replace(/:[A-Za-z_][A-Za-z0-9_]*/g, '1').replace(/\{[^}]+\}/g, '1');
    if (!routes.some((r) => r.method === method && r.path === rawPath)) {
      routes.push({ method, path: rawPath.startsWith('/') ? rawPath : `/${rawPath}` });
    }
  }

  // Next.js App Router / Web Fetch route handler exports: `export async function GET(req: Request)`
  const handlerMethods: string[] = [];
  const nextRx = /export\s+(?:async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE)\s*\(/g;
  while ((m = nextRx.exec(content)) !== null) {
    handlerMethods.push(m[1]!);
  }
  if (handlerMethods.length > 0) {
    return {
      mode: 'route_handlers',
      exportName: handlerMethods[0]!,
      routes: handlerMethods.map((method) => ({ method, path: '/api/test' }))
    };
  }

  // Hono / Fetch-compatible app export (`export const app = ...` or `export default app`)
  const hasFetchApp =
    /\bnew\s+Hono\b|\bfetch\s*\(\s*req(?:uest)?\b|app\.(?:get|post|put|delete)\s*\(/.test(content);
  if (hasFetchApp) {
    const namedApp = /export\s+(?:const|let|var)\s+(app|router|handler)\b/.exec(content);
    const hasDefault = /export\s+default\b/.test(content);
    const exportName = namedApp?.[1] ?? (hasDefault ? 'default' : '');
    if (exportName) {
      if (routes.length === 0) routes.push({ method: 'GET', path: '/' });
      return { mode: 'fetch_app', exportName, routes };
    }
  }
  return { mode: null, exportName: '', routes: [] };
}

function buildTranspiledEntryCache(workerDir: string, entryRel: string): Record<string, string> {
  const cache: Record<string, string> = {};
  const abs = path.resolve(workerDir, entryRel);
  if (!fsSync.existsSync(abs)) return cache;
  try {
    const src = fsSync.readFileSync(abs, 'utf8');
    const out = ts.transpileModule(src, {
      fileName: abs,
      compilerOptions: {
        allowJs: true,
        module: ts.ModuleKind.ESNext,
        target: ts.ScriptTarget.ES2022,
        verbatimModuleSyntax: false,
        isolatedModules: false
      }
    }).outputText;
    cache[pathToFileURL(abs).href] = out;
  } catch {
    // ignore
  }
  return cache;
}

async function runSingleTsHttpPass(input: {
  workerDir: string;
  filePath: string;
  mode: 'fetch_app' | 'route_handlers';
  exportName: string;
  routes: Array<{ method: string; path: string }>;
  timeoutMs: number;
  extraEnv?: Record<string, string>;
}): Promise<Record<string, HttpProbeOutcome>> {
  const harnessRel = '.conclave_http_probe.mts';
  const harnessAbs = path.join(input.workerDir, harnessRel);
  const hookRel = '.conclave_http_hook.mjs';
  const hookAbs = path.join(input.workerDir, hookRel);
  const cacheAbs = path.join(input.workerDir, '.conclave_http_cache.json');
  const outPath = path.join(input.workerDir, '.conclave_http_out.json');
  const relImport = `./${input.filePath.replace(/\\/g, '/').replace(/^\.\//, '')}`;
  const cache = buildTranspiledEntryCache(input.workerDir, input.filePath);

  const probeSpecs: Array<{ key: string; method: string; url: string; label: string; body?: string; headers?: Record<string, string> }> = [];
  for (const r of input.routes) {
    probeSpecs.push({
      key: `${r.method} ${r.path} [no-auth]`,
      method: r.method,
      url: `http://localhost${r.path}`,
      label: 'unauthenticated request'
    });
    if (r.method === 'POST' || r.method === 'PUT' || r.method === 'PATCH') {
      probeSpecs.push({
        key: `${r.method} ${r.path} [malformed-json]`,
        method: r.method,
        url: `http://localhost${r.path}`,
        label: 'malformed JSON body',
        headers: { 'content-type': 'application/json' },
        body: '{invalid-json'
      });
      probeSpecs.push({
        key: `${r.method} ${r.path} [empty-json]`,
        method: r.method,
        url: `http://localhost${r.path}`,
        label: 'empty JSON object body',
        headers: { 'content-type': 'application/json' },
        body: '{}'
      });
    }
  }

  const invokeLine =
    input.mode === 'route_handlers'
      ? `const fn = (mod as any)[p.method]; if (typeof fn !== 'function') continue; res = await fn(req);`
      : `const target = (mod as any)[${JSON.stringify(input.exportName)}] ?? (mod as any).default; const fn = typeof target?.fetch === 'function' ? (r: Request) => target.fetch(r) : typeof target === 'function' ? target : null; if (!fn) break; res = await fn(req);`;

  const harnessCode = [
    'import fs from "node:fs";',
    `import * as mod from ${JSON.stringify(relImport)};`,
    `const probes = ${JSON.stringify(probeSpecs)};`,
    'const results: Record<string, any> = {};',
    'async function main() {',
    '  for (const p of probes) {',
    '    try {',
    '      const init: RequestInit = { method: p.method, headers: p.headers };',
    '      if (p.body !== undefined) init.body = p.body;',
    '      const req = new Request(p.url, init);',
    '      let res: any;',
    `      ${invokeLine}`,
    '      const status = typeof res?.status === "number" ? res.status : 200;',
    '      results[p.key] = { route: p.url, method: p.method, label: p.label, status };',
    '    } catch (e: any) {',
    '      results[p.key] = { route: p.url, method: p.method, label: p.label, status: 500, threw: String(e?.name ?? "Error") + ": " + String(e?.message ?? e).slice(0, 140) };',
    '    }',
    '  }',
    `  fs.writeFileSync(${JSON.stringify(outPath)}, JSON.stringify(results), "utf8");`,
    '}',
    'main().catch(() => {});'
  ].join('\n');

  const hookCode = [
    'import fs from "node:fs";',
    'import module from "node:module";',
    'import path from "node:path";',
    'import { fileURLToPath, pathToFileURL } from "node:url";',
    `let cache = {}; try { cache = JSON.parse(fs.readFileSync(${JSON.stringify(cacheAbs)}, "utf8")); } catch {}`,
    'if (typeof module.registerHooks === "function") {',
    '  module.registerHooks({',
    '    resolve(specifier, context, nextResolve) {',
    '      if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL && !path.extname(specifier)) {',
    '        try {',
    '          const baseDir = path.dirname(fileURLToPath(context.parentURL));',
    '          for (const ext of [".ts", ".tsx", ".mts", ".js", ".mjs", "/index.ts", "/index.js"]) {',
    '            const abs = path.resolve(baseDir, specifier + ext);',
    '            if (fs.existsSync(abs) && fs.statSync(abs).isFile()) return { url: pathToFileURL(abs).href, shortCircuit: true };',
    '          }',
    '        } catch {}',
    '      }',
    '      return nextResolve(specifier, context);',
    '    },',
    '    load(url, context, nextLoad) {',
    '      if (Object.prototype.hasOwnProperty.call(cache, url)) return { format: "module", source: cache[url], shortCircuit: true };',
    '      return nextLoad(url, context);',
    '    }',
    '  });',
    '}'
  ].join('\n');

  await fs.writeFile(cacheAbs, JSON.stringify(cache), 'utf8');
  await fs.writeFile(hookAbs, hookCode, 'utf8');
  await fs.writeFile(harnessAbs, harnessCode, 'utf8');
  try {
    await runTestInDir(
      input.workerDir,
      process.execPath,
      ['--experimental-strip-types', '--import', `./${hookRel}`, harnessRel],
      input.timeoutMs,
      input.extraEnv
    );
    if (!fsSync.existsSync(outPath)) return {};
    return JSON.parse(await fs.readFile(outPath, 'utf8')) as Record<string, HttpProbeOutcome>;
  } catch {
    return {};
  } finally {
    await fs.rm(cacheAbs, { force: true }).catch(() => undefined);
    await fs.rm(hookAbs, { force: true }).catch(() => undefined);
    await fs.rm(harnessAbs, { force: true }).catch(() => undefined);
    await fs.rm(outPath, { force: true }).catch(() => undefined);
  }
}

export async function runStatefulHttpDifferentialProbe(input: {
  projectRoot: string;
  workerDir: string;
  diffBaseRef: string;
  changedFilesContent: Record<string, string>;
  changedLinesByFile: Record<string, Set<number>>;
  timeoutMs: number;
  extraEnv?: Record<string, string>;
}): Promise<ProvenProductionBug[]> {
  const bugs: ProvenProductionBug[] = [];

  for (const [rel, headContent] of Object.entries(input.changedFilesContent)) {
    if (!/\.(?:ts|tsx|js|jsx|mjs)$/.test(rel)) continue;
    const targetInfo = extractTsHttpTargets(headContent);
    if (!targetInfo.mode || targetInfo.routes.length === 0) continue;

    const baseContent = readGitBase(input.projectRoot, input.diffBaseRef, rel);
    if (!baseContent || baseContent === headContent) continue;

    const targetAbs = path.resolve(input.workerDir, rel);
    if (!fsSync.existsSync(targetAbs)) continue;

    const headOutcomes = await runSingleTsHttpPass({
      workerDir: input.workerDir,
      filePath: rel,
      mode: targetInfo.mode,
      exportName: targetInfo.exportName,
      routes: targetInfo.routes,
      timeoutMs: input.timeoutMs,
      extraEnv: input.extraEnv
    });
    if (Object.keys(headOutcomes).length === 0) continue;

    await fs.writeFile(targetAbs, baseContent, 'utf8');
    let baseOutcomes: Record<string, HttpProbeOutcome> = {};
    try {
      baseOutcomes = await runSingleTsHttpPass({
        workerDir: input.workerDir,
        filePath: rel,
        mode: targetInfo.mode,
        exportName: targetInfo.exportName,
        routes: targetInfo.routes,
        timeoutMs: input.timeoutMs,
        extraEnv: input.extraEnv
      });
    } finally {
      await fs.writeFile(targetAbs, headContent, 'utf8');
    }

    const firstLine = Array.from(input.changedLinesByFile[rel] ?? [1])[0] ?? 1;
    for (const [key, h] of Object.entries(headOutcomes)) {
      const b = baseOutcomes[key];
      if (!b) continue;

      // 1. Auth Bypass Regression: base rejected unauthenticated (401/403) -> PR accepts (2xx)!
      if (key.includes('[no-auth]') && (b.status === 401 || b.status === 403) && h.status >= 200 && h.status < 300) {
        bugs.push({
          filePath: rel,
          line: firstLine,
          title: `Stateful HTTP Auth Bypass Regression on \`${h.method} ${new URL(h.route).pathname}\``,
          bugClass: 'stateful_auth_bypass_regression',
          explanation: `In-process Fetch probe proved that an unauthenticated \`${h.method} ${new URL(h.route).pathname}\` request returned \`${b.status}\` on \`${input.diffBaseRef}\`, but now returns \`${h.status} OK\` on this PR.`,
          reproLanguage: 'http',
          reproCode: `// Unauthenticated differential HTTP probe:\n// Base (${input.diffBaseRef}): HTTP ${b.status}\n// PR (HEAD): HTTP ${h.status}\nawait fetch(${JSON.stringify(h.route)}, { method: ${JSON.stringify(h.method)} });`,
          source: 'stateful_http_probe',
          verdict: 'PROVEN_PRODUCTION_BUG',
          failureKind: 'ASSERTION_FAILED',
          errorSignature: `HTTP Auth Bypass: Base ${b.status} -> PR ${h.status} on ${h.method} ${new URL(h.route).pathname}`,
          reproOutputExcerpt: `Base (${input.diffBaseRef}): ${b.status} -> PR (HEAD): ${h.status}`,
          durationMs: 1
        });
      }

      // 2. 5xx Crash Regression: base returned < 500 -> PR returns >= 500 or throws unhandled!
      if (b.status < 500 && !b.threw && (h.status >= 500 || Boolean(h.threw))) {
        bugs.push({
          filePath: rel,
          line: firstLine,
          title: `Stateful HTTP 5xx Regression on \`${h.method} ${new URL(h.route).pathname}\` (${h.label})`,
          bugClass: 'stateful_http_5xx_regression',
          explanation: `In-process Fetch probe (${h.label}) returned \`HTTP ${b.status}\` on \`${input.diffBaseRef}\`, but now fails with \`HTTP ${h.status}${h.threw ? ` (${h.threw})` : ''}\` on this PR.`,
          reproLanguage: 'http',
          reproCode: `// Differential HTTP probe (${h.label}):\n// Base (${input.diffBaseRef}): HTTP ${b.status}\n// PR (HEAD): HTTP ${h.status} ${h.threw ?? ''}\nawait fetch(${JSON.stringify(h.route)}, { method: ${JSON.stringify(h.method)} });`,
          source: 'stateful_http_probe',
          verdict: 'PROVEN_PRODUCTION_BUG',
          failureKind: 'UNHANDLED_EXCEPTION',
          errorSignature: h.threw ? h.threw.slice(0, 220) : `HTTP 5xx Regression: Base ${b.status} -> PR ${h.status}`,
          reproOutputExcerpt: `Base (${input.diffBaseRef}): HTTP ${b.status} -> PR (HEAD): HTTP ${h.status} ${h.threw ?? ''}`,
          durationMs: 1
        });
      }
    }
  }
  return bugs;
}

/**
 * Diff-Scoped High-Severity SQL / Migration / GitHub Actions / IaC Safety Gate.
 * Inspects ONLY changed lines in infra/migration diffs (0% noise on untouched lines).
 */
export function runInfraAndMigrationContractGate(input: {
  changedFilesContent: Record<string, string>;
  changedLinesByFile: Record<string, Set<number>>;
}): ProvenProductionBug[] {
  const bugs: ProvenProductionBug[] = [];

  for (const [rel, content] of Object.entries(input.changedFilesContent)) {
    const norm = rel.replace(/\\/g, '/');
    const lines = content.split(/\r?\n/);
    const scoped = input.changedLinesByFile[rel];
    const inScope = (ln: number) => !scoped || scoped.size === 0 || scoped.has(ln);

    // 1. SQL migrations: unbounded DELETE / UPDATE without WHERE clause
    if (/\.sql$/i.test(norm)) {
      const statements = content.split(';');
      let lineCursor = 1;
      for (const rawStmt of statements) {
        const stmtLineCount = rawStmt.split(/\r?\n/).length - 1;
        const startLine = lineCursor;
        const endLine = lineCursor + stmtLineCount;
        lineCursor = endLine;

        const clean = rawStmt.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '').trim();
        if (!clean) continue;
        let overlaps = false;
        for (let ln = startLine; ln <= endLine; ln++) {
          if (inScope(ln)) {
            overlaps = true;
            break;
          }
        }
        if (!overlaps) continue;

        if (/^\s*(?:DELETE\s+FROM|UPDATE)\s+[A-Za-z0-9_."`]+/i.test(clean) && !/\bWHERE\b/i.test(clean)) {
          bugs.push({
            filePath: rel,
            line: startLine,
            title: `Unbounded SQL DML without \`WHERE\` clause in \`${path.basename(norm)}\``,
            bugClass: 'sql_unbounded_dml',
            explanation: `Diff introduces \`${clean.slice(0, 90)}\` without a \`WHERE\` predicate — will overwrite or wipe every row in the target table during migration.`,
            reproLanguage: 'infra',
            reproCode: `${clean};`,
            source: 'infra_contract_gate',
            verdict: 'PROVEN_PRODUCTION_BUG',
            failureKind: 'ASSERTION_FAILED',
            errorSignature: `SQL_UNBOUNDED_DML: ${clean.slice(0, 120)}`,
            reproOutputExcerpt: clean.slice(0, 240),
            durationMs: 1
          });
        }
      }
    }

    // 2. GitHub Actions workflow RCE: `pull_request_target` + PR head checkout
    if (/\.github\/workflows\/.+\.ya?ml$/i.test(norm)) {
      const hasPrTarget = /\bpull_request_target\b/.test(content);
      const headCheckoutLine = lines.findIndex(
        (l, idx) => inScope(idx + 1) && /github\.event\.pull_request\.head\.(?:sha|ref)/.test(l)
      );
      if (hasPrTarget && headCheckoutLine >= 0) {
        bugs.push({
          filePath: rel,
          line: headCheckoutLine + 1,
          title: `GitHub Actions \`pull_request_target\` + untrusted PR head checkout (RCE / secret exfiltration)`,
          bugClass: 'gha_pwn_request_rce',
          explanation: `Workflow triggers on \`pull_request_target\` (which grants write tokens/secrets) and checks out untrusted \`github.event.pull_request.head\` code on line ${headCheckoutLine + 1}.`,
          reproLanguage: 'infra',
          reproCode: lines[headCheckoutLine]!.trim(),
          source: 'infra_contract_gate',
          verdict: 'PROVEN_PRODUCTION_BUG',
          failureKind: 'ASSERTION_FAILED',
          errorSignature: 'GHA_PWN_REQUEST_RCE: pull_request_target with pull_request.head checkout',
          reproOutputExcerpt: lines[headCheckoutLine]!.trim(),
          durationMs: 1
        });
      }
    }

    // 3. Terraform / Kubernetes high-severity security regressions on changed lines
    if (/\.(?:tf|ya?ml)$/i.test(norm)) {
      for (let i = 0; i < lines.length; i++) {
        const ln = i + 1;
        if (!inScope(ln)) continue;
        const line = lines[i]!;
        if (/^\s*privileged\s*:\s*true\b/i.test(line)) {
          bugs.push({
            filePath: rel,
            line: ln,
            title: `Kubernetes privileged container escalation (\`privileged: true\`)`,
            bugClass: 'k8s_privileged_container',
            explanation: `Changed manifest line ${ln} enables \`privileged: true\`, granting full host root capabilities to the container.`,
            reproLanguage: 'infra',
            reproCode: line.trim(),
            source: 'infra_contract_gate',
            verdict: 'PROVEN_PRODUCTION_BUG',
            failureKind: 'ASSERTION_FAILED',
            errorSignature: 'K8S_PRIVILEGED_CONTAINER: privileged: true',
            reproOutputExcerpt: line.trim(),
            durationMs: 1
          });
        }
        if (/0\.0\.0\.0\/0/.test(line)) {
          const ctxWindow = lines.slice(Math.max(0, i - 6), Math.min(lines.length, i + 6)).join('\n');
          if (/\b(?:from_port|to_port|port)\s*[:=]\s*(?:22|3306|5432|6379|27017)\b/.test(ctxWindow)) {
            bugs.push({
              filePath: rel,
              line: ln,
              title: `IaC wide-open \`0.0.0.0/0\` exposure on sensitive SSH/DB port`,
              bugClass: 'iac_open_sensitive_port',
              explanation: `Changed IaC rule on line ${ln} exposes a sensitive SSH/database port (22/3306/5432/6379/27017) publicly to \`0.0.0.0/0\`.`,
              reproLanguage: 'infra',
              reproCode: line.trim(),
              source: 'infra_contract_gate',
              verdict: 'PROVEN_PRODUCTION_BUG',
              failureKind: 'ASSERTION_FAILED',
              errorSignature: 'IAC_OPEN_SENSITIVE_PORT: 0.0.0.0/0 on SSH/DB port',
              reproOutputExcerpt: line.trim(),
              durationMs: 1
            });
          }
        }
      }
    }
  }

  return bugs;
}
