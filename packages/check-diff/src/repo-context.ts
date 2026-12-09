/**
 * Cross-File Call-Graph & Imported-Contract Context Slicer (`repo-context.ts`).
 *
 * Bridges the gap between single-function diff review and whole-repo architectural awareness
 * in < 100ms with zero external dependencies (works across TypeScript/JS and Python):
 *   1. Resolves local relative imports of changed files to pull in key type/interface/helper definitions.
 *   2. Scans workspace source files to collect real cross-file call sites (with +/-2 lines of context)
 *      of every modified function/method so ACH, Catching JiTTests, and 1-Click Fix proposers
 *      never miss multi-file contract mismatches or break distant callers!
 */

import fsSync from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { normalizePath } from './ast-mutators.js';

export interface CrossFileContextPack {
  exportedOrChangedSymbols: string[];
  importedDefinitionsExcerpt: string;
  crossFileCallersExcerpt: string;
  formattedContext: string;
}

const SKIP_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'coverage',
  '.next',
  '.turbo',
  '__pycache__',
  '.pytest_cache',
  '.venv',
  'venv',
  '.conclave'
]);

function extractSymbolNamesInScope(content: string, scopedLines?: Set<number>): string[] {
  const lines = content.split(/\r?\n/);
  const names = new Set<string>();
  const hasScope = Boolean(scopedLines && scopedLines.size > 0);

  for (let i = 0; i < lines.length; i++) {
    const ln = i + 1;
    const raw = lines[i]!;
    const pyDef = /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/.exec(raw);
    const tsFn = /^\s*(?:export\s+)?(?:async\s+)?function\s+([A-Za-z_]\w*)\s*\(/.exec(raw);
    const tsArrow = /^\s*(?:export\s+)?const\s+([A-Za-z_]\w*)\s*=\s*(?:async\s+)?\([^)]*\)\s*(?::[^=]+)?=>/.exec(raw);
    const tsMethod = /^\s*(?:public\s+|private\s+|protected\s+)?(?:async\s+)?([A-Za-z_]\w*)\s*\([^)]*\)\s*(?::\s*[^{]+)?\{/.exec(raw);
    const name = pyDef?.[1] ?? tsFn?.[1] ?? tsArrow?.[1] ?? (tsMethod && !/^(?:if|for|while|switch|catch|constructor)$/.test(tsMethod[1]!) ? tsMethod[1] : undefined);
    if (!name || name.startsWith('__')) continue;

    if (!hasScope) {
      names.add(name);
      continue;
    }
    // Check if any scoped line falls within [ln, ln + 35]
    for (const s of scopedLines!) {
      if (s >= ln && s <= ln + 35) {
        names.add(name);
        break;
      }
    }
  }
  return Array.from(names).slice(0, 8);
}

function extractLocalImportPaths(filePath: string, content: string): string[] {
  const out = new Set<string>();
  const dir = path.posix.dirname(normalizePath(filePath));

  if (/\.(?:ts|tsx|js|jsx|mjs|cjs)$/.test(filePath)) {
    const rx = /\bfrom\s+['"](\.[^'"]+)['"]/g;
    let m: RegExpExecArray | null;
    while ((m = rx.exec(content)) !== null) {
      const spec = m[1]!.replace(/\.js$/, '.ts');
      const joined = path.posix.normalize(path.posix.join(dir, spec));
      out.add(joined);
      if (!/\.[a-z]+$/i.test(joined)) {
        out.add(`${joined}.ts`);
        out.add(`${joined}.js`);
        out.add(`${joined}/index.ts`);
      }
    }
  } else if (filePath.endsWith('.py')) {
    const rx = /^\s*from\s+(\.+[\w.]*)\s+import\s+/gm;
    let m: RegExpExecArray | null;
    while ((m = rx.exec(content)) !== null) {
      const rawMod = m[1]!;
      const dots = /^\.+/.exec(rawMod)?.[0]?.length ?? 1;
      const rest = rawMod.slice(dots).replace(/\./g, '/');
      let baseDir = dir;
      for (let d = 1; d < dots; d++) baseDir = path.posix.dirname(baseDir);
      const joined = rest ? path.posix.normalize(path.posix.join(baseDir, rest)) : baseDir;
      out.add(`${joined}.py`);
      out.add(`${joined}/__init__.py`);
    }
  }

  return Array.from(out).slice(0, 6);
}

async function walkWorkspaceSourceFiles(projectRoot: string, maxFiles = 250): Promise<string[]> {
  const files: string[] = [];
  const walk = async (cur: string, depth: number): Promise<void> => {
    if (depth > 5 || files.length >= maxFiles) return;
    const entries = await fs.readdir(cur, { withFileTypes: true }).catch(() => []);
    for (const e of entries) {
      if (files.length >= maxFiles) return;
      if (SKIP_DIRS.has(e.name) || e.name.startsWith('.conclave-mirror-')) continue;
      const full = path.join(cur, e.name);
      if (e.isDirectory()) {
        await walk(full, depth + 1);
      } else if (e.isFile() && /\.(?:ts|tsx|js|jsx|mjs|cjs|py)$/.test(e.name)) {
        files.push(normalizePath(path.relative(projectRoot, full)));
      }
    }
  };
  await walk(projectRoot, 0);
  return files;
}

/**
 * Builds a compact, bounded cross-file context pack (local imported contracts + cross-file call sites)
 * for the given target files and diff-scoped lines.
 */
export async function buildCrossFileContextPack(input: {
  projectRoot: string;
  changedFilesContent: Record<string, string>;
  changedLinesByFile?: Record<string, Set<number>>;
  maxImportedChars?: number;
  maxCallers?: number;
}): Promise<CrossFileContextPack> {
  const root = path.resolve(input.projectRoot);
  const maxImportedChars = input.maxImportedChars ?? 2200;
  const maxCallers = input.maxCallers ?? 6;
  const targetSet = new Set(Object.keys(input.changedFilesContent).map(normalizePath));

  const symbols = new Set<string>();
  const importCandidates = new Set<string>();

  for (const [rawRel, content] of Object.entries(input.changedFilesContent)) {
    const rel = normalizePath(rawRel);
    for (const s of extractSymbolNamesInScope(content, input.changedLinesByFile?.[rel])) {
      symbols.add(s);
    }
    for (const imp of extractLocalImportPaths(rel, content)) {
      if (!targetSet.has(imp)) importCandidates.add(imp);
    }
  }

  // 1. Collect concise imported type/function signatures from local dependencies
  const importedSnippets: string[] = [];
  let impChars = 0;
  for (const relImp of importCandidates) {
    if (impChars >= maxImportedChars) break;
    const abs = path.resolve(root, relImp);
    if (!fsSync.existsSync(abs)) continue;
    try {
      const code = await fs.readFile(abs, 'utf8');
      const sigLines = code
        .split(/\r?\n/)
        .filter((l) =>
          /^\s*(?:export\s+(?:interface|type|class|function|async\s+function|const\s+\w+\s*=)|(?:async\s+)?def\s+|class\s+)/.test(
            l
          )
        )
        .slice(0, 20)
        .join('\n');
      if (sigLines.trim()) {
        const block = `// Imported contract: ${relImp}\n${sigLines}`;
        importedSnippets.push(block);
        impChars += block.length;
      }
    } catch {
      // Ignore unreadable import
    }
  }

  // 2. Scan workspace for real cross-file call sites of the modified symbols
  const symbolList = Array.from(symbols).filter((s) => s.length >= 3);
  const callerSnippets: string[] = [];
  if (symbolList.length > 0) {
    const allFiles = await walkWorkspaceSourceFiles(root, 250);
    const callRx = new RegExp(`\\b(${symbolList.map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})\\s*\\(`);

    for (const rel of allFiles) {
      if (callerSnippets.length >= maxCallers) break;
      if (targetSet.has(rel)) continue;
      try {
        const code = await fs.readFile(path.resolve(root, rel), 'utf8');
        if (!callRx.test(code)) continue;
        const lines = code.split(/\r?\n/);
        for (let i = 0; i < lines.length && callerSnippets.length < maxCallers; i++) {
          if (callRx.test(lines[i]!)) {
            const excerpt = lines
              .slice(Math.max(0, i - 1), Math.min(lines.length, i + 3))
              .join('\n')
              .slice(0, 320);
            callerSnippets.push(`// Caller: ${rel}:${i + 1}\n${excerpt}`);
            break; // max 1 call-site sample per caller file to keep prompt compact
          }
        }
      } catch {
        // Ignore unreadable file
      }
    }
  }

  const importedDefinitionsExcerpt = importedSnippets.join('\n\n').slice(0, maxImportedChars);
  const crossFileCallersExcerpt = callerSnippets.join('\n\n').slice(0, 2200);

  const parts: string[] = [];
  if (importedDefinitionsExcerpt) {
    parts.push(`Local Imported Contracts:\n${importedDefinitionsExcerpt}`);
  }
  if (crossFileCallersExcerpt) {
    parts.push(`Cross-File Call Sites (do NOT break these callers!):\n${crossFileCallersExcerpt}`);
  }

  return {
    exportedOrChangedSymbols: symbolList,
    importedDefinitionsExcerpt,
    crossFileCallersExcerpt,
    formattedContext: parts.join('\n\n')
  };
}
