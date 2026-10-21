/**
 * @conclave/core — Compilable Contract-First DAG Compiler & Conflict Serializer
 * Implements ADR-0006:
 * - Validates task hierarchy & cycle freedom
 * - Enforces Single Owner Per Phase for shared config files (package.json, lockfiles, schemas)
 * - Automatically serializes tasks with overlapping writeGlobs or shared mutable resources
 * - Mechanically validates post-attempt git diff file paths against ownership.yaml writeGlobs
 */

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
 * Conservatively checks if two file globs can match the same file path.
 */
export function globsOverlap(globA: string, globB: string): boolean {
  const normA = normalizePath(globA);
  const normB = normalizePath(globB);
  if (normA === normB) return true;
  if (matchesGlob(normA, normB) || matchesGlob(normB, normA)) return true;

  const prefA = globStaticPrefix(normA);
  const prefB = globStaticPrefix(normB);
  if (prefA.startsWith(prefB) || prefB.startsWith(prefA)) {
    return true;
  }
  return false;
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
      const touchesProtected = task.writeGlobs.some((g) => matchesGlob(cfg, g) || normalizePath(g) === cfg);
      if (touchesProtected) {
        const declaredOwner = task.sharedConfigOwnerFor?.map(normalizePath).includes(cfg) ?? false;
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

  // Clone tasks so we can add conflict-serialization edges cleanly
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
      resources: t.resources ? [...t.resources] : []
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

  // 2. Automatic Conflict Serialization for overlapping writeGlobs or shared resources
  const orderedIds = rawTasks.map((t) => t.id);
  const autoSerializedEdges: SerializedConflictEdge[] = [];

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

  // 3. Compute topological parallel execution waves & verify cycle-freedom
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
