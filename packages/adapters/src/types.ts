/**
 * @conclave/adapters — Standardized Provider Adapter Contract
 * Implements docs/ADAPTER_INTERFACE.md
 */

import type { DataPolicyTier, ModelFamily, TaskType } from '@conclave/core';

export interface SubagentControlPolicy {
  disableInternalSubagents: boolean;
  maxInternalTurns?: number;
}

export interface ProviderCapabilities {
  adapterKey: string;
  displayName: string;
  family: ModelFamily;
  dataPolicyTier: DataPolicyTier;
  egressHosts: string[];
  supportedTaskTypes: TaskType[];
  supportsStreaming: boolean;
  supportsSchemaEnforcement: boolean;
  supportsCancellation: boolean;
  supportsMultiTurn: boolean;
  supportsSkillLoading: boolean;
  canDisableInternalFanout: boolean;
  maxContextTokens: number;
  pinnedVersionRange: string;
  observedVersion: string;
  officialDocsUrl: string;
  termsOfServiceUrl: string;
}

export interface TaskInput {
  runId: string;
  taskId: string;
  attemptId: string;
  prompt: string;
  workingDirectory: string;
  systemInstructions?: string;
  skillPaths?: string[];
  outputSchema?: Record<string, unknown>;
  envVars?: Record<string, string>;
  timeoutMs: number;
  maxBudgetUsd?: number;
  modelOverride?: string;
  effort?: 'low' | 'medium' | 'high';
  subagentPolicy: SubagentControlPolicy;
}

export interface TokenUsage {
  inputTokens: number;
  outputTokens: number;
  cachedTokens?: number;
  reasoningTokens?: number;
  totalTokens: number;
}

export interface CostEstimate {
  inputCostUsd: number;
  outputCostUsd: number;
  totalCostUsd: number;
  priceTableVersion: string;
}

export type TaskStatus =
  | 'success'
  | 'soft_denied'
  | 'gate_failure'
  | 'adapter_error'
  | 'timeout'
  | 'canceled'
  | 'rate_limited'
  | 'quota_exhausted'
  | 'geo_restricted';

export interface TaskResult {
  attemptId: string;
  status: TaskStatus;
  exitCode: number;
  rawStdout: string;
  rawStderr: string;
  structuredOutput?: unknown;
  filesTouched: string[];
  usage: TokenUsage;
  cost: CostEstimate;
  wallClockDurationMs: number;
  errorMessage?: string;
  retryAfterMs?: number;
}

export interface ObservedLimits {
  requestsPerMinuteLimit?: number;
  requestsRemaining?: number;
  tokensPerMinuteLimit?: number;
  tokensRemaining?: number;
  rateLimitResetAt?: Date;
  cooldownUntil?: Date;
  activeConcurrency: number;
  maxConcurrency: number;
}

export interface HealthCheckResult {
  healthy: boolean;
  version: string;
  versionMatchesPin: boolean;
  authenticated: boolean;
  regionAllowed: boolean;
  latencyMs: number;
  error?: string;
}

export interface ProgressEvent {
  attemptId: string;
  timestamp: string;
  type: 'init' | 'step' | 'tool_call' | 'tool_result' | 'heartbeat' | 'warning';
  message: string;
  rawPayload?: unknown;
}

export type ProgressCallback = (event: ProgressEvent) => void;

export interface ProviderAdapter {
  capabilities(): ProviderCapabilities;
  health(): Promise<HealthCheckResult>;
  run_task(input: TaskInput, onProgress?: ProgressCallback): Promise<TaskResult>;
  report_usage(attemptId: string): Promise<TokenUsage>;
  report_limits(): Promise<ObservedLimits>;
  cancel(attemptId: string): Promise<boolean>;
}
