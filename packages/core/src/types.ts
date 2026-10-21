/**
 * @conclave/core — Domain Types for Conclave Engineering Brain Layer
 */

export type ModelFamily =
  | 'anthropic'
  | 'openai'
  | 'google'
  | 'xai'
  | 'meta'
  | 'other';

export type DataPolicyTier =
  | 'zero_retention_api'
  | 'standard_api'
  | 'contributor_or_unpaid'
  | 'local_oauth';

export type TaskType =
  | 'plan'
  | 'core_logic'
  | 'database'
  | 'ui'
  | 'test'
  | 'critic'
  | 'tiebreaker'
  | 'site_study_spec';

export type RunStatus =
  | 'intake'
  | 'contracting'
  | 'contract_review'
  | 'scheduling'
  | 'executing'
  | 'gating'
  | 'integrating'
  | 'done'
  | 'halted'
  | 'failed';

export interface ContractArtifact {
  runId: string;
  version: number;
  /** Relative path -> file content written into contract/ or stub paths before workers fork */
  files: Record<string, string>;
  /** OpenAPI or TypeScript interface specification summary */
  interfaceSummary: string;
  /** Whether tsc --noEmit passed on the contract stubs before workers forked */
  compiledCleanly: boolean;
  compilerOutput?: string;
}

export interface TaskNode {
  id: string;
  title: string;
  prompt: string;
  type: TaskType;
  parentId?: string;
  depth: number;
  /** Glob patterns this task is permitted to create or modify */
  writeGlobs: string[];
  /** Glob patterns this task reads as context */
  readOnlyGlobs: string[];
  /** Logical shared resources (e.g. 'db_migrations', 'lockfile', 'package_json') */
  resources?: string[];
  /** Explicit upstream task dependencies */
  deps: string[];
  /** Designated single owner for shared config files in this phase */
  sharedConfigOwnerFor?: string[];
  /** Preferred adapter key override (otherwise selected by router) */
  preferredAdapter?: string;
  estimatedTokens?: number;
  estimatedCostUsd?: number;
}

export interface SerializedConflictEdge {
  fromTaskId: string;
  toTaskId: string;
  reason: string;
}

export interface CompiledTaskDAG {
  tasks: Map<string, TaskNode>;
  /** Automatically added dependency edges due to overlapping writeGlobs or shared resources */
  autoSerializedEdges: SerializedConflictEdge[];
  /** Parallel execution waves in topological order (tasks in the same wave are conflict-free) */
  waves: string[][];
}

export interface BudgetLimits {
  maxTokens: number;
  maxCostUsd: number;
  maxWallClockMs: number;
  maxDepth: number;
  maxFanout: number;
}

export interface BudgetSnapshot {
  budgetId: string;
  parentBudgetId?: string;
  limits: BudgetLimits;
  reservedTokens: number;
  reservedCostUsd: number;
  settledTokens: number;
  settledCostUsd: number;
}

export interface PreRunDisclosureItem {
  taskId: string;
  taskTitle: string;
  adapterKey: string;
  modelFamily: ModelFamily;
  dataPolicyTier: DataPolicyTier;
  egressHosts: string[];
  filesSentGlobs: string[];
  estimatedCostUsd: number;
  warnings: string[];
}

export interface PreRunDisclosureManifest {
  runId: string;
  generatedAt: string;
  excludedProviders: string[];
  items: PreRunDisclosureItem[];
  totalEstimatedCostUsd: number;
  requiresWarningAck: boolean;
}

export interface GateCheckResult {
  gateName: 'ownership_check' | 'contract_check' | 'typecheck' | 'lint' | 'test' | 'build';
  passed: boolean;
  exitCode: number;
  stdout: string;
  stderr: string;
  durationMs: number;
}

export interface GateSuiteReport {
  attemptId: string;
  taskId: string;
  allPassed: boolean;
  checks: GateCheckResult[];
  totalDurationMs: number;
}

export interface TaskDiffSummary {
  taskId: string;
  attemptId: string;
  adapterKey: string;
  branchName: string;
  filesTouched: string[];
  unifiedDiff: string;
  gateReport: GateSuiteReport;
  wallClockMs: number;
  tokensUsed: number;
  costUsd: number;
}

export interface UnifiedDiffReport {
  runId: string;
  status: RunStatus;
  baseSha: string;
  integratedSha?: string;
  contractCompiledCleanly: boolean;
  autoSerializedConflicts: SerializedConflictEdge[];
  wavesExecuted: string[][];
  taskSummaries: TaskDiffSummary[];
  combinedUnifiedDiff: string;
  integratedGateReport?: GateSuiteReport;
  totalWallClockMs: number;
  totalTokens: number;
  totalCostUsd: number;
}

export interface AuditEvent {
  seq: number;
  runId: string;
  timestamp: string;
  actor: string;
  type: string;
  payload: Record<string, unknown>;
  prevHash: string;
  hash: string;
}
