# Conclave — Provider Adapter Interface Specification

Status: **Phase 0 Specification** (Design only, no implementation code).

This document formally specifies the contract that any agent adapter (Codex, Antigravity CLI `agy`, OpenCode, Gemini API, Claude Code, etc.) must implement to participate in a Conclave orchestration.

---

## 1. Principles

1. **Isolation of Harnesses:** Conclave does not reinvent agent harnesses. An adapter acts as an unopinionated bridge translating Conclave task requests into the agent's native headless protocol (CLI or HTTP) and converting telemetry/results back into Conclave standard types.
2. **Synchronous & Asynchronous Lifecycle:** Every task invocation can be monitored, cancellation is guaranteed, and usage/cost metrics are reported accurately.
3. **No Credential Leakage:** Credentials are passed explicitly in adapter call options and never persisted to the shared filesystem or logged.
4. **Mechanical Validation:** Adapters do not decide whether work is successful; exit codes, diffs, and deterministic test gates dictate validity.

---

## 2. TypeScript Contract (Type Definitions)

```typescript
/**
 * Standard Conclave Provider Adapter Interface
 */

export type ModelFamily = 'openai' | 'google' | 'anthropic' | 'meta' | 'other';

export type TaskType = 'plan' | 'core_logic' | 'database' | 'ui' | 'test' | 'critic';

export interface ProviderCapabilities {
  name: string;
  family: ModelFamily;
  supportedTaskTypes: TaskType[];
  supportsStreaming: boolean;
  supportsSchemaEnforcement: boolean;
  supportsCancellation: boolean;
  supportsMultiTurn: boolean;
  maxContextTokens: number;
  observedVersion: string;
}

export interface TaskInput {
  taskId: string;
  attemptId: string;
  prompt: string;
  workingDirectory: string; // Absolute path to the sandboxed git worktree
  systemInstructions?: string;
  outputSchema?: Record<string, unknown>; // JSON Schema if structured output requested
  envVars?: Record<string, string>; // Ephemeral injected credentials
  timeoutMs: number;
  modelOverride?: string;
  effort?: 'low' | 'medium' | 'high';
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
}

export type TaskStatus = 
  | 'success'
  | 'gate_failure'
  | 'adapter_error'
  | 'timeout'
  | 'canceled'
  | 'rate_limited';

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
}

export interface ObservedLimits {
  requestsPerMinuteLimit?: number;
  requestsRemaining?: number;
  tokensPerMinuteLimit?: number;
  tokensRemaining?: number;
  rateLimitResetAt?: Date;
  activeConcurrency: number;
  maxConcurrency: number;
}

export interface HealthCheckResult {
  healthy: boolean;
  version: string;
  latencyMs: number;
  error?: string;
}

export interface ProgressEvent {
  attemptId: string;
  timestamp: string;
  type: 'init' | 'step' | 'tool_call' | 'tool_result' | 'heartbeat';
  message: string;
  rawPayload?: unknown;
}

export type ProgressCallback = (event: ProgressEvent) => void;

/**
 * Core Adapter Contract
 */
export interface ProviderAdapter {
  /**
   * Identifies the adapter and its technical capabilities.
   */
  capabilities(): ProviderCapabilities;

  /**
   * Verifies local CLI binary existence or remote endpoint health & credentials.
   */
  healthCheck(): Promise<HealthCheckResult>;

  /**
   * Executes a task in the target sandbox directory.
   *
   * @param input Task input parameters and sandbox path
   * @param onProgress Optional streaming callback for live progress updates
   */
  run_task(input: TaskInput, onProgress?: ProgressCallback): Promise<TaskResult>;

  /**
   * Reports live usage and estimated costs for the given task attempt.
   */
  report_usage(attemptId: string): Promise<TokenUsage>;

  /**
   * Queries or observes live rate limits, quotas, and active concurrency slots.
   */
  report_limits(): Promise<ObservedLimits>;

  /**
   * Signals the running process or server session to abort immediately.
   */
  cancel(attemptId: string): Promise<boolean>;
}
```

---

## 3. Required Methods & Semantic Behavior

### 3.1 `capabilities(): ProviderCapabilities`
- Must return static capabilities verified against current version pinning.
- Must accurately indicate whether the adapter supports structured output schemas, process cancellation, and streaming events.

### 3.2 `healthCheck(): Promise<HealthCheckResult>`
- Checks that the underlying binary is on PATH (e.g., `agy --version`, `codex --version`) or the remote daemon is answering (e.g., `GET /global/health` on `opencode serve`).
- Measures ping latency.
- Returns `healthy: false` with detailed error message if unauthenticated or missing.

### 3.3 `run_task(input: TaskInput, onProgress?): Promise<TaskResult>`
- Must launch the child process or make HTTP requests targeting **only** `input.workingDirectory`.
- Sets environment variables strictly scoped to this invocation.
- Translates `outputSchema` into the provider-specific flag:
  - Antigravity CLI: `--json-schema <path>`
  - Codex CLI: `--output-schema <path>`
  - OpenCode: Structured request payload
- Emits real-time progress events when `onProgress` is supplied.
- Always parses and returns `filesTouched` based on git diff or provider metadata.
- Must detect provider-specific edge cases (e.g. `agy` soft-deny exiting 0 despite tool permission block).

### 3.4 `report_usage(attemptId: string): Promise<TokenUsage>`
- Extracts token counts from provider telemetry (e.g., `turn.completed.usage` for Codex, `usage` envelope for `agy`).
- If token usage is not emitted during execution, computes estimates from byte stream lengths.

### 3.5 `report_limits(): Promise<ObservedLimits>`
- Returns current concurrency slots held by Conclave.
- If the provider emits standard HTTP response headers (e.g., `x-ratelimit-remaining-tokens`, `retry-after`), parses them and updates cooldown timestamps.

### 3.6 `cancel(attemptId: string): Promise<boolean>`
- For CLI processes: sends `SIGINT` (or `SIGTERM` if unresponsive after grace period).
- For OpenCode: issues `POST /session/:id/abort`.
- Ensures orphaned child processes or open ports are completely cleaned up.
