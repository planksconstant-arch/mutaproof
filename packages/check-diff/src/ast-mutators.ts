/**
 * Diff-Scoped AST Mutation Extractors (TypeScript/JavaScript + Python) & Python Toolchain Discovery.
 *
 * Strictly focused on extracting surgical diff-scoped AST mutant sites and filtering trivial/logging
 * noise — zero redundant SAST or full-repo scanning bloat.
 */

import { execFile, execFileSync } from 'node:child_process';
import fsSync from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import ts from 'typescript';

const execFileAsync = promisify(execFile);

export function normalizePath(filePath: string): string {
  return filePath.replace(/\\/g, '/').replace(/^\.\//, '');
}

export interface ProjectMutantSite {
  mutantId: string;
  filePath: string;
  line: number;
  operatorKind:
    | 'relational_boundary'
    | 'equality_inversion'
    | 'logical_swap'
    | 'arithmetic_swap'
    | 'degenerate_arithmetic_probe'
    | 'boolean_flip'
    | 'branch_disable';
  originalText: string;
  mutatedText: string;
  startOffset: number;
  endOffset: number;
}

export interface PythonToolchainInfo {
  pythonBin?: string;
  pythonVersion?: string;
  pytestPythonBin?: string;
  pytestVersion?: string;
}

let cachedToolchain: PythonToolchainInfo | undefined;

function probeExecutable(bin: string, args: string[]): { ok: boolean; stdout: string } {
  try {
    const out = execFileSync(bin, args, {
      encoding: 'utf8',
      timeout: 5000,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    return { ok: true, stdout: out.trim() };
  } catch {
    return { ok: false, stdout: '' };
  }
}

/**
 * Discovers real Python 3 + `pytest` binaries on POSIX and Windows
 * (including standard Windows `%LOCALAPPDATA%\Programs\Python\Python3*` user installs).
 */
export function discoverPythonToolchain(forceRefresh = false): PythonToolchainInfo {
  if (cachedToolchain && !forceRefresh) {
    return cachedToolchain;
  }

  const info: PythonToolchainInfo = {};
  const pyCandidates: string[] = [];
  if (process.env.CONCLAVE_PYTHON_BIN?.trim()) {
    pyCandidates.push(process.env.CONCLAVE_PYTHON_BIN.trim());
  }
  pyCandidates.push('python3', 'python');

  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA ?? path.join(os.homedir(), 'AppData', 'Local');
    const pyRoot = path.join(localAppData, 'Programs', 'Python');
    try {
      const dirs = fsSync
        .readdirSync(pyRoot)
        .filter((d) => /^Python3\d+$/i.test(d))
        .sort()
        .reverse();
      for (const d of dirs) {
        pyCandidates.push(path.join(pyRoot, d, 'python.exe'));
      }
    } catch {
      // Directory not present
    }
    for (const ver of ['Python313', 'Python312', 'Python311', 'Python310']) {
      pyCandidates.push(path.join('C:\\', ver, 'python.exe'));
    }
  }

  const workingPythons: Array<{ bin: string; version: string }> = [];
  const seenBins = new Set<string>();
  for (const cand of pyCandidates) {
    const key = cand.toLowerCase();
    if (seenBins.has(key)) continue;
    seenBins.add(key);
    const res = probeExecutable(cand, ['--version']);
    if (res.ok && /Python\s+3\./i.test(res.stdout)) {
      workingPythons.push({ bin: cand, version: res.stdout });
    }
  }

  if (workingPythons.length > 0) {
    info.pythonBin = workingPythons[0]!.bin;
    info.pythonVersion = workingPythons[0]!.version;
    for (const py of workingPythons) {
      const pt = probeExecutable(py.bin, ['-m', 'pytest', '--version']);
      if (pt.ok) {
        info.pytestPythonBin = py.bin;
        info.pytestVersion = pt.stdout.split(/\r?\n/)[0]?.trim();
        info.pythonBin = py.bin;
        info.pythonVersion = py.version;
        break;
      }
    }
  }

  cachedToolchain = info;
  return info;
}

const PYTHON_MUTANT_EXTRACTOR_SCRIPT = String.raw`
import ast, json, sys

COMPARE_MAP = {
    ast.Gt: (">", ">=", "relational_boundary"),
    ast.GtE: (">=", ">", "relational_boundary"),
    ast.Lt: ("<", "<=", "relational_boundary"),
    ast.LtE: ("<=", "<", "relational_boundary"),
    ast.Eq: ("==", "!=", "equality_inversion"),
    ast.NotEq: ("!=", "==", "equality_inversion"),
    ast.Is: ("is", "is not", "equality_inversion"),
    ast.IsNot: ("is not", "is", "equality_inversion"),
    ast.In: ("in", "not in", "equality_inversion"),
    ast.NotIn: ("not in", "in", "equality_inversion"),
}

def line_starts(src):
    starts = [0]
    for i, ch in enumerate(src):
        if ch == "\n":
            starts.append(i + 1)
    return starts

def to_offset(starts, lineno, col_bytes, src_lines):
    line_str = src_lines[lineno - 1]
    prefix_chars = len(line_str.encode("utf-8")[:col_bytes].decode("utf-8", errors="ignore"))
    return starts[lineno - 1] + prefix_chars

def extract_for_file(rel_path, src, allowed_lines, max_remaining):
    sites = []
    try:
        tree = ast.parse(src, filename=rel_path)
    except SyntaxError:
        return sites

    starts = line_starts(src)
    src_lines = src.splitlines(keepends=True)

    def in_scope(lineno):
        return (not allowed_lines) or (lineno in allowed_lines)

    def add_site(lineno, kind, orig, mutated, s_off, e_off):
        if len(sites) >= max_remaining * 3:
            return
        if s_off < 0 or e_off <= s_off or src[s_off:e_off] != orig:
            return
        sites.append({
            "filePath": rel_path,
            "line": lineno,
            "operatorKind": kind,
            "originalText": orig,
            "mutatedText": mutated,
            "startOffset": s_off,
            "endOffset": e_off,
        })

    BINOP_MAP = {
        ast.Sub: ("-", "+"),
        ast.Add: ("+", "-"),
        ast.Mult: ("*", "//"),
        ast.FloorDiv: ("//", "*"),
        ast.Div: ("/", "*"),
        ast.Mod: ("%", "+"),
        ast.Pow: ("**", "*"),
        ast.BitOr: ("|", "&"),
        ast.BitAnd: ("&", "|"),
        ast.BitXor: ("^", "|"),
        ast.LShift: ("<<", ">>"),
        ast.RShift: (">>", "<<"),
    }

    for node in ast.walk(tree):
        if len(sites) >= max_remaining * 2:
            break

        if isinstance(node, ast.If) and in_scope(node.lineno):
            t = node.test
            is_meta_guard = (
                (isinstance(t, ast.Name) and t.id == "TYPE_CHECKING")
                or (isinstance(t, ast.Attribute) and t.attr == "TYPE_CHECKING")
                or (isinstance(t, ast.Constant) and isinstance(t.value, bool))
                or ("__main__" in (ast.unparse(t) if hasattr(ast, "unparse") else ""))
            )
            if not is_meta_guard and getattr(t, "end_lineno", None):
                t_start = to_offset(starts, t.lineno, t.col_offset, src_lines)
                t_end = to_offset(starts, t.end_lineno, t.end_col_offset, src_lines)
                orig_expr = src[t_start:t_end]
                if orig_expr and orig_expr != "False" and "\n" not in orig_expr:
                    add_site(node.lineno, "branch_disable", orig_expr, "False", t_start, t_end)

        if isinstance(node, ast.Compare) and len(node.ops) >= 1 and len(node.comparators) == len(node.ops):
            prev = node.left
            for op, comp in zip(node.ops, node.comparators):
                info = COMPARE_MAP.get(type(op))
                op_line = getattr(prev, "end_lineno", node.lineno)
                if info and (in_scope(node.lineno) or in_scope(op_line)):
                    orig, mutated, kind = info
                    left_end = to_offset(starts, prev.end_lineno, prev.end_col_offset, src_lines)
                    right_start = to_offset(starts, comp.lineno, comp.col_offset, src_lines)
                    between = src[left_end:right_start]
                    idx = between.find(orig)
                    if idx != -1:
                        s_off = left_end + idx
                        add_site(op_line, kind, orig, mutated, s_off, s_off + len(orig))
                prev = comp

        elif isinstance(node, ast.BoolOp) and len(node.values) >= 2:
            if isinstance(node.op, ast.And):
                orig, mutated = "and", "or"
            elif isinstance(node.op, ast.Or):
                orig, mutated = "or", "and"
            else:
                continue
            if in_scope(node.lineno):
                left_end = to_offset(starts, node.values[0].end_lineno, node.values[0].end_col_offset, src_lines)
                right_start = to_offset(starts, node.values[1].lineno, node.values[1].col_offset, src_lines)
                between = src[left_end:right_start]
                idx = between.find(orig)
                if idx != -1:
                    s_off = left_end + idx
                    add_site(node.lineno, "logical_swap", orig, mutated, s_off, s_off + len(orig))

        elif isinstance(node, ast.BinOp) and type(node.op) in BINOP_MAP:
            if in_scope(node.lineno):
                orig, mutated = BINOP_MAP[type(node.op)]
                left_end = to_offset(starts, node.left.end_lineno, node.left.end_col_offset, src_lines)
                right_start = to_offset(starts, node.right.lineno, node.right.col_offset, src_lines)
                between = src[left_end:right_start]
                idx = between.find(orig)
                if idx != -1:
                    s_off = left_end + idx
                    add_site(node.lineno, "arithmetic_swap", orig, mutated, s_off, s_off + len(orig))
                    # Degenerate algebraic fixed-point probe (e.g., x * 2 -> x ** 2 has identical outputs on x in {0, 2},
                    # catching tautological single-point AI tests while ANY non-fixed-point input like 3/5/100 kills it in O(1)!).
                    if isinstance(node.op, ast.Mult) and isinstance(node.right, ast.Constant) and node.right.value in (2, 2.0):
                        add_site(node.lineno, "degenerate_arithmetic_probe", "*", "**", s_off, s_off + 1)
                    elif isinstance(node.op, ast.Pow) and isinstance(node.right, ast.Constant) and node.right.value in (2, 2.0):
                        add_site(node.lineno, "degenerate_arithmetic_probe", "**", "*", s_off, s_off + 2)

        elif isinstance(node, ast.Constant) and isinstance(node.value, bool):
            if in_scope(node.lineno):
                orig = "True" if node.value else "False"
                mutated = "False" if node.value else "True"
                s_off = to_offset(starts, node.lineno, node.col_offset, src_lines)
                add_site(node.lineno, "boolean_flip", orig, mutated, s_off, s_off + len(orig))

        elif isinstance(node, ast.UnaryOp) and isinstance(node.op, ast.Not):
            if in_scope(node.lineno):
                s_off = to_offset(starts, node.lineno, node.col_offset, src_lines)
                if src[s_off:s_off + 4] == "not ":
                    add_site(node.lineno, "boolean_flip", "not ", "", s_off, s_off + 4)

    # Prioritize branch_disable & degenerate_arithmetic_probe first so high-signal probes never get truncated
    sites.sort(key=lambda x: (0 if x["operatorKind"] == "branch_disable" else (1 if x["operatorKind"] == "degenerate_arithmetic_probe" else 2), x["startOffset"], x["line"]))
    return sites[:max_remaining]

req = json.loads(sys.stdin.read())
files = req["files"]
changed = req.get("changedLines", {})
max_mutants = int(req.get("maxMutants", 16))
all_sites = []
for rel, code in files.items():
    if len(all_sites) >= max_mutants:
        break
    allowed = set(changed.get(rel, []))
    all_sites.extend(extract_for_file(rel, code, allowed, max_mutants - len(all_sites)))
print(json.dumps(all_sites))
`;

export function extractPythonDiffScopedMutants(
  filesContent: Record<string, string>,
  changedLinesByFile?: Record<string, Set<number>>,
  maxMutants = 16,
  startIdIndex = 0
): ProjectMutantSite[] {
  const pyFiles: Record<string, string> = {};
  for (const [rawRel, code] of Object.entries(filesContent)) {
    const filePath = normalizePath(rawRel);
    const base = path.posix.basename(filePath);
    if (!filePath.endsWith('.py')) continue;
    if (base.startsWith('test_') || base.endsWith('_test.py') || base === 'conftest.py') continue;
    pyFiles[filePath] = code;
  }

  if (Object.keys(pyFiles).length === 0) return [];

  const changedSerialized: Record<string, number[]> = {};
  if (changedLinesByFile) {
    for (const [k, s] of Object.entries(changedLinesByFile)) {
      changedSerialized[normalizePath(k)] = Array.from(s);
    }
  }

  const toolchain = discoverPythonToolchain();
  if (toolchain.pythonBin) {
    try {
      const stdout = execFileSync(toolchain.pythonBin, ['-c', PYTHON_MUTANT_EXTRACTOR_SCRIPT], {
        input: JSON.stringify({
          files: pyFiles,
          changedLines: changedSerialized,
          maxMutants
        }),
        encoding: 'utf8',
        timeout: 15_000,
        windowsHide: true,
        maxBuffer: 8 * 1024 * 1024
      });
      const rawSites = JSON.parse(stdout.trim() || '[]') as Array<Omit<ProjectMutantSite, 'mutantId'>>;
      return rawSites.slice(0, maxMutants).map((s, idx) => ({
        ...s,
        mutantId: `mut_${startIdIndex + idx + 1}`
      }));
    } catch {
      // Fall through to deterministic line-aware fallback
    }
  }

  const fallbackSites: ProjectMutantSite[] = [];
  const tokenPairs: Array<{
    rx: RegExp;
    orig: string;
    mutated: string;
    kind: ProjectMutantSite['operatorKind'];
  }> = [
    { rx: />=/g, orig: '>=', mutated: '>', kind: 'relational_boundary' },
    { rx: /<=/g, orig: '<=', mutated: '<', kind: 'relational_boundary' },
    { rx: /(?<![<>!=])>(?!=)/g, orig: '>', mutated: '>=', kind: 'relational_boundary' },
    { rx: /(?<![<>!=])<(?!=)/g, orig: '<', mutated: '<=', kind: 'relational_boundary' },
    { rx: /==/g, orig: '==', mutated: '!=', kind: 'equality_inversion' },
    { rx: /!=/g, orig: '!=', mutated: '==', kind: 'equality_inversion' },
    { rx: /\bTrue\b/g, orig: 'True', mutated: 'False', kind: 'boolean_flip' },
    { rx: /\bFalse\b/g, orig: 'False', mutated: 'True', kind: 'boolean_flip' }
  ];

  for (const [filePath, code] of Object.entries(pyFiles)) {
    const allowed = changedLinesByFile?.[filePath];
    let offset = 0;
    const lines = code.split('\n');
    for (let i = 0; i < lines.length && fallbackSites.length < maxMutants; i++) {
      const lineText = lines[i]!;
      const lineNum = i + 1;
      const trimmed = lineText.trim();
      const inScope = !allowed || allowed.size === 0 || allowed.has(lineNum);
      if (
        inScope &&
        trimmed.length > 0 &&
        !trimmed.startsWith('#') &&
        !trimmed.startsWith('import ') &&
        !trimmed.startsWith('from ')
      ) {
        for (const tp of tokenPairs) {
          if (fallbackSites.length >= maxMutants) break;
          tp.rx.lastIndex = 0;
          const m = tp.rx.exec(lineText);
          if (m) {
            fallbackSites.push({
              mutantId: `mut_${startIdIndex + fallbackSites.length + 1}`,
              filePath,
              line: lineNum,
              operatorKind: tp.kind,
              originalText: tp.orig,
              mutatedText: tp.mutated,
              startOffset: offset + m.index,
              endOffset: offset + m.index + tp.orig.length
            });
          }
        }
      }
      offset += lineText.length + 1;
    }
  }

  return fallbackSites;
}

const BINARY_MUTATION_TABLE: Partial<
  Record<ts.SyntaxKind, { mutated: string; kind: ProjectMutantSite['operatorKind'] }>
> = {
  [ts.SyntaxKind.GreaterThanToken]: { mutated: '>=', kind: 'relational_boundary' },
  [ts.SyntaxKind.GreaterThanEqualsToken]: { mutated: '>', kind: 'relational_boundary' },
  [ts.SyntaxKind.LessThanToken]: { mutated: '<=', kind: 'relational_boundary' },
  [ts.SyntaxKind.LessThanEqualsToken]: { mutated: '<', kind: 'relational_boundary' },
  [ts.SyntaxKind.EqualsEqualsEqualsToken]: { mutated: '!==', kind: 'equality_inversion' },
  [ts.SyntaxKind.ExclamationEqualsEqualsToken]: { mutated: '===', kind: 'equality_inversion' },
  [ts.SyntaxKind.EqualsEqualsToken]: { mutated: '!=', kind: 'equality_inversion' },
  [ts.SyntaxKind.ExclamationEqualsToken]: { mutated: '==', kind: 'equality_inversion' },
  [ts.SyntaxKind.AmpersandAmpersandToken]: { mutated: '||', kind: 'logical_swap' },
  [ts.SyntaxKind.BarBarToken]: { mutated: '&&', kind: 'logical_swap' },
  [ts.SyntaxKind.QuestionQuestionToken]: { mutated: '&&', kind: 'logical_swap' },
  [ts.SyntaxKind.MinusToken]: { mutated: '+', kind: 'arithmetic_swap' },
  [ts.SyntaxKind.AsteriskToken]: { mutated: '/', kind: 'arithmetic_swap' },
  [ts.SyntaxKind.SlashToken]: { mutated: '*', kind: 'arithmetic_swap' },
  [ts.SyntaxKind.PercentToken]: { mutated: '+', kind: 'arithmetic_swap' },
  [ts.SyntaxKind.AsteriskAsteriskToken]: { mutated: '*', kind: 'arithmetic_swap' }
};

export function parseUnifiedDiffChangedLines(unifiedDiff: string): Record<string, Set<number>> {
  const map: Record<string, Set<number>> = {};
  let currentFile: string | undefined;

  for (const line of unifiedDiff.split(/\r?\n/)) {
    if (line.startsWith('+++ b/')) {
      currentFile = normalizePath(line.slice(6).trim());
      if (!map[currentFile]) map[currentFile] = new Set();
    } else if (currentFile && line.startsWith('@@ ')) {
      const match = /\+(\d+)(?:,(\d+))?/.exec(line);
      if (match) {
        const startLine = Number(match[1]);
        const count = match[2] !== undefined ? Number(match[2]) : 1;
        if (count === 0) {
          // Pure deletion hunk: anchor to surrounding line so deleted guards/escapes stay in diff scope
          map[currentFile]!.add(Math.max(1, startLine));
        } else {
          for (let i = 0; i < count; i++) {
            map[currentFile]!.add(startLine + i);
          }
        }
      }
    }
  }
  return map;
}

export async function extractGitDiffScope(
  workspaceRoot: string,
  baseRef = 'HEAD'
): Promise<{ changedFiles: string[]; changedLinesByFile: Record<string, Set<number>> }> {
  const root = path.resolve(workspaceRoot);
  const changedLinesByFile: Record<string, Set<number>> = {};
  const mergeDiff = (diffOut: string): void => {
    const parsed = parseUnifiedDiffChangedLines(diffOut);
    for (const [f, lines] of Object.entries(parsed)) {
      if (!changedLinesByFile[f]) changedLinesByFile[f] = new Set();
      for (const ln of lines) changedLinesByFile[f]!.add(ln);
    }
  };

  try {
    const { stdout } = await execFileAsync('git', ['diff', '--unified=0', baseRef], {
      cwd: root,
      timeout: 8000,
      windowsHide: true,
      maxBuffer: 8 * 1024 * 1024
    });
    mergeDiff(stdout);
  } catch {
    try {
      const { stdout } = await execFileAsync('git', ['diff', '--unified=0'], {
        cwd: root,
        timeout: 8000,
        windowsHide: true,
        maxBuffer: 8 * 1024 * 1024
      });
      mergeDiff(stdout);
    } catch {
      // Not a git repo or empty diff
    }
  }

  try {
    const { stdout: untracked } = await execFileAsync(
      'git',
      ['ls-files', '--others', '--exclude-standard'],
      { cwd: root, timeout: 5000, windowsHide: true }
    );
    for (const raw of untracked.split(/\r?\n/)) {
      const rel = normalizePath(raw.trim());
      if (rel && /\.(?:ts|tsx|js|jsx|mjs|cjs|py|go|rs|rb|java)$/.test(rel) && !changedLinesByFile[rel]) {
        changedLinesByFile[rel] = new Set();
      }
    }
  } catch {
    // Ignore outside git repo
  }

  const changedFiles = Object.keys(changedLinesByFile)
    .filter(
      (f) =>
        /\.(?:ts|tsx|js|jsx|mjs|cjs|py|go|rs|rb|java)$/.test(f) &&
        !/\.test\.|\.spec\.|_test\.(?:py|go|rb)$|_spec\.rb$|test_[^/]+\.py$|Tests?\.java$/.test(f)
    )
    .sort();

  return { changedFiles, changedLinesByFile };
}

export function classifyTrivialOrEquivalentMutant(
  lineText: string,
  originalText: string
): string | null {
  const trimmed = lineText.trim();
  if (/conclave-no-mutate|no-mutate/i.test(trimmed)) {
    return 'explicit_no_mutate_pragma';
  }
  if (
    /^(?:console\.(?:log|warn|error|info|debug|trace)|logger\.\w+|logging\.\w+|print\s*\(|warnings\.warn\s*\(|process\.std(?:out|err)\.write\s*\()/.test(
      trimmed
    )
  ) {
    return 'logging_or_telemetry_statement';
  }
  if (
    (originalText === 'true' || originalText === 'false') &&
    /\b(?:windowsHide|silent|verbose|color|noColor|pretty)\s*:\s*(?:true|false)\b/.test(trimmed)
  ) {
    return 'cosmetic_option_boolean';
  }
  if (originalText === '<' && /(?:\.length|\blen\s*\([^)]+\))\s*<\s*0\b/.test(trimmed)) {
    return 'tautological_negative_length_check';
  }
  return null;
}

export function extractDiffScopedAstMutants(
  filesContent: Record<string, string>,
  changedLinesByFile?: Record<string, Set<number>>,
  maxMutants = 16
): ProjectMutantSite[] {
  const sites: ProjectMutantSite[] = [];

  for (const [rawRel, code] of Object.entries(filesContent)) {
    const filePath = normalizePath(rawRel);
    if (!/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(filePath) || /\.test\.|\.spec\./.test(filePath)) {
      continue;
    }

    const allowedLines = changedLinesByFile?.[filePath];
    const sf = ts.createSourceFile(filePath, code, ts.ScriptTarget.Latest, true);

    const visit = (node: ts.Node): void => {
      if (sites.length >= maxMutants) return;
      if (
        ts.isImportDeclaration(node) ||
        ts.isTypeNode(node) ||
        ts.isInterfaceDeclaration(node) ||
        ts.isTypeAliasDeclaration(node)
      ) {
        return;
      }

      const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
      const inDiffScope = !allowedLines || allowedLines.size === 0 || allowedLines.has(line);

      if (inDiffScope && ts.isIfStatement(node)) {
        const exprText = node.expression.getText(sf);
        if (exprText && exprText !== 'false' && exprText !== 'true' && !exprText.includes('\n')) {
          sites.push({
            mutantId: `mut_${sites.length + 1}`,
            filePath,
            line,
            operatorKind: 'branch_disable',
            originalText: exprText,
            mutatedText: 'false',
            startOffset: node.expression.getStart(sf),
            endOffset: node.expression.getEnd()
          });
        }
      }

      if (inDiffScope && ts.isBinaryExpression(node)) {
        const op = node.operatorToken;
        const entry = BINARY_MUTATION_TABLE[op.kind];
        if (entry) {
          sites.push({
            mutantId: `mut_${sites.length + 1}`,
            filePath,
            line,
            operatorKind: entry.kind,
            originalText: op.getText(sf),
            mutatedText: entry.mutated,
            startOffset: op.getStart(sf),
            endOffset: op.getEnd()
          });
          if (
            sites.length < maxMutants &&
            op.kind === ts.SyntaxKind.AsteriskToken &&
            ts.isNumericLiteral(node.right) &&
            Number(node.right.text) === 2
          ) {
            sites.push({
              mutantId: `mut_${sites.length + 1}`,
              filePath,
              line,
              operatorKind: 'degenerate_arithmetic_probe',
              originalText: '*',
              mutatedText: '**',
              startOffset: op.getStart(sf),
              endOffset: op.getEnd()
            });
          } else if (
            sites.length < maxMutants &&
            op.kind === ts.SyntaxKind.AsteriskAsteriskToken &&
            ts.isNumericLiteral(node.right) &&
            Number(node.right.text) === 2
          ) {
            sites.push({
              mutantId: `mut_${sites.length + 1}`,
              filePath,
              line,
              operatorKind: 'degenerate_arithmetic_probe',
              originalText: '**',
              mutatedText: '*',
              startOffset: op.getStart(sf),
              endOffset: op.getEnd()
            });
          }
        }
      } else if (
        inDiffScope &&
        (node.kind === ts.SyntaxKind.TrueKeyword || node.kind === ts.SyntaxKind.FalseKeyword)
      ) {
        const orig = node.getText(sf);
        sites.push({
          mutantId: `mut_${sites.length + 1}`,
          filePath,
          line,
          operatorKind: 'boolean_flip',
          originalText: orig,
          mutatedText: orig === 'true' ? 'false' : 'true',
          startOffset: node.getStart(sf),
          endOffset: node.getEnd()
        });
      } else if (
        inDiffScope &&
        ts.isPrefixUnaryExpression(node) &&
        node.operator === ts.SyntaxKind.ExclamationToken
      ) {
        sites.push({
          mutantId: `mut_${sites.length + 1}`,
          filePath,
          line,
          operatorKind: 'boolean_flip',
          originalText: '!',
          mutatedText: '',
          startOffset: node.getStart(sf),
          endOffset: node.getStart(sf) + 1
        });
      }

      ts.forEachChild(node, visit);
    };

    visit(sf);
  }

  if (sites.length < maxMutants) {
    const pyMutants = extractPythonDiffScopedMutants(
      filesContent,
      changedLinesByFile,
      maxMutants - sites.length,
      sites.length
    );
    sites.push(...pyMutants);
  }

  if (sites.length < maxMutants) {
    const goRustMutants = extractGoRustDiffScopedMutants(
      filesContent,
      changedLinesByFile,
      maxMutants - sites.length,
      sites.length
    );
    sites.push(...goRustMutants);
  }

  return sites;
}

/**
 * Diff-scoped structural operator mutator for Go (`.go`), Rust (`.rs`), Ruby (`.rb`), and Java (`.java`).
 * Masks string literals, raw strings, char literals, and line comments before locating
 * operator offsets so generated mutants stay syntactically valid across all 6 Martian Bench languages.
 */
export function extractGoRustDiffScopedMutants(
  filesContent: Record<string, string>,
  changedLinesByFile?: Record<string, Set<number>>,
  maxMutants = 16,
  startIdIndex = 0
): ProjectMutantSite[] {
  const sites: ProjectMutantSite[] = [];
  const tokenPairs: Array<{
    rx: RegExp;
    orig: string;
    mutated: string;
    kind: ProjectMutantSite['operatorKind'];
  }> = [
    { rx: />=/g, orig: '>=', mutated: '>', kind: 'relational_boundary' },
    { rx: /<=/g, orig: '<=', mutated: '<', kind: 'relational_boundary' },
    { rx: /(?<![<>!=\-:])>(?![>=])/g, orig: '>', mutated: '>=', kind: 'relational_boundary' },
    { rx: /(?<![<>!=])<(?![<=:\-])/g, orig: '<', mutated: '<=', kind: 'relational_boundary' },
    { rx: /==/g, orig: '==', mutated: '!=', kind: 'equality_inversion' },
    { rx: /!=/g, orig: '!=', mutated: '==', kind: 'equality_inversion' },
    { rx: /&&/g, orig: '&&', mutated: '||', kind: 'logical_swap' },
    { rx: /\|\|/g, orig: '||', mutated: '&&', kind: 'logical_swap' },
    { rx: /\btrue\b/g, orig: 'true', mutated: 'false', kind: 'boolean_flip' },
    { rx: /\bfalse\b/g, orig: 'false', mutated: 'true', kind: 'boolean_flip' }
  ];

  const maskNonCode = (line: string, isRuby: boolean): string => {
    let out = '';
    let inStr: '"' | '`' | "'" | null = null;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]!;
      const next = line[i + 1];
      if (!inStr && ((isRuby && ch === '#') || (!isRuby && ch === '/' && next === '/'))) {
        out += ' '.repeat(line.length - i);
        break;
      }
      if (inStr) {
        out += ' ';
        if (ch === '\\' && inStr !== '`' && i + 1 < line.length) {
          out += ' ';
          i++;
        } else if (ch === inStr) {
          inStr = null;
        }
      } else if (ch === '"' || ch === '`' || (ch === "'" && (isRuby || line[i + 2] === "'"))) {
        inStr = ch as '"' | '`' | "'";
        out += ' ';
      } else {
        out += ch;
      }
    }
    return out;
  };

  for (const [rawRel, code] of Object.entries(filesContent)) {
    if (sites.length >= maxMutants) break;
    const filePath = normalizePath(rawRel);
    if (!/\.(?:go|rs|rb|java)$/.test(filePath) || /_test\.(?:go|rs|rb)$|_spec\.rb$|Tests?\.java$/.test(filePath)) continue;
    const isRust = filePath.endsWith('.rs');
    const isRuby = filePath.endsWith('.rb');
    const isJava = filePath.endsWith('.java');
    const allowed = changedLinesByFile?.[filePath];
    const lines = code.split('\n');
    let offset = 0;
    for (let i = 0; i < lines.length && sites.length < maxMutants; i++) {
      const rawLine = lines[i]!;
      const lineNum = i + 1;
      const trimmed = rawLine.trim();
      const inScope = !allowed || allowed.size === 0 || allowed.has(lineNum);
      const isDeclOrMeta =
        !trimmed ||
        trimmed.startsWith('//') ||
        trimmed.startsWith('/*') ||
        trimmed.startsWith('*') ||
        (isRuby && trimmed.startsWith('#')) ||
        trimmed.startsWith('package ') ||
        trimmed.startsWith('import ') ||
        trimmed.startsWith('require ') ||
        trimmed.startsWith('require_relative ') ||
        trimmed.startsWith('use ') ||
        trimmed.startsWith('#[') ||
        trimmed.startsWith('@') ||
        trimmed.startsWith('pub mod ') ||
        trimmed.startsWith('mod ') ||
        /^(?:pub\s+)?(?:struct|enum|trait|type|impl)\b/.test(trimmed) ||
        /^(?:public|private|protected)?\s*(?:abstract\s+|final\s+)?(?:class|interface|enum|record)\b/.test(trimmed) ||
        /^func\b/.test(trimmed) ||
        /^def\b/.test(trimmed) ||
        /^(?:pub\s+)?(?:async\s+)?fn\b/.test(trimmed);

      if (inScope && !isDeclOrMeta) {
        const masked = maskNonCode(rawLine, isRuby);
        // Avoid mutating Rust/Java generics (`Vec<T>`, `List<String>`) or Go channel arrows (`<-`)
        for (const tp of tokenPairs) {
          if (sites.length >= maxMutants) break;
          if ((isRust || isJava) && (tp.orig === '<' || tp.orig === '>') && /[A-Za-z_]\s*<[^>]+>/.test(masked)) continue;
          tp.rx.lastIndex = 0;
          const m = tp.rx.exec(masked);
          if (m && rawLine.slice(m.index, m.index + tp.orig.length) === tp.orig) {
            sites.push({
              mutantId: `mut_${startIdIndex + sites.length + 1}`,
              filePath,
              line: lineNum,
              operatorKind: tp.kind,
              originalText: tp.orig,
              mutatedText: tp.mutated,
              startOffset: offset + m.index,
              endOffset: offset + m.index + tp.orig.length
            });
          }
        }
      }
      offset += rawLine.length + 1;
    }
  }
  return sites;
}

export function extractDiffScopedMutantsWithFilter(
  filesContent: Record<string, string>,
  changedLinesByFile?: Record<string, Set<number>>,
  maxMutants = 16
): { mutants: ProjectMutantSite[]; filteredTrivialMutantsCount: number; filteredTrivialReasons: string[] } {
  const rawSites = extractDiffScopedAstMutants(filesContent, changedLinesByFile, maxMutants * 2);
  const linesByFile: Record<string, string[]> = {};
  for (const [rawRel, code] of Object.entries(filesContent)) {
    linesByFile[normalizePath(rawRel)] = code.split(/\r?\n/);
  }
  const kept: ProjectMutantSite[] = [];
  const filteredReasons: string[] = [];
  for (const site of rawSites) {
    const lineText = linesByFile[site.filePath]?.[site.line - 1] ?? '';
    const reason = classifyTrivialOrEquivalentMutant(lineText, site.originalText);
    if (reason) {
      filteredReasons.push(`${site.filePath}:${site.line} (${reason})`);
      continue;
    }
    if (kept.length < maxMutants) {
      kept.push({ ...site, mutantId: `mut_${kept.length + 1}` });
    }
  }
  return {
    mutants: kept,
    filteredTrivialMutantsCount: filteredReasons.length,
    filteredTrivialReasons: filteredReasons
  };
}
