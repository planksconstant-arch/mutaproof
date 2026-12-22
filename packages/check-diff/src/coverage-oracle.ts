/**
 * Zero-Dependency Diff-Scoped Line & Sub-Line Branch Coverage Oracle (`coverage-oracle.ts`).
 *
 * Piggybacks directly on the SINGLE baseline test run (zero extra test executions):
 *   - TypeScript / JavaScript: Node.js built-in `NODE_V8_COVERAGE` (exact V8 byte-offset ranges,
 *     giving sub-line branch-body coverage even for single-line `if (cond) return x;`).
 *   - Python: stdlib `sys.settrace` injected via a temporary `sitecustomize.py` filtered strictly
 *     to the 1-N changed `.py` files (`O(1)` frame rejection for all non-diff files).
 *
 * Used by Coverage-Guided `AMHR` Dominance (Conclave v12.0) to protect and promote real surviving
 * mutants on 0%-covered PR branches inside partially-tested ("weak-test agent") functions without
 * hurting specificity on fully-tested Hard Negatives.
 */

import fs from 'node:fs/promises';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizePath } from './ast-mutators.js';

export interface V8CoverageRange {
  startOffset: number;
  endOffset: number;
  count: number;
}

export interface IstanbulBranchArm {
  startLine: number;
  endLine: number;
  armIndex: number;
  branchType: string;
  count: number;
}

export interface FileCoverageRecord {
  /** 1-based line numbers executed at least once during the baseline test suite. */
  executedLines: Set<number>;
  /** Optional exact V8 byte-offset ranges (for sub-line TS/JS branch-body checks). */
  v8Ranges?: V8CoverageRange[];
  /** Optional source-mapped Istanbul branch arms (exact for Babel / ts-jest / SWC transpiled Jest repos). */
  istanbulBranches?: IstanbulBranchArm[];
}

export interface DiffCoverageMap {
  byFile: Record<string, FileCoverageRecord>;
}

export interface CoverageSession {
  kind: 'node_v8' | 'jest_istanbul' | 'python_trace';
  tempDir: string;
  outPath?: string;
  extraEnv: Record<string, string>;
  extraTestArgs?: string[];
  workerDir: string;
  targetRelToAbs: Record<string, string>;
}

const PYTHON_SITECUSTOMIZE_HOOK = [
  'import atexit, json, os, sys',
  '_out = os.environ.get("CONCLAVE_COV_OUT")',
  '_raw_targets = os.environ.get("CONCLAVE_COV_TARGETS")',
  'if _out and _raw_targets and sys.gettrace() is None:',
  '    try:',
  '        _target_list = json.loads(_raw_targets)',
  '    except Exception:',
  '        _target_list = []',
  '    # Precompute ALL normalized paths & basenames at import time BEFORE any async event loop',
  '    # or blocking-IO detector (e.g., `blockbuster` in `anyio`/`mcp-python-sdk`) activates.',
  '    # `_trace_calls` performs ZERO `os.path.*` / `os.stat` syscalls!',
  '    _targets_exact = set(_target_list)',
  '    _targets_norm = set()',
  '    _target_basenames = set()',
  '    for _p in _target_list:',
  '        _targets_exact.add(_p)',
  '        _p_slash = _p.replace("\\\\", "/").lower()',
  '        _targets_norm.add(_p_slash)',
  '        _target_basenames.add(_p_slash.rsplit("/", 1)[-1])',
  '        try:',
  '            _rp = os.path.realpath(_p)',
  '            _targets_exact.add(_rp)',
  '            _rp_slash = _rp.replace("\\\\", "/").lower()',
  '            _targets_norm.add(_rp_slash)',
  '            _target_basenames.add(_rp_slash.rsplit("/", 1)[-1])',
  '        except Exception:',
  '            pass',
  '    _seen_fn = {}',
  '    _hits = {}',
  '    _orig_trace = sys.gettrace()',
  '    def _trace_lines(frame, event, arg):',
  '        if event == "line":',
  '            fn = frame.f_code.co_filename',
  '            s = _hits.get(fn)',
  '            if s is None:',
  '                s = set()',
  '                _hits[fn] = s',
  '            s.add(frame.f_lineno)',
  '        return _trace_lines',
  '    def _trace_calls(frame, event, arg):',
  '        if event == "call":',
  '            fn = frame.f_code.co_filename',
  '            matched = _seen_fn.get(fn)',
  '            if matched is None:',
  '                if fn in _targets_exact:',
  '                    matched = True',
  '                else:',
  '                    fn_slash = fn.replace("\\\\", "/").lower()',
  '                    base = fn_slash.rsplit("/", 1)[-1]',
  '                    matched = (base in _target_basenames) and (fn_slash in _targets_norm)',
  '                _seen_fn[fn] = matched',
  '            if matched:',
  '                s = _hits.get(fn)',
  '                if s is None:',
  '                    s = set()',
  '                    _hits[fn] = s',
  '                s.add(frame.f_lineno)',
  '                return _trace_lines',
  '        return None',
  '    sys.settrace(_trace_calls)',
  '    def _conclave_dump_cov():',
  '        try:',
  '            sys.settrace(_orig_trace)',
  '            existing = {}',
  '            if os.path.exists(_out):',
  '                try:',
  '                    existing = json.loads(open(_out, "r", encoding="utf-8").read())',
  '                except Exception:',
  '                    existing = {}',
  '            for fn, lines in _hits.items():',
  '                try:',
  '                    key = os.path.realpath(fn)',
  '                except Exception:',
  '                    key = fn',
  '                prev = set(existing.get(key, []))',
  '                prev.update(lines)',
  '                existing[key] = sorted(prev)',
  '            with open(_out, "w", encoding="utf-8") as f:',
  '                json.dump(existing, f)',
  '        except Exception:',
  '            pass',
  '    atexit.register(_conclave_dump_cov)',
  ''
].join('\n');

export async function prepareBaselineCoverageSession(input: {
  workerDir: string;
  isPyProject: boolean;
  changedFilesContent: Record<string, string>;
  baseEnv?: Record<string, string>;
  testRunnerKind?: string;
  testArgs?: string[];
}): Promise<CoverageSession | null> {
  const rels = Object.keys(input.changedFilesContent).map(normalizePath);
  if (rels.length === 0) return null;

  const tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'conclave-cov-'));
  const targetRelToAbs: Record<string, string> = {};

  if (input.isPyProject) {
    const pyRels = rels.filter((r) => r.endsWith('.py'));
    if (pyRels.length === 0) {
      await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
      return null;
    }
    const targetAbsList: string[] = [];
    for (const rel of pyRels) {
      const abs = path.resolve(input.workerDir, rel);
      targetRelToAbs[rel] = abs;
      targetAbsList.push(abs);
      try {
        targetAbsList.push(fsSync.realpathSync(abs));
      } catch {
        // ignore
      }
    }
    const outPath = path.join(tempDir, 'py_cov.json');
    await fs.writeFile(path.join(tempDir, 'sitecustomize.py'), PYTHON_SITECUSTOMIZE_HOOK, 'utf8');
    const prevPyPath = input.baseEnv?.PYTHONPATH ?? process.env.PYTHONPATH ?? '';
    const newPyPath = prevPyPath ? `${tempDir}${path.delimiter}${prevPyPath}` : tempDir;
    return {
      kind: 'python_trace',
      tempDir,
      outPath,
      workerDir: input.workerDir,
      targetRelToAbs,
      extraEnv: {
        PYTHONPATH: newPyPath,
        CONCLAVE_COV_OUT: outPath,
        CONCLAVE_COV_TARGETS: JSON.stringify(Array.from(new Set(targetAbsList)))
      }
    };
  }

  const jsRels = rels.filter((r) => /\.(?:ts|tsx|js|jsx|mjs|cjs)$/.test(r));
  if (jsRels.length === 0) {
    await fs.rm(tempDir, { recursive: true, force: true }).catch(() => undefined);
    return null;
  }
  for (const rel of jsRels) {
    targetRelToAbs[rel] = path.resolve(input.workerDir, rel);
  }
  const hasExplicitCovFlag = (input.testArgs ?? []).some((a) => a.startsWith('--coverage'));
  if (input.testRunnerKind === 'jest' && !hasExplicitCovFlag) {
    const outPath = path.join(tempDir, 'jest-cov.json');
    return {
      kind: 'jest_istanbul',
      tempDir,
      outPath,
      workerDir: input.workerDir,
      targetRelToAbs,
      extraEnv: {},
      extraTestArgs: [
        '--coverage',
        '--coverageProvider=v8',
        '--coverageThreshold={}',
        '--coverageDirectory',
        tempDir,
        '--json',
        '--outputFile',
        outPath
      ]
    };
  }
  return {
    kind: 'node_v8',
    tempDir,
    workerDir: input.workerDir,
    targetRelToAbs,
    extraEnv: {
      NODE_V8_COVERAGE: tempDir
    }
  };
}

function normCaseAbs(p: string): string {
  const resolved = path.resolve(p);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function computeLineOffsets(content: string): number[] {
  const offsets: number[] = [0];
  for (let i = 0; i < content.length; i++) {
    if (content.charCodeAt(i) === 10) {
      offsets.push(i + 1);
    }
  }
  return offsets;
}

export function isV8OffsetExecuted(ranges: V8CoverageRange[], offset: number): boolean | null {
  let bestSpan = Number.POSITIVE_INFINITY;
  let bestCount: number | null = null;
  for (const r of ranges) {
    if (offset >= r.startOffset && offset < r.endOffset) {
      const span = r.endOffset - r.startOffset;
      if (span < bestSpan || (span === bestSpan && r.count > (bestCount ?? 0))) {
        bestSpan = span;
        bestCount = r.count;
      }
    }
  }
  return bestCount === null ? null : bestCount > 0;
}

export async function finalizeBaselineCoverageSession(
  session: CoverageSession | null,
  changedFilesContent: Record<string, string>
): Promise<DiffCoverageMap> {
  const byFile: Record<string, FileCoverageRecord> = {};
  if (!session) return { byFile };

  try {
    if (session.kind === 'python_trace' && session.outPath && fsSync.existsSync(session.outPath)) {
      const raw = JSON.parse(await fs.readFile(session.outPath, 'utf8')) as Record<string, number[]>;
      const absToRel = new Map<string, string>();
      for (const [rel, abs] of Object.entries(session.targetRelToAbs)) {
        absToRel.set(normCaseAbs(abs), rel);
        try {
          absToRel.set(normCaseAbs(fsSync.realpathSync(abs)), rel);
        } catch {
          // ignore
        }
      }
      for (const [fileKey, lines] of Object.entries(raw)) {
        const rel = absToRel.get(normCaseAbs(fileKey));
        if (!rel) continue;
        if (!byFile[rel]) byFile[rel] = { executedLines: new Set<number>() };
        for (const ln of lines) byFile[rel]!.executedLines.add(ln);
      }
    } else if (session.kind === 'jest_istanbul' && session.outPath && fsSync.existsSync(session.outPath)) {
      const absToRel = new Map<string, string>();
      for (const [rel, abs] of Object.entries(session.targetRelToAbs)) {
        absToRel.set(normCaseAbs(abs), rel);
        try {
          absToRel.set(normCaseAbs(fsSync.realpathSync(abs)), rel);
        } catch {
          // ignore
        }
      }
      const parsedRaw = JSON.parse(await fs.readFile(session.outPath, 'utf8')) as {
        coverageMap?: Record<
          string,
          {
            statementMap?: Record<string, { start?: { line?: number }; end?: { line?: number } }>;
            s?: Record<string, number>;
            branchMap?: Record<
              string,
              {
                type?: string;
                line?: number;
                locations?: Array<{ start?: { line?: number }; end?: { line?: number } }>;
              }
            >;
            b?: Record<string, number[]>;
          }
        >;
      } & Record<
        string,
        {
          statementMap?: Record<string, { start?: { line?: number }; end?: { line?: number } }>;
          s?: Record<string, number>;
          branchMap?: Record<
            string,
            {
              type?: string;
              line?: number;
              locations?: Array<{ start?: { line?: number }; end?: { line?: number } }>;
            }
          >;
          b?: Record<string, number[]>;
        }
      >;
      const raw = parsedRaw.coverageMap ?? parsedRaw;
      for (const [fileKey, entry] of Object.entries(raw)) {
        const rel = absToRel.get(normCaseAbs(fileKey));
        if (!rel) continue;
        const executedLines = new Set<number>();
        const sm = entry.statementMap ?? {};
        const sc = entry.s ?? {};
        for (const [sid, hitCount] of Object.entries(sc)) {
          if (hitCount > 0) {
            const loc = sm[sid];
            const sLn = loc?.start?.line;
            const eLn = loc?.end?.line ?? sLn;
            if (typeof sLn === 'number' && typeof eLn === 'number') {
              for (let ln = sLn; ln <= eLn; ln++) executedLines.add(ln);
            }
          }
        }
        const istanbulBranches: IstanbulBranchArm[] = [];
        const bm = entry.branchMap ?? {};
        const bc = entry.b ?? {};
        for (const [bid, bInfo] of Object.entries(bm)) {
          const counts = bc[bid] ?? [];
          const locs = bInfo.locations ?? [];
          for (let armIndex = 0; armIndex < Math.min(counts.length, locs.length); armIndex++) {
            const loc = locs[armIndex];
            const sLn = loc?.start?.line ?? bInfo.line;
            const eLn = loc?.end?.line ?? sLn;
            if (typeof sLn === 'number' && typeof eLn === 'number') {
              istanbulBranches.push({
                startLine: sLn,
                endLine: eLn,
                armIndex,
                branchType: String(bInfo.type ?? 'branch'),
                count: Number(counts[armIndex] ?? 0)
              });
            }
          }
        }
        byFile[rel] = { executedLines, istanbulBranches };
      }
    } else if (session.kind === 'node_v8') {
      const absToRel = new Map<string, string>();
      for (const [rel, abs] of Object.entries(session.targetRelToAbs)) {
        absToRel.set(normCaseAbs(abs), rel);
        try {
          absToRel.set(normCaseAbs(fsSync.realpathSync(abs)), rel);
        } catch {
          // ignore
        }
      }
      const files = await fs.readdir(session.tempDir).catch(() => [] as string[]);
      const rangesByRel = new Map<string, V8CoverageRange[]>();

      for (const f of files) {
        if (!f.endsWith('.json')) continue;
        try {
          const parsed = JSON.parse(await fs.readFile(path.join(session.tempDir, f), 'utf8')) as {
            result?: Array<{
              url?: string;
              functions?: Array<{ ranges?: V8CoverageRange[] }>;
            }>;
          };
          for (const script of parsed.result ?? []) {
            if (!script.url || !script.url.startsWith('file:')) continue;
            let fsPath: string;
            try {
              fsPath = fileURLToPath(script.url);
            } catch {
              continue;
            }
            const rel = absToRel.get(normCaseAbs(fsPath));
            if (!rel) continue;
            const bucket = rangesByRel.get(rel) ?? [];
            for (const fn of script.functions ?? []) {
              for (const rg of fn.ranges ?? []) {
                bucket.push(rg);
              }
            }
            rangesByRel.set(rel, bucket);
          }
        } catch {
          // ignore malformed partial file
        }
      }

      for (const [rel, ranges] of rangesByRel.entries()) {
        if (ranges.length === 0) continue;
        const content = changedFilesContent[rel] ?? '';
        const lines = content.split(/\r?\n/);
        const lineOffsets = computeLineOffsets(content);
        const executedLines = new Set<number>();

        for (let i = 0; i < lines.length; i++) {
          const lineText = lines[i]!;
          const trimmed = lineText.trim();
          if (!trimmed || trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed === '{' || trimmed === '}') {
            continue;
          }
          const leadingWs = lineText.length - lineText.trimStart().length;
          const probeOffset = (lineOffsets[i] ?? 0) + leadingWs;
          const hit = isV8OffsetExecuted(ranges, probeOffset);
          if (hit === true) {
            executedLines.add(i + 1);
          }
        }
        byFile[rel] = { executedLines, v8Ranges: ranges };
      }
    }
  } finally {
    await fs.rm(session.tempDir, { recursive: true, force: true }).catch(() => undefined);
  }

  return { byFile };
}

/**
 * Identifies pure defensive null/empty/type/platform/vendor guards (e.g., `if x is None:`, `if not x:`,
 * `if (!x)`, `if (typeof x !== 'string')`, `if/elif isinstance(...)`, `if connection.vendor == 'oracle':`,
 * `if sys.platform == ...`) so well-tested features with defensive or environment-gated guards do not
 * suffer false-positive alerts when whole-function AMHR is already KILLED.
 */
export function isTrivialNullOrTypeGuard(lineText: string): boolean {
  const t = lineText.trim();
  if (/^(?:el)?if\s+(?:not\s+[A-Za-z_][\w.]*|[A-Za-z_][\w.]*\s+is\s+(?:not\s+)?None)\s*:/.test(t)) return true;
  if (/^(?:el)?if\s+(?:not\s+)?(?:isinstance|hasattr|getattr|callable)\s*\(/.test(t)) return true;
  if (/^(?:el)?if\s+['"][^'"]+['"]\s+(?:not\s+)?in\s+(?:kwargs|options|extra_context)\b/.test(t)) return true;
  if (/\b(?:connection\.vendor|sys\.platform|process\.platform|os\.name|platform\.system\s*\(\s*\)|typeof\s+window)\b/.test(t)) {
    return true;
  }
  if (/^(?:else\s+)?if\s*\(\s*(?:![A-Za-z_$][\w$.]*|[A-Za-z_$][\w$.]*\s*(?:===?|!==?)\s*(?:null|undefined))\s*\)/.test(t)) return true;
  if (/^(?:else\s+)?if\s*\(\s*typeof\s+/.test(t)) return true;
  return false;
}

/**
 * Identifies pure defensive error/re-raise or parent-class delegation fallback bodies
 * (`raise`, `throw`, `return super()...`, `return self.generic_visit(...)`, `return NotImplemented`,
 * `pass`, `continue`, `break`) inside functions whose whole-function AMHR was already KILLED.
 */
export function isDefensiveFallbackBody(lineText: string): boolean {
  const t = lineText.trim();
  if (/^(?:raise\b|throw\b|pass\b|continue\b|break\b)/.test(t)) return true;
  if (/^return\s+(?:super\s*\(|self\.generic_visit\s*\(|NotImplemented\b)/.test(t)) return true;
  return false;
}

/**
 * Given a TS/JS `if (...) <stmt>` or `if (...) { <stmt> }` starting on `line1Based`, finds the exact
 * byte offset of the first executable statement inside the `then`-branch body.
 */
function findTsIfThenBodyOffset(content: string, line1Based: number): number | null {
  const lineOffsets = computeLineOffsets(content);
  const startOfLine = lineOffsets[Math.max(0, line1Based - 1)];
  if (typeof startOfLine !== 'number') return null;
  const ifIdx = content.indexOf('if', startOfLine);
  if (ifIdx === -1) return null;
  const openParen = content.indexOf('(', ifIdx);
  if (openParen === -1) return null;

  let depth = 0;
  let closeParen = -1;
  for (let i = openParen; i < content.length; i++) {
    const ch = content[i];
    if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) {
        closeParen = i;
        break;
      }
    }
  }
  if (closeParen === -1) return null;

  let pos = closeParen + 1;
  while (pos < content.length) {
    const ch = content[pos]!;
    if (/\s/.test(ch) || ch === '{') {
      pos++;
      continue;
    }
    if (ch === '/' && content[pos + 1] === '/') {
      const nl = content.indexOf('\n', pos);
      if (nl === -1) return null;
      pos = nl + 1;
      continue;
    }
    return pos;
  }
  return null;
}

/**
 * Checks whether a surviving diff-scoped mutant sits on a mechanically proven 0%-covered
 * PR line or `if`-branch body (excluding pure defensive null/type guards).
 */
export function isMutantOnUncoveredDiffBranch(input: {
  filePath: string;
  line: number;
  category: string;
  startOffset?: number;
  origContent: string;
  coverage?: DiffCoverageMap;
}): { uncovered: boolean; reason?: string } {
  const cov = input.coverage?.byFile[normalizePath(input.filePath)];
  if (!cov || cov.executedLines.size === 0) {
    // No coverage collected for this file -> never guess or hallucinate 0% coverage!
    return { uncovered: false };
  }

  const lines = input.origContent.split(/\r?\n/);
  const lineText = lines[Math.max(0, input.line - 1)] ?? '';
  if (isTrivialNullOrTypeGuard(lineText) || isDefensiveFallbackBody(lineText)) {
    return { uncovered: false };
  }

  const isIfLine = /^\s*(?:el)?if\b/.test(lineText);

  // 0. Source-mapped Istanbul branch & statement coverage (exact for Babel / ts-jest / SWC transpiled Jest repos!):
  if (cov.istanbulBranches) {
    if (!cov.executedLines.has(input.line)) {
      return { uncovered: true, reason: `0% source-mapped Istanbul line coverage (line ${input.line})` };
    }
    if (isIfLine || input.category === 'missing_guard') {
      const zeroThenArm = cov.istanbulBranches.find(
        (b) =>
          b.count === 0 &&
          b.armIndex === 0 &&
          (b.branchType === 'if' || b.branchType === 'branch') &&
          b.startLine >= input.line &&
          b.startLine <= input.line + 2
      );
      if (zeroThenArm) {
        return {
          uncovered: true,
          reason: `0% source-mapped Istanbul branch-body coverage (line ${zeroThenArm.startLine})`
        };
      }
      // Also check multi-line `if (...) {\n  stmt;\n}` body line execution
      const ifIndent = lineText.length - lineText.trimStart().length;
      if (!/return\b|throw\b/.test(lineText.slice(lineText.indexOf(')') + 1))) {
        for (let ln = input.line + 1; ln <= Math.min(lines.length, input.line + 4); ln++) {
          const bodyLine = lines[ln - 1] ?? '';
          const trimmed = bodyLine.trim();
          if (!trimmed || trimmed === '{' || trimmed === '}' || trimmed.startsWith('//')) continue;
          const bodyIndent = bodyLine.length - bodyLine.trimStart().length;
          if (bodyIndent <= ifIndent) break;
          if (!cov.executedLines.has(ln)) {
            return { uncovered: true, reason: `0% source-mapped Istanbul branch-body coverage (line ${ln})` };
          }
          break;
        }
      }
    }
    return { uncovered: false };
  }

  // 1. Sub-line V8 byte-offset check (TS/JS): accurately separates `if (cond)` from `return ...;` on the SAME line!
  if (cov.v8Ranges && cov.v8Ranges.length > 0) {
    if (isIfLine || input.category === 'missing_guard') {
      const bodyOffset = findTsIfThenBodyOffset(input.origContent, input.line);
      if (bodyOffset !== null) {
        const hit = isV8OffsetExecuted(cov.v8Ranges, bodyOffset);
        if (hit === false) {
          return { uncovered: true, reason: '0% V8 branch-body coverage' };
        }
      }
    }
    if (typeof input.startOffset === 'number') {
      const hit = isV8OffsetExecuted(cov.v8Ranges, input.startOffset);
      if (hit === false) {
        return { uncovered: true, reason: '0% V8 byte-offset coverage' };
      }
    }
    return { uncovered: false };
  }

  // 2. Python line-level check: for `if cond:` lines, inspect the first indented executable body line!
  if (isIfLine || input.category === 'missing_guard') {
    const ifIndent = lineText.length - lineText.trimStart().length;
    for (let ln = input.line + 1; ln <= Math.min(lines.length, input.line + 6); ln++) {
      const bodyLine = lines[ln - 1] ?? '';
      const trimmed = bodyLine.trim();
      if (!trimmed || trimmed.startsWith('#')) continue;
      const bodyIndent = bodyLine.length - bodyLine.trimStart().length;
      if (bodyIndent <= ifIndent) break;
      if (!cov.executedLines.has(ln)) {
        if (isDefensiveFallbackBody(bodyLine)) return { uncovered: false };
        return { uncovered: true, reason: `0% Python branch-body coverage (line ${ln})` };
      }
      break;
    }
  }

  if (!cov.executedLines.has(input.line)) {
    return { uncovered: true, reason: `0% line coverage (line ${input.line})` };
  }

  return { uncovered: false };
}
