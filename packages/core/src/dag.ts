/**
 * @conclave/core — Compilable Contract-First DAG Compiler, Conflict Serializer & Boundary Verifier
 * Implements ADR-0006:
 * - Validates task hierarchy & cycle freedom
 * - Enforces Single Owner Per Phase for shared config files (package.json, lockfiles, schemas)
 * - Sound prefix + suffix + segment glob intersection (no false serialization on disjoint extensions)
 * - Symbol-level producer/consumer dataflow dependency inference (exportsSymbols / importsSymbols)
 * - Automatically serializes tasks with overlapping writeGlobs or shared mutable resources
 * - Mechanically validates post-attempt git diff file paths AND module import/contract boundaries
 */

import path from 'node:path';
import type { CompiledTaskDAG, SerializedConflictEdge, TaskNode } from './types.js';

export const PROTECTED_SHARED_CONFIGS = [
  'package.json',
  'pnpm-lock.yaml',
  'package-lock.json',
  'yarn.lock',
  'tsconfig.json',
  'tsconfig.base.json',
  'schema.sql',
  'prisma/schema.prisma'
] as const;

/**
 * Normalizes Windows backslashes to POSIX forward slashes and strips leading `./`
 */
export function normalizePath(p: string): string {
  return p.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
}

/**
 * Converts a glob pattern (supporting `**`, `*`, `?`) into a RegExp.
 */
export function globToRegExp(glob: string): RegExp {
  const norm = normalizePath(glob);
  let regexStr = '^';
  let i = 0;
  while (i < norm.length) {
    const ch = norm[i]!;
    if (ch === '*') {
      if (norm[i + 1] === '*') {
        if (norm[i + 2] === '/') {
          regexStr += '(?:.+/)?';
          i += 3;
          continue;
        }
        regexStr += '.*';
        i += 2;
        continue;
      }
      regexStr += '[^/]*';
      i += 1;
      continue;
    }
    if (ch === '?') {
      regexStr += '[^/]';
      i += 1;
      continue;
    }
    if ('.+^$()[]{}|\\'.includes(ch)) {
      regexStr += '\\' + ch;
    } else {
      regexStr += ch;
    }
    i += 1;
  }
  regexStr += '$';
  return new RegExp(regexStr);
}

export function matchesGlob(filePath: string, glob: string): boolean {
  const normFile = normalizePath(filePath);
  return globToRegExp(glob).test(normFile);
}

export function matchesAnyGlob(filePath: string, globs: string[]): boolean {
  return globs.some((g) => matchesGlob(filePath, g));
}

/**
 * Extracts static prefix directory/file stem before any wildcard `*` or `?`.
 */
function globStaticPrefix(glob: string): string {
  const norm = normalizePath(glob);
  const wildcardIdx = norm.search(/[*?]/);
  if (wildcardIdx === -1) return norm;
  return norm.slice(0, wildcardIdx);
}

/**
 * Extracts static suffix after the last wildcard `*` or `?`.
 */
function globStaticSuffix(glob: string): string {
  const norm = normalizePath(glob);
  let lastWildcard = -1;
  for (let i = 0; i < norm.length; i++) {
    if (norm[i] === '*' || norm[i] === '?') {
      lastWildcard = i;
    }
  }
  if (lastWildcard === -1) return norm;
  return norm.slice(lastWildcard + 1);
}

/**
 * Checks if two single path segments (neither containing `/` or `**`) can match the same segment string.
 */
function singleSegmentsOverlap(segA: string, segB: string): boolean {
  if (segA === segB) return true;
  if (matchesGlob(segA, segB) || matchesGlob(segB, segA)) return true;
  const prefA = globStaticPrefix(segA);
  const prefB = globStaticPrefix(segB);
  if (!(prefA.startsWith(prefB) || prefB.startsWith(prefA))) {
    return false;
  }
  const suffA = globStaticSuffix(segA);
  const suffB = globStaticSuffix(segB);
  if (!(suffA.endsWith(suffB) || suffB.endsWith(suffA))) {
    return false;
  }
  return true;
}

/**
 * Soundly checks if two file globs can match the same file path.
 * Uses static prefix compatibility + static suffix compatibility + segment-level intersection
 * so disjoint patterns like `src/**\/*.service.ts` and `src/**\/*.test.ts` do not falsely collide.
 */
export function globsOverlap(globA: string, globB: string): boolean {
  const normA = normalizePath(globA);
  const normB = normalizePath(globB);
  if (normA === normB) return true;
  if (matchesGlob(normA, normB) || matchesGlob(normB, normA)) return true;

  const prefA = globStaticPrefix(normA);
  const prefB = globStaticPrefix(normB);
  const prefixesCompatible = prefA.startsWith(prefB) || prefB.startsWith(prefA);
  if (!prefixesCompatible) {
    return false;
  }

  const suffA = globStaticSuffix(normA);
  const suffB = globStaticSuffix(normB);
  const suffixesCompatible = suffA.endsWith(suffB) || suffB.endsWith(suffA);
  if (!suffixesCompatible) {
    return false;
  }

  // If neither glob uses `**`, both must have the exact same segment count and overlap per segment
  if (!normA.includes('**') && !normB.includes('**')) {
    const segsA = normA.split('/');
    const segsB = normB.split('/');
    if (segsA.length !== segsB.length) {
      return false;
    }
    for (let i = 0; i < segsA.length; i++) {
      if (!singleSegmentsOverlap(segsA[i]!, segsB[i]!)) {
        return false;
      }
    }
  }

  return true;
}

export function taskWriteGlobsOverlap(a: TaskNode, b: TaskNode): string | null {
  for (const ga of a.writeGlobs) {
    for (const gb of b.writeGlobs) {
      if (globsOverlap(ga, gb)) {
        return `Overlapping write globs: "${ga}" and "${gb}"`;
      }
    }
  }
  const resA = new Set(a.resources ?? []);
  for (const r of b.resources ?? []) {
    if (resA.has(r)) {
      return `Shared mutable resource: "${r}"`;
    }
  }
  return null;
}

/**
 * Compiles a list of TaskNodes into a conflict-serialized DAG and parallel execution waves.
 */
export function compileTaskDAG(rawTasks: TaskNode[]): CompiledTaskDAG {
  if (rawTasks.length === 0) {
    throw new Error('Cannot compile an empty Task DAG.');
  }

  // 1. Validate Single Owner Per Phase for protected shared config files
  const sharedConfigOwners = new Map<string, string>();
  for (const task of rawTasks) {
    for (const cfg of PROTECTED_SHARED_CONFIGS) {
      const touchesProtected = task.writeGlobs.some(
        (g) => matchesGlob(cfg, g) || normalizePath(g) === cfg
      );
      if (touchesProtected) {
        const declaredOwner =
          task.sharedConfigOwnerFor?.map(normalizePath).includes(cfg) ?? false;
        if (!declaredOwner) {
          throw new Error(
            `Task "${task.id}" writeGlobs match protected shared config "${cfg}" without explicit sharedConfigOwnerFor declaration (ADR-0006).`
          );
        }
        const existingOwner = sharedConfigOwners.get(cfg);
        if (existingOwner && existingOwner !== task.id) {
          throw new Error(
            `Shared config "${cfg}" has multiple owners in the same phase ("${existingOwner}" and "${task.id}"). Only a single owner per phase is permitted (ADR-0006).`
          );
        }
        sharedConfigOwners.set(cfg, task.id);
      }
    }
  }

  // 2. Validate unique symbol exports across tasks in the same phase
  const symbolExporters = new Map<string, string>();
  for (const task of rawTasks) {
    for (const sym of task.exportsSymbols ?? []) {
      const existingExporter = symbolExporters.get(sym);
      if (existingExporter && existingExporter !== task.id) {
        throw new Error(
          `Symbol export collision: symbol "${sym}" is exported by both "${existingExporter}" and "${task.id}".`
        );
      }
      symbolExporters.set(sym, task.id);
    }
  }

  // Clone tasks so we can add conflict-serialization and symbol-dataflow edges cleanly
  const tasks = new Map<string, TaskNode>();
  for (const t of rawTasks) {
    if (tasks.has(t.id)) {
      throw new Error(`Duplicate task ID in DAG: "${t.id}"`);
    }
    tasks.set(t.id, {
      ...t,
      writeGlobs: [...t.writeGlobs],
      readOnlyGlobs: [...t.readOnlyGlobs],
      deps: [...t.deps],
      resources: t.resources ? [...t.resources] : [],
      exportsSymbols: t.exportsSymbols ? [...t.exportsSymbols] : [],
      importsSymbols: t.importsSymbols ? [...t.importsSymbols] : []
    });
  }

  // Validate all explicit dependencies exist
  for (const t of tasks.values()) {
    for (const dep of t.deps) {
      if (!tasks.has(dep)) {
        throw new Error(`Task "${t.id}" depends on unknown task "${dep}"`);
      }
    }
  }

  // Helper: check if path exists from u to v in current dependency graph (v depends transitively on u)
  function dependsTransitively(targetId: string, ancestorId: string): boolean {
    const visited = new Set<string>();
    const stack = [targetId];
    while (stack.length > 0) {
      const curr = stack.pop()!;
      if (curr === ancestorId) return true;
      if (visited.has(curr)) continue;
      visited.add(curr);
      const node = tasks.get(curr);
      if (node) {
        for (const d of node.deps) {
          stack.push(d);
        }
      }
    }
    return false;
  }

  const autoSerializedEdges: SerializedConflictEdge[] = [];

  // 3. Symbol-level producer -> consumer dataflow dependency inference
  for (const consumer of tasks.values()) {
    for (const sym of consumer.importsSymbols ?? []) {
      const producerId = symbolExporters.get(sym);
      if (producerId && producerId !== consumer.id) {
        if (!dependsTransitively(consumer.id, producerId)) {
          consumer.deps.push(producerId);
          autoSerializedEdges.push({
            fromTaskId: producerId,
            toTaskId: consumer.id,
            reason: `Symbol dataflow dependency: "${producerId}" exports "${sym}" imported by "${consumer.id}"`
          });
        }
      }
    }
  }

  // 4. Automatic Conflict Serialization for overlapping writeGlobs or shared resources
  const orderedIds = rawTasks.map((t) => t.id);

  for (let i = 0; i < orderedIds.length; i++) {
    for (let j = i + 1; j < orderedIds.length; j++) {
      const taskA = tasks.get(orderedIds[i]!)!;
      const taskB = tasks.get(orderedIds[j]!)!;

      const conflictReason = taskWriteGlobsOverlap(taskA, taskB);
      if (!conflictReason) continue;

      // If neither already depends on the other, serialize A -> B (B waits for A)
      const bDependsOnA = dependsTransitively(taskB.id, taskA.id);
      const aDependsOnB = dependsTransitively(taskA.id, taskB.id);

      if (!bDependsOnA && !aDependsOnB) {
        taskB.deps.push(taskA.id);
        autoSerializedEdges.push({
          fromTaskId: taskA.id,
          toTaskId: taskB.id,
          reason: conflictReason
        });
      }
    }
  }

  // 5. Compute topological parallel execution waves & verify cycle-freedom
  const remaining = new Set<string>(tasks.keys());
  const completed = new Set<string>();
  const waves: string[][] = [];

  while (remaining.size > 0) {
    const currentWave: string[] = [];
    for (const id of remaining) {
      const node = tasks.get(id)!;
      const allDepsMet = node.deps.every((d) => completed.has(d));
      if (allDepsMet) {
        currentWave.push(id);
      }
    }

    if (currentWave.length === 0) {
      throw new Error(
        `Cycle detected in Task DAG involving tasks: ${Array.from(remaining).join(', ')}`
      );
    }

    waves.push(currentWave);
    for (const id of currentWave) {
      remaining.delete(id);
      completed.add(id);
    }
  }

  return {
    tasks,
    autoSerializedEdges,
    waves
  };
}

export interface OwnershipCheckVerdict {
  valid: boolean;
  violations: string[];
}

/**
 * Mechanically checks that every modified/created file in a worker's git diff
 * falls strictly within the task's writeGlobs and never touches `contract/` or unowned shared configs.
 */
export function verifyDiffOwnership(
  task: TaskNode,
  filesTouched: string[]
): OwnershipCheckVerdict {
  const violations: string[] = [];

  for (const rawFile of filesTouched) {
    const file = normalizePath(rawFile);

    if (file.startsWith('contract/')) {
      violations.push(
        `Task "${task.id}" modified read-only contract file "${file}" (forbidden by ADR-0006).`
      );
      continue;
    }

    if ((PROTECTED_SHARED_CONFIGS as readonly string[]).includes(file)) {
      const isOwner = task.sharedConfigOwnerFor?.map(normalizePath).includes(file) ?? false;
      if (!isOwner) {
        violations.push(
          `Task "${task.id}" modified protected shared config "${file}" without phase ownership.`
        );
        continue;
      }
    }

    if (!matchesAnyGlob(file, task.writeGlobs)) {
      violations.push(
        `Task "${task.id}" modified file "${file}" outside its allowed writeGlobs [${task.writeGlobs.join(', ')}].`
      );
    }
  }

  return {
    valid: violations.length === 0,
    violations
  };
}

/**
 * Extracts exported top-level symbol identifiers (`export const X`, `export interface X`, `export type X`,
 * `export function X`, `export class X`, `export enum X`) from TypeScript/JavaScript source.
 */
export function extractExportedSymbols(sourceCode: string): string[] {
  const symbols = new Set<string>();
  const regex =
    /\bexport\s+(?:declare\s+)?(?:const|let|var|function|class|interface|type|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(sourceCode)) !== null) {
    if (match[1]) {
      symbols.add(match[1]);
    }
  }
  return Array.from(symbols);
}

/**
 * Extracts relative module specifiers from `import ... from './...'` or `export ... from './...'`.
 */
export function extractRelativeImportPaths(
  fromFileRelPath: string,
  sourceCode: string
): string[] {
  const results: string[] = [];
  const fromDir = path.posix.dirname(normalizePath(fromFileRelPath));
  const importRegex =
    /\b(?:import|export)\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?['"](\.[^'"]+)['"]/g;
  let match: RegExpExecArray | null;
  while ((match = importRegex.exec(sourceCode)) !== null) {
    const spec = match[1]!;
    const resolved = normalizePath(path.posix.normalize(path.posix.join(fromDir, spec)));
    results.push(resolved);
  }
  return results;
}

/**
 * Mechanically verifies module import boundaries and contract symbol non-shadowing:
 * 1. Workers cannot import from files outside their `writeGlobs`, `readOnlyGlobs`, or `contract/**`.
 * 2. Workers cannot re-declare/shadow top-level symbols already exported by `contract/**` files
 *    unless the task explicitly declares `exportsSymbols` for that symbol (e.g. implementing a contract stub).
 */
export function verifyModuleBoundaries(
  task: TaskNode,
  touchedFilesContent: Record<string, string>,
  contractFilesContent: Record<string, string>
): OwnershipCheckVerdict {
  const violations: string[] = [];

  // Collect all runtime constants defined in non-.d.ts `contract/**` files
  const contractSymbols = new Map<string, string>();
  const runtimeConstRegex = /\bexport\s+(?:const|let|var|enum)\s+([A-Za-z_$][A-Za-z0-9_$]*)/g;
  for (const [cPath, content] of Object.entries(contractFilesContent)) {
    const normCPath = normalizePath(cPath);
    if (!normCPath.startsWith('contract/') || normCPath.endsWith('.d.ts')) continue;
    let m: RegExpExecArray | null;
    while ((m = runtimeConstRegex.exec(content)) !== null) {
      if (m[1]) {
        contractSymbols.set(m[1], normCPath);
      }
    }
  }

  const allowedReadPatterns = [
    'contract/**',
    ...task.writeGlobs,
    ...task.readOnlyGlobs
  ];

  const declaredTaskExports = new Set(task.exportsSymbols ?? []);

  for (const [rawFilePath, content] of Object.entries(touchedFilesContent)) {
    const filePath = normalizePath(rawFilePath);

    // 1. Check relative imports stay within allowed boundaries (`contract/**`, `writeGlobs`, `readOnlyGlobs`)
    const importedRelPaths = extractRelativeImportPaths(filePath, content);
    for (const imp of importedRelPaths) {
      // Allow matching with or without .js / .ts extension normalization
      const candidatePaths = [
        imp,
        imp.replace(/\.js$/, '.ts'),
        `${imp}.ts`,
        `${imp}.js`,
        `${imp}/index.ts`,
        `${imp}/index.js`
      ];
      const allowed = candidatePaths.some((cand) =>
        matchesAnyGlob(cand, allowedReadPatterns)
      );
      if (!allowed) {
        violations.push(
          `Boundary violation in "${filePath}": relative import "${imp}" reaches outside allowed writeGlobs/readOnlyGlobs/contract.`
        );
      }
    }

    // 2. Check contract constant/type shadowing (re-exporting/re-defining a `contract/` constant/type without importing)
    const workerExports = extractExportedSymbols(content);
    for (const sym of workerExports) {
      const contractSource = contractSymbols.get(sym);
      if (contractSource && !declaredTaskExports.has(sym)) {
        violations.push(
          `Contract symbol shadowing in "${filePath}": symbol "${sym}" is already authoritatively defined in "${contractSource}". Import it from contract instead of re-declaring.`
        );
      }
    }
  }

  return {
    valid: violations.length === 0,
    violations
  };
}
