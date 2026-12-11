/**
 * First-Class Go & Rust Differential + Panic Fuzzer (`go-rust-fuzzer.ts`).
 *
 * Zero external dependencies — uses only Go stdlib (`testing`, `encoding/json`, `fmt`, `os`)
 * and Rust stdlib (`std::panic::catch_unwind`, `std::fs::write`, `Debug`).
 *
 * Plugs directly into Conclave's Tier 1 Differential Crash/Panic Gate (`PASS` on `git base`,
 * `PANIC` on PR -> `PROVEN_PRODUCTION_BUG`) and Tier 2 Function-Scoped Base-Revert Oracle
 * (`base(x) != PR(x)` + reverting ONLY that function keeps `go test` / `cargo test` green).
 */

import { spawn, spawnSync } from 'node:child_process';
import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type { ProvenProductionBug } from './bug-triage.js';

export interface NativeFuzzOutcomeEntry {
  ok: boolean;
  deterministic?: boolean;
  valRepr?: string | null;
  crash?: string;
  other?: string;
  line?: number;
  argsRepr?: string;
  callExpr?: string;
  fnName?: string;
  isAsync?: boolean;
  explicitRaise?: boolean;
}

export function discoverGoBinary(): string | null {
  const candidates = [
    process.env.CONCLAVE_GO_BIN,
    'go',
    path.join(os.homedir(), 'toolchains', 'go', 'bin', process.platform === 'win32' ? 'go.exe' : 'go'),
    process.platform === 'win32' ? 'C:\\Program Files\\Go\\bin\\go.exe' : '/usr/local/go/bin/go'
  ].filter((x): x is string => Boolean(x));

  for (const bin of candidates) {
    if (bin !== 'go' && !fsSync.existsSync(bin)) continue;
    const r = spawnSync(bin, ['version'], { encoding: 'utf8', timeout: 5_000, windowsHide: true });
    if (r.status === 0 && /go version/i.test(r.stdout ?? '')) return bin;
  }
  return null;
}

export function discoverCargoBinary(): string | null {
  const candidates = [
    process.env.CONCLAVE_CARGO_BIN,
    'cargo',
    path.join(os.homedir(), '.cargo', 'bin', process.platform === 'win32' ? 'cargo.exe' : 'cargo')
  ].filter((x): x is string => Boolean(x));

  for (const bin of candidates) {
    if (bin !== 'cargo' && !fsSync.existsSync(bin)) continue;
    const r = spawnSync(bin, ['--version'], { encoding: 'utf8', timeout: 5_000, windowsHide: true });
    if (r.status === 0 && /cargo /i.test(r.stdout ?? '')) return bin;
  }
  return null;
}

function runCmdAsync(
  cwd: string,
  binary: string,
  args: string[],
  timeoutMs: number,
  extraEnv?: Record<string, string>
): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    const child = spawn(binary, args, {
      cwd,
      env: { ...process.env, ...extraEnv },
      windowsHide: true
    });
    const timer = setTimeout(() => {
      if (!settled) {
        settled = true;
        try {
          child.kill('SIGKILL');
        } catch {
          // ignore
        }
        resolve({ status: -1, stdout, stderr: stderr + '\nTIMEOUT' });
      }
    }, timeoutMs);
    child.stdout?.on('data', (d) => {
      stdout += String(d);
    });
    child.stderr?.on('data', (d) => {
      stderr += String(d);
    });
    child.on('error', (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ status: -1, stdout, stderr: err.message });
      }
    });
    child.on('close', (code) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        resolve({ status: code, stdout, stderr });
      }
    });
  });
}

function findMatchingBraceEnd(src: string, openBraceIdx: number): number {
  let depth = 0;
  let inStr: string | null = null;
  let inLineComment = false;
  let inBlockComment = false;
  for (let i = openBraceIdx; i < src.length; i++) {
    const ch = src[i]!;
    const next = src[i + 1] ?? '';
    if (inLineComment) {
      if (ch === '\n') inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inStr) {
      if (inStr !== '`' && ch === '\\') {
        i++;
        continue;
      }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === '/' && next === '/') {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === '"' || ch === '\'' || ch === '`') {
      inStr = ch;
      continue;
    }
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return i + 1;
    }
  }
  return -1;
}

/**
 * Function-Scoped Base-Revert splicer for Go (`func Name(...)`) and Rust (`pub fn name(...)`).
 */
export function spliceBraceBlockFunctionToBase(
  filePath: string,
  headContent: string,
  baseContent: string,
  fnName: string
): string | null {
  if (!fnName) return null;
  const bareName = fnName.includes('::') ? fnName.split('::').pop()! : fnName;
  const escaped = bareName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const rx = filePath.endsWith('.go')
    ? new RegExp(`^func\\s+${escaped}\\s*(?:\\[[^\\]]*\\])?\\s*\\(`, 'm')
    : filePath.endsWith('.rs')
      ? new RegExp(`^[ \\t]*(?:pub(?:\\([^)]*\\))?\\s+)?(?:async\\s+)?fn\\s+${escaped}\\s*(?:<[^>]*>)?\\s*\\(`, 'm')
      : null;
  if (!rx) return null;

  const findSpan = (src: string): { start: number; end: number } | null => {
    const m = rx.exec(src);
    if (!m || m.index === undefined) return null;
    const openBrace = src.indexOf('{', m.index + m[0].length);
    if (openBrace < 0) return null;
    const end = findMatchingBraceEnd(src, openBrace);
    if (end < 0) return null;
    return { start: m.index, end };
  };

  const hSpan = findSpan(headContent);
  const bSpan = findSpan(baseContent);
  if (!hSpan || !bSpan) return null;
  const spliced =
    headContent.slice(0, hSpan.start) +
    baseContent.slice(bSpan.start, bSpan.end) +
    headContent.slice(hSpan.end);
  return spliced !== headContent ? spliced : null;
}

interface GoTargetFn {
  name: string;
  line: number;
  params: Array<{ name: string; type: string }>;
  returnCount: number;
  returnsError: boolean;
}

function parseGoParams(paramStr: string): Array<{ name: string; type: string }> | null {
  const trimmed = paramStr.trim();
  if (!trimmed) return [];
  if (trimmed.includes('...')) return null; // skip variadic for simplicity
  const parts = trimmed.split(',').map((s) => s.trim()).filter(Boolean);
  const raw: Array<{ name: string; type: string | null }> = [];
  for (const p of parts) {
    const tokens = p.split(/\s+/);
    if (tokens.length === 1) {
      raw.push({ name: tokens[0]!, type: null });
    } else if (tokens.length === 2) {
      raw.push({ name: tokens[0]!, type: tokens[1]! });
    } else {
      return null;
    }
  }
  // Back-propagate grouped types (`a, b string` -> both `string`)
  let currentType: string | null = null;
  for (let i = raw.length - 1; i >= 0; i--) {
    if (raw[i]!.type) currentType = raw[i]!.type;
    else if (currentType) raw[i]!.type = currentType;
    else return null;
  }
  const supported = new Set(['string', 'int', 'int64', 'int32', 'uint', 'uint64', 'bool', 'float64', '[]byte']);
  const out: Array<{ name: string; type: string }> = [];
  for (const r of raw) {
    if (!r.type || !supported.has(r.type)) return null;
    out.push({ name: r.name, type: r.type });
  }
  return out;
}

function extractGoTargets(
  content: string,
  scopedLines?: Set<number>,
  targetNames?: Set<string>
): { pkgName: string; targets: GoTargetFn[] } {
  const pkgMatch = /^\s*package\s+([A-Za-z_][A-Za-z0-9_]*)/m.exec(content);
  const pkgName = pkgMatch?.[1] ?? 'main';
  const targets: GoTargetFn[] = [];
  const fnRx = /^func\s+([A-Z][A-Za-z0-9_]*)\s*\(([^)]*)\)\s*([^{\n]*)\{/gm;
  let m: RegExpExecArray | null;
  while ((m = fnRx.exec(content)) !== null) {
    const name = m[1]!;
    if (targetNames && !targetNames.has(name)) continue;
    const openBrace = m.index + m[0].length - 1;
    const endIdx = findMatchingBraceEnd(content, openBrace);
    if (endIdx < 0) continue;
    const startLine = content.slice(0, m.index).split('\n').length;
    const endLine = content.slice(0, endIdx).split('\n').length;
    if (scopedLines && scopedLines.size > 0 && !targetNames) {
      let overlaps = false;
      for (const ln of scopedLines) {
        if (ln >= startLine && ln <= endLine) {
          overlaps = true;
          break;
        }
      }
      if (!overlaps) continue;
    }
    const params = parseGoParams(m[2]!);
    if (!params || params.length === 0 || params.length > 2) continue;
    const retRaw = (m[3] ?? '').trim();
    if (!retRaw) continue; // skip void functions (no observable return value)
    let returnCount = 1;
    let returnsError = false;
    if (retRaw.startsWith('(') && retRaw.endsWith(')')) {
      const inner = retRaw.slice(1, -1).split(',').map((s) => s.trim()).filter(Boolean);
      if (inner.length !== 2) continue;
      const lastTok = inner[1]!.split(/\s+/).pop();
      if (lastTok !== 'error') continue;
      returnCount = 2;
      returnsError = true;
    } else if (retRaw === 'error') {
      returnCount = 1;
      returnsError = true;
    }
    targets.push({ name, line: startLine, params, returnCount, returnsError });
    if (targets.length >= 6) break;
  }
  return { pkgName, targets };
}

function goSeedsForType(t: string, seeds?: { seedStrings: string[]; seedNumbers: number[] }): string[] {
  const uniq = (arr: string[]) => Array.from(new Set(arr));
  const strSeeds = (seeds?.seedStrings ?? []).slice(0, 6).map((s) => JSON.stringify(s));
  const numSeeds = (seeds?.seedNumbers ?? []).filter((n) => Number.isInteger(n)).slice(0, 4).map((n) => String(n));
  if (t === 'string') {
    return uniq(['""', '"   "', '"1.0.0"', '"0.0.0"', '"foobar"', '"a/b"', ...strSeeds]).slice(0, 10);
  }
  if (t === '[]byte') {
    return uniq(['[]byte("")', '[]byte("foobar")', '[]byte("1.0.0")', ...strSeeds.slice(0, 3).map((s) => `[]byte(${s})`)]).slice(0, 6);
  }
  if (t === 'bool') return ['true', 'false'];
  if (t === 'int' || t === 'int64' || t === 'int32') return uniq(['0', '-1', '1', '100', ...numSeeds]).slice(0, 6);
  if (t === 'uint' || t === 'uint64') return ['0', '1', '100'];
  if (t === 'float64') return ['0.0', '-1.0', '1.5'];
  return [];
}

export async function runGoFuzzPass(input: {
  workerDir: string;
  filePath: string;
  content: string;
  scopedLines?: Set<number>;
  seeds?: { seedStrings: string[]; seedNumbers: number[] };
  targetNames?: Set<string>;
  timeoutMs: number;
  extraEnv?: Record<string, string>;
}): Promise<{ bugs: ProvenProductionBug[]; outcomes: Record<string, NativeFuzzOutcomeEntry> }> {
  const goBin = discoverGoBinary();
  if (!goBin) return { bugs: [], outcomes: {} };

  const { pkgName, targets } = extractGoTargets(input.content, input.scopedLines, input.targetNames);
  if (targets.length === 0) return { bugs: [], outcomes: {} };

  const pkgDir = path.dirname(path.resolve(input.workerDir, input.filePath));
  const testFileAbs = path.join(pkgDir, 'conclave_diff_fuzz_test.go');
  const outPath = path.join(input.workerDir, '.conclave_go_fuzz_out.json');

  const cases: Array<{ key: string; fn: GoTargetFn; argsCode: string }> = [];
  for (const fn of targets) {
    const pools = fn.params.map((p) => goSeedsForType(p.type, input.seeds));
    if (pools.some((p) => p.length === 0)) continue;
    if (pools.length === 1) {
      for (const a of pools[0]!.slice(0, 10)) {
        cases.push({ key: `${fn.name}(${a})`, fn, argsCode: a });
      }
    } else if (pools.length === 2) {
      for (const a of pools[0]!.slice(0, 4)) {
        for (const b of pools[1]!.slice(0, 4)) {
          cases.push({ key: `${fn.name}(${a}, ${b})`, fn, argsCode: `${a}, ${b}` });
        }
      }
    }
  }
  if (cases.length === 0) return { bugs: [], outcomes: {} };

  const callBlocks = cases.map((c) => {
    const invokeStmt =
      c.fn.returnCount === 2
        ? `v, err := ${c.fn.name}(${c.argsCode}); if err != nil { entry.Ok = false; entry.Other = err.Error(); entry.ExplicitRaise = true } else { entry.Ok = true; entry.Deterministic = true; entry.ValRepr = fmt.Sprintf("%#v", v) }`
        : c.fn.returnsError
          ? `err := ${c.fn.name}(${c.argsCode}); if err != nil { entry.Ok = false; entry.Other = err.Error(); entry.ExplicitRaise = true } else { entry.Ok = true; entry.Deterministic = true; entry.ValRepr = "nil" }`
          : `v := ${c.fn.name}(${c.argsCode}); entry.Ok = true; entry.Deterministic = true; entry.ValRepr = fmt.Sprintf("%#v", v)`;
    return [
      `  func() {`,
      `    entry := conclaveOutEntry{FnName: ${JSON.stringify(c.fn.name)}, CallExpr: ${JSON.stringify(c.fn.name)}, ArgsRepr: ${JSON.stringify(c.argsCode)}, Line: ${c.fn.line}}`,
      `    defer func() {`,
      `      if r := recover(); r != nil {`,
      `        entry.Ok = false`,
      `        entry.Crash = fmt.Sprintf("panic: %v", r)`,
      `        entry.ExplicitRaise = false`,
      `      }`,
      `      if len(entry.ValRepr) > 140 { entry.ValRepr = entry.ValRepr[:140] }`,
      `      outcomes[${JSON.stringify(c.key)}] = entry`,
      `    }()`,
      `    ${invokeStmt}`,
      `  }()`
    ].join('\n');
  });

  const goHarness = [
    `package ${pkgName}`,
    '',
    'import (',
    '  "encoding/json"',
    '  "fmt"',
    '  "os"',
    '  "testing"',
    ')',
    '',
    'type conclaveOutEntry struct {',
    '  Ok            bool   `json:"ok"`',
    '  Deterministic bool   `json:"deterministic"`',
    '  ValRepr       string `json:"valRepr,omitempty"`',
    '  Crash         string `json:"crash,omitempty"`',
    '  Other         string `json:"other,omitempty"`',
    '  Line          int    `json:"line"`',
    '  ArgsRepr      string `json:"argsRepr"`',
    '  CallExpr      string `json:"callExpr"`',
    '  FnName        string `json:"fnName"`',
    '  ExplicitRaise bool   `json:"explicitRaise"`',
    '}',
    '',
    'func TestConclaveDiffFuzz(t *testing.T) {',
    '  outcomes := map[string]conclaveOutEntry{}',
    ...callBlocks,
    '  raw, err := json.Marshal(outcomes)',
    '  if err == nil {',
    `    _ = os.WriteFile(${JSON.stringify(outPath)}, raw, 0644)`,
    '  }',
    '}'
  ].join('\n');

  await fs.writeFile(testFileAbs, goHarness, 'utf8');
  try {
    await runCmdAsync(pkgDir, goBin, ['test', '-run', '^TestConclaveDiffFuzz$', '-count=1', '.'], input.timeoutMs, input.extraEnv);
    if (!fsSync.existsSync(outPath)) return { bugs: [], outcomes: {} };
    const raw = await fs.readFile(outPath, 'utf8');
    const outcomes = JSON.parse(raw) as Record<string, NativeFuzzOutcomeEntry>;
    const bugs: ProvenProductionBug[] = [];
    const seen = new Set<string>();
    for (const o of Object.values(outcomes)) {
      if (!o.ok && o.crash && !o.explicitRaise) {
        const sig = `${o.fnName}:${o.crash.slice(0, 60)}`;
        if (seen.has(sig) || bugs.length >= 3) continue;
        seen.add(sig);
        bugs.push({
          filePath: input.filePath,
          line: o.line ?? 1,
          title: `Unhandled Go panic in \`${o.fnName}()\``,
          bugClass: 'active_fuzz_go_panic',
          explanation: `Calling \`${o.fnName}(${o.argsRepr ?? ''})\` triggers an unhandled Go \`${o.crash}\`.`,
          reproLanguage: 'go',
          reproCode: `func TestConclavePanicRepro(t *testing.T) {\n\t_, _ = ${o.fnName}(${o.argsRepr ?? ''})\n}`,
          source: 'active_fuzzer',
          verdict: 'PROVEN_PRODUCTION_BUG',
          failureKind: 'UNHANDLED_EXCEPTION',
          errorSignature: o.crash.slice(0, 220),
          reproOutputExcerpt: o.crash.slice(0, 400),
          durationMs: 1
        });
      }
    }
    return { bugs, outcomes };
  } catch {
    return { bugs: [], outcomes: {} };
  } finally {
    await fs.rm(testFileAbs, { force: true }).catch(() => undefined);
    await fs.rm(outPath, { force: true }).catch(() => undefined);
  }
}

interface RustTargetFn {
  name: string;
  implType?: string;
  qualifiedName: string;
  line: number;
  params: Array<{ name: string; type: string }>;
  isResult: boolean;
}

function parseRustParams(paramStr: string): Array<{ name: string; type: string }> | null {
  const trimmed = paramStr.trim();
  if (!trimmed || /\bself\b/.test(trimmed)) return null;
  const parts = trimmed.split(',').map((s) => s.trim()).filter(Boolean);
  const supported = new Set(['&str', 'String', 'i32', 'i64', 'isize', 'u32', 'u64', 'usize', 'bool', 'f64']);
  const out: Array<{ name: string; type: string }> = [];
  for (const p of parts) {
    const colon = p.indexOf(':');
    if (colon < 0) return null;
    const name = p.slice(0, colon).trim().replace(/^mut\s+/, '');
    const type = p.slice(colon + 1).trim().replace(/^&'_\s+/, '&');
    if (!supported.has(type)) return null;
    out.push({ name, type });
  }
  return out;
}

function extractRustTargets(
  content: string,
  scopedLines?: Set<number>,
  targetNames?: Set<string>
): RustTargetFn[] {
  const implSpans: Array<{ typeName: string; start: number; end: number }> = [];
  const implRx = /^[ \t]*impl\s+([A-Z][A-Za-z0-9_]*)\s*\{/gm;
  let im: RegExpExecArray | null;
  while ((im = implRx.exec(content)) !== null) {
    const openBrace = im.index + im[0].length - 1;
    const endIdx = findMatchingBraceEnd(content, openBrace);
    if (endIdx > openBrace) {
      implSpans.push({ typeName: im[1]!, start: openBrace, end: endIdx });
    }
  }

  const targets: RustTargetFn[] = [];
  const fnRx = /^[ \t]*pub\s+(?:const\s+)?fn\s+([a-z_][a-zA-Z0-9_]*)\s*\(([^)]*)\)\s*->\s*([^{\n]+)\{/gm;
  let m: RegExpExecArray | null;
  while ((m = fnRx.exec(content)) !== null) {
    const name = m[1]!;
    const enclosing = implSpans.find((sp) => m!.index > sp.start && m!.index < sp.end);
    const implType = enclosing?.typeName;
    const qualifiedName = implType ? `${implType}::${name}` : name;
    if (targetNames && !targetNames.has(name) && !targetNames.has(qualifiedName)) continue;
    const openBrace = m.index + m[0].length - 1;
    const endIdx = findMatchingBraceEnd(content, openBrace);
    if (endIdx < 0) continue;
    const startLine = content.slice(0, m.index).split('\n').length;
    const endLine = content.slice(0, endIdx).split('\n').length;
    if (scopedLines && scopedLines.size > 0 && !targetNames) {
      let overlaps = false;
      for (const ln of scopedLines) {
        if (ln >= startLine && ln <= endLine) {
          overlaps = true;
          break;
        }
      }
      if (!overlaps) continue;
    }
    const params = parseRustParams(m[2]!);
    if (!params || params.length === 0 || params.length > 2) continue;
    const retRaw = m[3]!.trim();
    const isResult = /^(?:std::result::|core::result::)?Result\s*</.test(retRaw);
    targets.push({ name, implType, qualifiedName, line: startLine, params, isResult });
    if (targets.length >= 6) break;
  }
  return targets;
}

function rustSeedsForType(t: string, seeds?: { seedStrings: string[]; seedNumbers: number[] }): string[] {
  const uniq = (arr: string[]) => Array.from(new Set(arr));
  const strSeeds = (seeds?.seedStrings ?? []).slice(0, 6).map((s) => JSON.stringify(s));
  const numSeeds = (seeds?.seedNumbers ?? []).filter((n) => Number.isInteger(n)).slice(0, 4).map((n) => String(n));
  if (t === '&str') {
    return uniq(['""', '"   "', '"1.0.0"', '"0.0.0"', '"foobar"', '"a/b"', ...strSeeds]).slice(0, 10);
  }
  if (t === 'String') {
    return uniq(['"".to_string()', '"1.0.0".to_string()', '"foobar".to_string()', ...strSeeds.slice(0, 4).map((s) => `${s}.to_string()`)]).slice(0, 8);
  }
  if (t === 'bool') return ['true', 'false'];
  if (t === 'i32' || t === 'i64' || t === 'isize') return uniq(['0', '-1', '1', '100', ...numSeeds]).slice(0, 6);
  if (t === 'u32' || t === 'u64' || t === 'usize') return ['0', '1', '100'];
  if (t === 'f64') return ['0.0', '-1.0', '1.5'];
  return [];
}

export async function runRustFuzzPass(input: {
  workerDir: string;
  filePath: string;
  content: string;
  scopedLines?: Set<number>;
  seeds?: { seedStrings: string[]; seedNumbers: number[] };
  targetNames?: Set<string>;
  timeoutMs: number;
  extraEnv?: Record<string, string>;
}): Promise<{ bugs: ProvenProductionBug[]; outcomes: Record<string, NativeFuzzOutcomeEntry> }> {
  const cargoBin = discoverCargoBinary();
  if (!cargoBin) return { bugs: [], outcomes: {} };

  const targets = extractRustTargets(input.content, input.scopedLines, input.targetNames);
  if (targets.length === 0) return { bugs: [], outcomes: {} };

  const targetAbs = path.resolve(input.workerDir, input.filePath);
  const outPath = path.join(input.workerDir, '.conclave_rs_fuzz_out.json');

  const cases: Array<{ key: string; fn: RustTargetFn; argsCode: string }> = [];
  for (const fn of targets) {
    const pools = fn.params.map((p) => rustSeedsForType(p.type, input.seeds));
    if (pools.some((p) => p.length === 0)) continue;
    if (pools.length === 1) {
      for (const a of pools[0]!.slice(0, 10)) {
        cases.push({ key: `${fn.qualifiedName}(${a})`, fn, argsCode: a });
      }
    } else if (pools.length === 2) {
      for (const a of pools[0]!.slice(0, 4)) {
        for (const b of pools[1]!.slice(0, 4)) {
          cases.push({ key: `${fn.qualifiedName}(${a}, ${b})`, fn, argsCode: `${a}, ${b}` });
        }
      }
    }
  }
  if (cases.length === 0) return { bugs: [], outcomes: {} };

  const caseLines = cases.map((c) => {
    const callTarget = c.fn.implType ? `super::${c.fn.implType}::${c.fn.name}` : `super::${c.fn.name}`;
    const invoke = c.fn.isResult
      ? `match ${callTarget}(${c.argsCode}) { Ok(v) => (true, format!("{:?}", v), String::new(), false), Err(e) => (false, String::new(), format!("{:?}", e), true) }`
      : `{ let v = ${callTarget}(${c.argsCode}); (true, format!("{:?}", v), String::new(), false) }`;
    return [
      `        {`,
      `            let res = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| { ${invoke} }));`,
      `            match res {`,
      `                Ok((ok, val, other, exp)) => entries.push((${JSON.stringify(c.key)}, ${JSON.stringify(c.fn.qualifiedName)}, ${JSON.stringify(c.argsCode)}, ${c.fn.line}usize, ok, val, String::new(), other, exp)),`,
      `                Err(p) => {`,
      `                    let msg = p.downcast_ref::<&str>().map(|s| s.to_string()).or_else(|| p.downcast_ref::<String>().cloned()).unwrap_or_else(|| "panic".to_string());`,
      `                    entries.push((${JSON.stringify(c.key)}, ${JSON.stringify(c.fn.qualifiedName)}, ${JSON.stringify(c.argsCode)}, ${c.fn.line}usize, false, String::new(), format!("panic: {}", msg), String::new(), false));`,
      `                }`,
      `            }`,
      `        }`
    ].join('\n');
  });

  const rustMod = [
    '',
    '#[cfg(test)]',
    'mod __conclave_diff_fuzz_mod {',
    '    #[allow(unused_extern_crates)]',
    '    extern crate std;',
    '    use std::format;',
    '    use std::string::{String, ToString};',
    '    use std::vec::Vec;',
    '    fn __esc(s: &str) -> String {',
    '        let mut out = String::with_capacity(s.len() + 2);',
    '        out.push(\'"\');',
    '        for ch in s.chars().take(140) {',
    '            match ch {',
    '                \'"\' => out.push_str("\\\\\\""),',
    '                \'\\\\\' => out.push_str("\\\\\\\\"),',
    '                \'\\n\' => out.push_str("\\\\n"),',
    '                \'\\r\' => out.push_str("\\\\r"),',
    '                \'\\t\' => out.push_str("\\\\t"),',
    '                c if (c as u32) < 0x20 => out.push(\' \'),',
    '                c => out.push(c),',
    '            }',
    '        }',
    '        out.push(\'"\');',
    '        out',
    '    }',
    '    #[test]',
    '    fn __conclave_diff_fuzz_run() {',
    '        let mut entries: Vec<(&str, &str, &str, usize, bool, String, String, String, bool)> = Vec::new();',
    ...caseLines,
    '        let mut json = String::from("{");',
    '        for (idx, (k, fn_name, args, line, ok, val, crash, other, exp)) in entries.iter().enumerate() {',
    '            if idx > 0 { json.push(\',\'); }',
    '            json.push_str(&format!("{}:{{\\"ok\\":{},\\"deterministic\\":true,\\"valRepr\\":{},\\"crash\\":{},\\"other\\":{},\\"line\\":{},\\"argsRepr\\":{},\\"callExpr\\":{},\\"fnName\\":{},\\"explicitRaise\\":{}}}", __esc(k), ok, __esc(val), __esc(crash), __esc(other), line, __esc(args), __esc(fn_name), __esc(fn_name), exp));',
    '        }',
    '        json.push(\'}\');',
    `        let _ = std::fs::write(${JSON.stringify(outPath)}, json);`,
    '    }',
    '}'
  ].join('\n');

  const original = await fs.readFile(targetAbs, 'utf8');
  await fs.writeFile(targetAbs, original + rustMod, 'utf8');
  try {
    await runCmdAsync(
      input.workerDir,
      cargoBin,
      ['test', '--lib', '__conclave_diff_fuzz_run', '--', '--nocapture'],
      input.timeoutMs,
      input.extraEnv
    );
    if (!fsSync.existsSync(outPath)) return { bugs: [], outcomes: {} };
    const raw = await fs.readFile(outPath, 'utf8');
    const outcomes = JSON.parse(raw) as Record<string, NativeFuzzOutcomeEntry>;
    const bugs: ProvenProductionBug[] = [];
    const seen = new Set<string>();
    for (const o of Object.values(outcomes)) {
      if (!o.ok && o.crash && !o.explicitRaise) {
        const sig = `${o.fnName}:${o.crash.slice(0, 60)}`;
        if (seen.has(sig) || bugs.length >= 3) continue;
        seen.add(sig);
        bugs.push({
          filePath: input.filePath,
          line: o.line ?? 1,
          title: `Unhandled Rust panic in \`${o.fnName}()\``,
          bugClass: 'active_fuzz_rust_panic',
          explanation: `Calling \`${o.fnName}(${o.argsRepr ?? ''})\` triggers an unhandled Rust \`${o.crash}\`.`,
          reproLanguage: 'rust',
          reproCode: `#[test]\nfn test_conclave_panic_repro() {\n    let _ = ${o.fnName}(${o.argsRepr ?? ''});\n}`,
          source: 'active_fuzzer',
          verdict: 'PROVEN_PRODUCTION_BUG',
          failureKind: 'UNHANDLED_EXCEPTION',
          errorSignature: o.crash.slice(0, 220),
          reproOutputExcerpt: o.crash.slice(0, 400),
          durationMs: 1
        });
      }
    }
    return { bugs, outcomes };
  } catch {
    return { bugs: [], outcomes: {} };
  } finally {
    await fs.writeFile(targetAbs, original, 'utf8').catch(() => undefined);
    await fs.rm(outPath, { force: true }).catch(() => undefined);
  }
}

export function buildGoRustDifferentialWitnessTest(input: {
  filePath: string;
  fnName: string;
  argsRepr: string;
  baseSummary: string;
  prValRepr?: string | null;
  prOk: boolean;
}): string {
  if (input.filePath.endsWith('.go')) {
    return [
      `func TestConclaveDiff_${input.fnName}(t *testing.T) {`,
      `    // Base ${input.baseSummary}; PR returned ${input.prValRepr ?? 'error'}`,
      `    got := fmt.Sprintf("%#v", ${input.fnName}(${input.argsRepr}))`,
      `    if got != ${JSON.stringify(input.prValRepr ?? '')} {`,
      `        t.Fatalf("unexpected behavior for ${input.fnName}(${input.argsRepr}): got %s", got)`,
      `    }`,
      `}`
    ].join('\n');
  }
  return [
    `#[test]`,
    `fn test_conclave_diff_${input.fnName.replace(/[^a-zA-Z0-9_]/g, '_')}() {`,
    `    // Base ${input.baseSummary}; PR returned ${input.prValRepr ?? 'Err'}`,
    `    let got = format!("{:?}", ${input.fnName}(${input.argsRepr}));`,
    `    assert_eq!(got, ${JSON.stringify(input.prValRepr ?? '')});`,
    `}`
  ].join('\n');
}
