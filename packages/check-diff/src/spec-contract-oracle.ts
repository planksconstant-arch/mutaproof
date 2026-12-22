/**
 * Zero-LLM Executable Spec-Contract Verification Oracle (`spec-contract-oracle.ts`).
 *
 * Solves the "non-degenerate wrong-spec agent test" boundary: when an AI agent writes
 * `return amount * 2` AND writes a passing non-degenerate test `assert compute_tax(5) == 10`
 * while the PR/issue specification (`--intent`) or function docstring/JSDoc specifies
 * `compute_tax(5) == 15` (or `"triple"` / `"3x"` / `"20% tax"`), zero-LLM mutation testing
 * alone cannot know which constant is right.
 *
 * This oracle deterministically extracts security-validated literal-only executable assertions
 * from `--pr-intent` and changed-function docstrings/doctests/JSDoc `@example` blocks, executes
 * them against the UNMODIFIED PR code in the isolated worker mirror, and emits a mechanically
 * verified `PROVEN_PRODUCTION_BUG` (`spec_contract_violation`) ONLY when execution proves the
 * implementation returns a value contradicting the explicit specification.
 *
 * Security: ONLY primitive literals (numbers, single/double-quoted strings, booleans, null/None,
 * and flat arrays of primitives) are ever accepted as extracted arguments or expected outputs —
 * arbitrary code inside PR descriptions or comments is rejected before execution.
 */

import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import ts from 'typescript';
import type { ProvenProductionBug } from './bug-triage.js';
import { runTestInDir } from './warm-runners.js';

export interface SpecContractAssertion {
  filePath: string;
  line: number;
  fnName: string;
  argsJson: unknown[];
  expectedJson: unknown;
  sourceLabel: string;
  rawContract: string;
}

interface ChangedFunctionMeta {
  name: string;
  line: number;
  paramCount: number;
  requiredParamCount: number;
  docstring: string;
  isAsync: boolean;
}

/**
 * Strictly parses a primitive-literal argument or expected value (numbers, quoted strings,
 * booleans, null/None, or flat arrays of primitives). Rejects any identifier, call, template
 * string, or arbitrary code expression to maintain 100% prompt-injection immunity.
 */
export function parseSafeLiteral(raw: string): { ok: true; value: unknown } | { ok: false } {
  const s = raw.trim();
  if (!s || s.length > 160) return { ok: false };
  if (s === 'true' || s === 'True') return { ok: true, value: true };
  if (s === 'false' || s === 'False') return { ok: true, value: false };
  if (s === 'null' || s === 'None') return { ok: true, value: null };
  if (/^-?\d+(?:\.\d+)?$/.test(s)) return { ok: true, value: Number(s) };
  if (
    (s.startsWith('"') && s.endsWith('"') && !s.slice(1, -1).includes('"')) ||
    (s.startsWith("'") && s.endsWith("'") && !s.slice(1, -1).includes("'"))
  ) {
    return { ok: true, value: s.slice(1, -1) };
  }
  if (s.startsWith('[') && s.endsWith(']')) {
    const inner = s.slice(1, -1).trim();
    if (!inner) return { ok: true, value: [] };
    const parts = splitTopLevelArgs(inner);
    if (!parts || parts.length > 12) return { ok: false };
    const arr: unknown[] = [];
    for (const p of parts) {
      const parsed = parseSafeLiteral(p);
      if (!parsed.ok) return { ok: false };
      arr.push(parsed.value);
    }
    return { ok: true, value: arr };
  }
  return { ok: false };
}

function splitTopLevelArgs(argStr: string): string[] | null {
  const s = argStr.trim();
  if (!s) return [];
  const out: string[] = [];
  let cur = '';
  let depth = 0;
  let quote: string | null = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (quote) {
      cur += ch;
      if (ch === quote && s[i - 1] !== '\\') quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
      continue;
    }
    if (ch === '[' || ch === '(' || ch === '{') {
      depth++;
      cur += ch;
      continue;
    }
    if (ch === ']' || ch === ')' || ch === '}') {
      depth--;
      if (depth < 0) return null;
      cur += ch;
      continue;
    }
    if (ch === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (quote || depth !== 0) return null;
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function parseSafeArgList(rawArgs: string): unknown[] | null {
  const parts = splitTopLevelArgs(rawArgs);
  if (!parts || parts.length > 6) return null;
  const values: unknown[] = [];
  for (const p of parts) {
    // Disallow keyword args or arbitrary expressions
    const parsed = parseSafeLiteral(p);
    if (!parsed.ok) return null;
    values.push(parsed.value);
  }
  return values;
}

function discoverChangedPythonFunctions(content: string, changedLines?: Set<number>): ChangedFunctionMeta[] {
  const lines = content.split(/\r?\n/);
  const fns: ChangedFunctionMeta[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^(\s*)(async\s+)?def\s+([A-Za-z_]\w*)\s*\(([^)]*)\)/.exec(lines[i]!);
    if (!m) continue;
    const indent = m[1]!.length;
    if (indent > 0) continue; // top-level module functions only (no self/cls ambiguity)
    const isAsync = Boolean(m[2]);
    const name = m[3]!;
    if (name.startsWith('_')) continue;
    const paramRaw = m[4]!.trim();
    const params = paramRaw ? paramRaw.split(',').map((p) => p.trim()).filter(Boolean) : [];
    const requiredParamCount = params.filter((p) => !p.includes('=') && !p.startsWith('*')).length;

    // Determine end line of function body
    let endLine = i + 1;
    for (let j = i + 1; j < lines.length; j++) {
      const l = lines[j]!;
      if (l.trim() === '' || l.trim().startsWith('#')) {
        endLine = j + 1;
        continue;
      }
      const curIndent = l.length - l.trimStart().length;
      if (curIndent <= indent) break;
      endLine = j + 1;
    }

    const inScope =
      !changedLines ||
      changedLines.size === 0 ||
      Array.from(changedLines).some((ln) => ln >= i + 1 && ln <= endLine);
    if (!inScope) continue;

    // Extract optional leading triple-quoted docstring
    let docstring = '';
    const bodyRest = lines.slice(i + 1, Math.min(lines.length, i + 20)).join('\n');
    const docMatch = /^\s*(?:"""([\s\S]*?)"""|'''([\s\S]*?)''')/.exec(bodyRest);
    if (docMatch) docstring = (docMatch[1] ?? docMatch[2] ?? '').trim();

    fns.push({ name, line: i + 1, paramCount: params.length, requiredParamCount, docstring, isAsync });
  }
  return fns;
}

function discoverChangedTsFunctions(filePath: string, content: string, changedLines?: Set<number>): ChangedFunctionMeta[] {
  const sf = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true);
  const fns: ChangedFunctionMeta[] = [];

  for (const st of sf.statements) {
    if (!ts.isFunctionDeclaration(st) || !st.name) continue;
    const isExported = Boolean(st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
    if (!isExported) continue;
    const isAsync = Boolean(st.modifiers?.some((m) => m.kind === ts.SyntaxKind.AsyncKeyword));
    const startLine = sf.getLineAndCharacterOfPosition(st.getStart(sf)).line + 1;
    const endLine = sf.getLineAndCharacterOfPosition(st.getEnd()).line + 1;
    const inScope =
      !changedLines ||
      changedLines.size === 0 ||
      Array.from(changedLines).some((ln) => ln >= startLine && ln <= endLine);
    if (!inScope) continue;

    const fullPrefix = content.slice(Math.max(0, st.getFullStart()), st.getStart(sf));
    const jsdocMatches = Array.from(fullPrefix.matchAll(/\/\*\*([\s\S]*?)\*\//g));
    const docstring = jsdocMatches.length > 0 ? jsdocMatches[jsdocMatches.length - 1]![1]!.trim() : '';
    const requiredParamCount = st.parameters.filter((p) => !p.initializer && !p.questionToken && !p.dotDotDotToken).length;

    fns.push({
      name: st.name.text,
      line: startLine,
      paramCount: st.parameters.length,
      requiredParamCount,
      docstring,
      isAsync
    });
  }
  return fns;
}

function extractAssertionsFromText(
  text: string,
  sourceLabel: string,
  filePath: string,
  fns: ChangedFunctionMeta[]
): SpecContractAssertion[] {
  if (!text.trim() || fns.length === 0) return [];
  const out: SpecContractAssertion[] = [];
  const seen = new Set<string>();
  const pushUnique = (a: SpecContractAssertion): void => {
    const key = `${a.filePath}:${a.fnName}:${JSON.stringify(a.argsJson)}:${JSON.stringify(a.expectedJson)}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(a);
    }
  };

  for (const fn of fns) {
    const esc = fn.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    // 1. Direct call-equals assertions: `fn(args) == expected`, `fn(args) === expected`, `fn(args) -> expected`, `fn(args) => expected`
    const callEqRx = new RegExp(
      `\\b${esc}\\s*\\(([^()\\n]{0,120})\\)\\s*(?:===?|->|=>|//\\s*=>|//\\s*returns?)\\s*([^\\n;,` + '`' + `]{1,80})`,
      'g'
    );
    let m: RegExpExecArray | null;
    while ((m = callEqRx.exec(text)) !== null) {
      const args = parseSafeArgList(m[1]!);
      // Trim trailing prose/punctuation from expected token
      const expToken = m[2]!.trim().replace(/[.)]+$/, '').trim();
      const exp = parseSafeLiteral(expToken);
      if (args && exp.ok && args.length >= fn.requiredParamCount && args.length <= fn.paramCount) {
        pushUnique({
          filePath,
          line: fn.line,
          fnName: fn.name,
          argsJson: args,
          expectedJson: exp.value,
          sourceLabel,
          rawContract: m[0]!.trim()
        });
      }
    }

    // 2. Python doctests: `>>> fn(args)\n<expected>`
    const doctestRx = new RegExp(
      `>>>\\s*${esc}\\s*\\(([^()\\n]{0,120})\\)\\s*\\r?\\n\\s*([^\\n]{1,80})`,
      'g'
    );
    while ((m = doctestRx.exec(text)) !== null) {
      const args = parseSafeArgList(m[1]!);
      const exp = parseSafeLiteral(m[2]!.trim());
      if (args && exp.ok && args.length >= fn.requiredParamCount && args.length <= fn.paramCount) {
        pushUnique({
          filePath,
          line: fn.line,
          fnName: fn.name,
          argsJson: args,
          expectedJson: exp.value,
          sourceLabel: `${sourceLabel} (doctest)`,
          rawContract: `${fn.name}(${m[1]!}) == ${m[2]!.trim()}`
        });
      }
    }

    // 3. Explicit multiplicative / percentage contract for single-argument numeric functions
    //    e.g. "triple", "3x", "multiply by 3", "20% tax"
    const mentionsFn = fns.length === 1 || new RegExp(`\\b${esc}\\b`).test(text);
    if (mentionsFn && fn.requiredParamCount === 1 && fn.paramCount === 1) {
      let factor: number | null = null;
      let rawPhrase = '';
      const multMatch = /(?:multiply|multiplies|scale|scales|return(?:s)?|compute(?:s)?)\s+(?:by\s+|[\w]+\s*\*\s*)?(\d+(?:\.\d+)?)\s*(?:x|times)\b/i.exec(text) ??
        /\b(\d+(?:\.\d+)?)\s*x\s+(?:tax|fee|rate|multiplier|amount|value|price|scale)\b/i.exec(text);
      const wordMatch = /\b(double|triple|quadruple)\b/i.exec(text);
      const pctMatch = /\b(\d+(?:\.\d+)?)\s*%\s*(?:tax|fee|rate|commission)\b/i.exec(text);
      if (multMatch) {
        factor = Number(multMatch[1]);
        rawPhrase = multMatch[0]!;
      } else if (wordMatch) {
        const w = wordMatch[1]!.toLowerCase();
        factor = w === 'double' ? 2 : w === 'triple' ? 3 : 4;
        rawPhrase = wordMatch[0]!;
      } else if (pctMatch) {
        factor = Number(pctMatch[1]) / 100;
        rawPhrase = pctMatch[0]!;
      }
      if (factor !== null && Number.isFinite(factor) && factor > 0) {
        for (const probe of [5, 7]) {
          pushUnique({
            filePath,
            line: fn.line,
            fnName: fn.name,
            argsJson: [probe],
            expectedJson: Number((probe * factor).toFixed(6)),
            sourceLabel: `${sourceLabel} (formula contract: "${rawPhrase}")`,
            rawContract: `${fn.name}(${probe}) == ${Number((probe * factor).toFixed(6))} [${rawPhrase}]`
          });
        }
      }
    }
  }

  return out;
}

export function extractSpecContractAssertions(input: {
  prIntent?: string;
  changedFilesContent: Record<string, string>;
  changedLinesByFile: Record<string, Set<number>>;
}): SpecContractAssertion[] {
  const assertions: SpecContractAssertion[] = [];
  for (const [rel, content] of Object.entries(input.changedFilesContent)) {
    const norm = rel.replace(/\\/g, '/').replace(/^\.\//, '');
    if (/\.(?:test|spec)\.|_test\.py$|^tests?\//.test(norm)) continue;
    const changed = input.changedLinesByFile[norm] ?? input.changedLinesByFile[rel];
    const isPy = norm.endsWith('.py');
    const isTsJs = /\.(?:ts|tsx|js|jsx|mjs|cjs)$/.test(norm);
    if (!isPy && !isTsJs) continue;

    const fns = isPy
      ? discoverChangedPythonFunctions(content, changed)
      : discoverChangedTsFunctions(norm, content, changed);
    if (fns.length === 0) continue;

    if (input.prIntent) {
      assertions.push(...extractAssertionsFromText(input.prIntent, 'PR intent (--intent)', norm, fns));
    }
    for (const fn of fns) {
      if (fn.docstring) {
        assertions.push(...extractAssertionsFromText(fn.docstring, `${fn.name}() docstring`, norm, [fn]));
      }
    }
  }
  return assertions.slice(0, 16);
}

export async function runSpecContractOracle(input: {
  workerDir: string;
  prIntent?: string;
  changedFilesContent: Record<string, string>;
  changedLinesByFile: Record<string, Set<number>>;
  pyBin?: string;
  timeoutMs: number;
  extraEnv?: Record<string, string>;
}): Promise<ProvenProductionBug[]> {
  const assertions = extractSpecContractAssertions({
    prIntent: input.prIntent,
    changedFilesContent: input.changedFilesContent,
    changedLinesByFile: input.changedLinesByFile
  });
  if (assertions.length === 0) return [];

  const bugs: ProvenProductionBug[] = [];
  const pyAssertions = assertions.filter((a) => a.filePath.endsWith('.py'));
  const tsAssertions = assertions.filter((a) => /\.(?:ts|tsx|js|jsx|mjs|cjs)$/.test(a.filePath));

  // 1. Execute Python spec assertions in isolated mirror
  if (pyAssertions.length > 0 && input.pyBin) {
    const outPath = path.join(input.workerDir, '.conclave_spec_py_out.json');
    const runnerPath = path.join(input.workerDir, '.conclave_spec_py.py');
    const pyCode = [
      'import importlib.util, json, math, os, sys',
      `SPECS = ${JSON.stringify(pyAssertions)}`,
      `OUT = ${JSON.stringify(outPath)}`,
      'ROOT = os.getcwd()',
      'if ROOT not in sys.path: sys.path.insert(0, ROOT)',
      'src_dir = os.path.join(ROOT, "src")',
      'if os.path.isdir(src_dir) and src_dir not in sys.path: sys.path.insert(0, src_dir)',
      'mods = {}',
      'def load_mod(rel):',
      '    if rel in mods: return mods[rel]',
      '    abs_p = os.path.abspath(os.path.join(ROOT, rel))',
      '    spec = importlib.util.spec_from_file_location("_conclave_spec_mod_" + str(len(mods)), abs_p)',
      '    m = importlib.util.module_from_spec(spec)',
      '    spec.loader.exec_module(m)',
      '    mods[rel] = m',
      '    return m',
      'def eq_val(actual, expected):',
      '    if isinstance(actual, bool) != isinstance(expected, bool): return False',
      '    if isinstance(actual, (int, float)) and isinstance(expected, (int, float)):',
      '        return math.isclose(float(actual), float(expected), rel_tol=1e-6, abs_tol=1e-6)',
      '    return actual == expected',
      'violations = []',
      'for s in SPECS:',
      '    try:',
      '        mod = load_mod(s["filePath"])',
      '        fn = getattr(mod, s["fnName"], None)',
      '        if not callable(fn): continue',
      '        actual = fn(*s["argsJson"])',
      '        if not eq_val(actual, s["expectedJson"]):',
      '            violations.append({"spec": s, "actual": repr(actual)})',
      '    except Exception:',
      '        pass',
      'with open(OUT, "w", encoding="utf-8") as f:',
      '    json.dump(violations, f)',
      ''
    ].join('\n');

    await fs.writeFile(runnerPath, pyCode, 'utf8');
    try {
      await runTestInDir(input.workerDir, input.pyBin, [runnerPath], Math.min(15_000, input.timeoutMs), input.extraEnv);
      if (fsSync.existsSync(outPath)) {
        const violations = JSON.parse(await fs.readFile(outPath, 'utf8')) as Array<{
          spec: SpecContractAssertion;
          actual: string;
        }>;
        const reportedFn = new Set<string>();
        for (const v of violations) {
          const fk = `${v.spec.filePath}:${v.spec.fnName}`;
          if (reportedFn.has(fk)) continue;
          reportedFn.add(fk);
          const argsStr = v.spec.argsJson.map((x) => JSON.stringify(x)).join(', ');
          bugs.push({
            filePath: v.spec.filePath,
            line: v.spec.line,
            title: `Spec Contract Violation in \`${v.spec.fnName}()\`: returned ${v.actual}, spec requires ${JSON.stringify(v.spec.expectedJson)}`,
            bugClass: 'spec_contract_violation',
            explanation: `Executed \`${v.spec.fnName}(${argsStr})\` against unmodified PR code per ${v.spec.sourceLabel} (\`${v.spec.rawContract}\`): got \`${v.actual}\`, expected \`${JSON.stringify(v.spec.expectedJson)}\` (even though the PR's own unit tests passed).`,
            reproLanguage: 'python',
            reproCode: `from ${v.spec.filePath.replace(/\.py$/, '').replace(/^src\//, '').replace(/\//g, '.')} import ${v.spec.fnName}\nassert ${v.spec.fnName}(${argsStr}) == ${JSON.stringify(v.spec.expectedJson)}  # actual: ${v.actual}`,
            source: 'deterministic_probe',
            verdict: 'PROVEN_PRODUCTION_BUG',
            failureKind: 'ASSERTION_FAILED',
            errorSignature: `SPEC_CONTRACT_VIOLATION: ${v.spec.fnName}(${argsStr}) returned ${v.actual} != ${JSON.stringify(v.spec.expectedJson)}`,
            reproOutputExcerpt: `Spec (${v.spec.sourceLabel}): ${v.spec.rawContract} | Observed: ${v.actual}`,
            durationMs: 1
          });
        }
      }
    } finally {
      await fs.rm(runnerPath, { force: true }).catch(() => undefined);
      await fs.rm(outPath, { force: true }).catch(() => undefined);
    }
  }

  // 2. Execute TS/JS spec assertions in isolated mirror
  if (tsAssertions.length > 0) {
    const outPath = path.join(input.workerDir, '.conclave_spec_ts_out.json');
    const runnerPath = path.join(input.workerDir, '.conclave_spec_ts.mts');
    const hookPath = path.join(input.workerDir, '.conclave_spec_hook.mjs');
    const cachePath = path.join(input.workerDir, '.conclave_spec_cache.json');

    const cache: Record<string, string> = {};
    for (const rel of new Set(tsAssertions.map((a) => a.filePath))) {
      const abs = path.resolve(input.workerDir, rel);
      if (!fsSync.existsSync(abs)) continue;
      try {
        const src = fsSync.readFileSync(abs, 'utf8');
        cache[pathToFileURL(abs).href] = ts.transpileModule(src, {
          fileName: abs,
          compilerOptions: {
            allowJs: true,
            module: ts.ModuleKind.ESNext,
            target: ts.ScriptTarget.ES2022,
            verbatimModuleSyntax: false,
            isolatedModules: false
          }
        }).outputText;
      } catch {
        // ignore
      }
    }

    const hookCode = [
      'import fs from "node:fs";',
      'import module from "node:module";',
      'import path from "node:path";',
      'import { fileURLToPath, pathToFileURL } from "node:url";',
      `let cache = {}; try { cache = JSON.parse(fs.readFileSync(${JSON.stringify(cachePath)}, "utf8")); } catch {}`,
      'if (typeof module.registerHooks === "function") {',
      '  module.registerHooks({',
      '    resolve(specifier, context, nextResolve) {',
      '      if ((specifier.startsWith("./") || specifier.startsWith("../")) && context.parentURL && !path.extname(specifier)) {',
      '        try {',
      '          const baseDir = path.dirname(fileURLToPath(context.parentURL));',
      '          for (const ext of [".ts", ".tsx", ".js", ".mjs", "/index.ts", "/index.js"]) {',
      '            const cand = path.resolve(baseDir, specifier + ext);',
      '            if (fs.existsSync(cand)) return { url: pathToFileURL(cand).href, shortCircuit: true };',
      '          }',
      '        } catch {}',
      '      }',
      '      return nextResolve(specifier, context);',
      '    },',
      '    load(url, context, nextLoad) {',
      '      if (cache[url]) return { format: "module", source: cache[url], shortCircuit: true };',
      '      return nextLoad(url, context);',
      '    }',
      '  });',
      '}',
      ''
    ].join('\n');

    const tsCode = [
      'import fs from "node:fs";',
      'import path from "node:path";',
      'import { pathToFileURL } from "node:url";',
      `const SPECS = ${JSON.stringify(tsAssertions)};`,
      `const OUT = ${JSON.stringify(outPath)};`,
      'function eqVal(a: unknown, b: unknown): boolean {',
      '  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= 1e-6;',
      '  return JSON.stringify(a) === JSON.stringify(b);',
      '}',
      'async function main() {',
      '  const mods = new Map<string, any>();',
      '  const violations: Array<{ spec: any; actual: string }> = [];',
      '  for (const s of SPECS) {',
      '    try {',
      '      let m = mods.get(s.filePath);',
      '      if (!m) {',
      '        m = await import(pathToFileURL(path.resolve(process.cwd(), s.filePath)).href);',
      '        mods.set(s.filePath, m);',
      '      }',
      '      const fn = m[s.fnName] ?? m.default?.[s.fnName];',
      '      if (typeof fn !== "function") continue;',
      '      const actual = await fn(...s.argsJson);',
      '      if (!eqVal(actual, s.expectedJson)) {',
      '        violations.push({ spec: s, actual: JSON.stringify(actual) });',
      '      }',
      '    } catch {}',
      '  }',
      '  fs.writeFileSync(OUT, JSON.stringify(violations), "utf8");',
      '}',
      'main().catch(() => {});',
      ''
    ].join('\n');

    await fs.writeFile(cachePath, JSON.stringify(cache), 'utf8');
    await fs.writeFile(hookPath, hookCode, 'utf8');
    await fs.writeFile(runnerPath, tsCode, 'utf8');
    try {
      await runTestInDir(
        input.workerDir,
        process.execPath,
        ['--experimental-strip-types', '--import', pathToFileURL(hookPath).href, runnerPath],
        Math.min(15_000, input.timeoutMs),
        input.extraEnv
      );
      if (fsSync.existsSync(outPath)) {
        const violations = JSON.parse(await fs.readFile(outPath, 'utf8')) as Array<{
          spec: SpecContractAssertion;
          actual: string;
        }>;
        const reportedFn = new Set<string>();
        for (const v of violations) {
          const fk = `${v.spec.filePath}:${v.spec.fnName}`;
          if (reportedFn.has(fk)) continue;
          reportedFn.add(fk);
          const argsStr = v.spec.argsJson.map((x) => JSON.stringify(x)).join(', ');
          bugs.push({
            filePath: v.spec.filePath,
            line: v.spec.line,
            title: `Spec Contract Violation in \`${v.spec.fnName}()\`: returned ${v.actual}, spec requires ${JSON.stringify(v.spec.expectedJson)}`,
            bugClass: 'spec_contract_violation',
            explanation: `Executed \`${v.spec.fnName}(${argsStr})\` against unmodified PR code per ${v.spec.sourceLabel} (\`${v.spec.rawContract}\`): got \`${v.actual}\`, expected \`${JSON.stringify(v.spec.expectedJson)}\` (even though the PR's own unit tests passed).`,
            reproLanguage: 'ts',
            reproCode: `import assert from 'node:assert/strict';\nimport { ${v.spec.fnName} } from './${v.spec.filePath}';\nassert.deepStrictEqual(${v.spec.fnName}(${argsStr}), ${JSON.stringify(v.spec.expectedJson)}); // actual: ${v.actual}`,
            source: 'deterministic_probe',
            verdict: 'PROVEN_PRODUCTION_BUG',
            failureKind: 'ASSERTION_FAILED',
            errorSignature: `SPEC_CONTRACT_VIOLATION: ${v.spec.fnName}(${argsStr}) returned ${v.actual} != ${JSON.stringify(v.spec.expectedJson)}`,
            reproOutputExcerpt: `Spec (${v.spec.sourceLabel}): ${v.spec.rawContract} | Observed: ${v.actual}`,
            durationMs: 1
          });
        }
      }
    } finally {
      await fs.rm(runnerPath, { force: true }).catch(() => undefined);
      await fs.rm(hookPath, { force: true }).catch(() => undefined);
      await fs.rm(cachePath, { force: true }).catch(() => undefined);
      await fs.rm(outPath, { force: true }).catch(() => undefined);
    }
  }

  return bugs;
}
