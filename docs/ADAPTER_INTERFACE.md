# Conclave — Provider Adapter Interface Specification

Status: **Phase 0 Specification** (Design only, no implementation code).  
Related: [PROVIDERS.md](./PROVIDERS.md) · [ADR-0010](./adr/0010-adapter-version-pinning.md) · [ADR-0012](./adr/0012-paperclip-extension-architecture.md)

This document formally specifies the TypeScript contract that every coding agent adapter (`claude`, `codex`, `agy`, `opencode`, `gemini-api`, `grok`, `muse`, and `openclaw`) must implement, and how it bridges cleanly into **Paperclip's `@paperclipai/adapter-utils`** (`ServerAdapterModule`).

---

## 1. Core Principles

1. **Built on Paperclip's Adapter Architecture:** Where Paperclip already ships a runtime adapter (`claude_local`, `codex_local`, `gemini_local`, `opencode_local`, `openclaw`), Conclave wraps or invokes Paperclip's adapter module rather than reinventing process spawning. New adapters (`@conclave/paperclip-adapter-grok`, `@conclave/paperclip-adapter-muse`) implement both Conclave's `ProviderAdapter` interface and Paperclip's `ServerAdapterModule` so they can be registered directly into Paperclip via `POST /api/adapters`.
2. **Single-Worker Fan-Out Cap (Anti-Explosion Invariant):** Vendor agents that can spawn internal sub-agents (`claude` via `Agent`/`Task` tools, `grok` via sub-agents, `Muse Code`) **must be capped or have internal sub-agent spawning disabled by the adapter** so that 1 Conclave worker = 1 bounded agent process. All task decomposition and fan-out belong to Conclave's budget-tracked DAG scheduler.
3. **Pre-Run Code Disclosure & Provider Exclusion:** Every adapter declares its `family`, `dataPolicyTier` (`zero_retention_api` | `standard_api` | `contributor_or_unpaid` | `local_oauth`), and `egressHosts[]`. Before any run starts, Conclave shows the user which provider will receive which files (`ownership.yaml` globs) and respects per-project provider exclusion lists.
4. **No Credential Leakage:** Secrets are injected only into the adapter child process for that single attempt and scrubbed before any deterministic gate (`build`, `lint`, `test`) runs.
5. **Mechanical Validation Only:** Adapters never judge whether a task succeeded semantically. Even if an adapter exits `0` (such as `agy`'s soft-deny behavior), deterministic gates and cross-family critic evidence dictate pass/fail.

---

## 2. TypeScript Contract (`packages/adapters/src/types.ts`)

```typescript
/**
 * Standard Conclave Provider Adapter Interface
 * Compatible with @paperclipai/adapter-utils ServerAdapterModule
 */

export type ModelFamily =
  | 'anthropic' // Claude Code CLI / Anthropic API
  | 'openai'    // Codex CLI / OpenAI API
  | 'google'    // Antigravity CLI (agy) / Gemini API
  | 'xai'       // Grok Build CLI / xAI API
  | 'meta'      // Muse (Meta Model API / Muse Code)
  | 'other';

export type DataPolicyTier =
  | 'zero_retention_api'    // Paid commercial API with no training by default
  | 'standard_api'          // Commercial API under standard terms
  | 'contributor_or_unpaid' // Discounted/free tier where prompts may train models (requires explicit user opt-in)
  | 'local_oauth';          // Local interactive CLI credentials (host-only, e.g., agy)

export type TaskType =
  | 'plan'
  | 'core_logic'
  | 'database'
  | 'ui'
  | 'test'
  | 'critic'
  | 'tiebreaker'
  | 'site_study_spec';

export interface SubagentControlPolicy {
  /**
   * Must be true for all worker invocations. Instructs the adapter to pass
   * vendor-specific flags (--disallowedTools "Agent,Task", GROK_CONFIG maxSubagents: 0)
   * that prevent nested sub-agent cost explosions.
   */
  disableInternalSubagents: boolean;
  maxInternalTurns?: number;
}

export interface ProviderCapabilities {
  adapterKey: string;              // e.g. 'claude_local', 'codex_local', 'grok_local', 'muse_api'
  displayName: string;
  family: ModelFamily;
  dataPolicyTier: DataPolicyTier;
  egressHosts: string[];           // Exact hostnames required in container egress allowlist
  supportedTaskTypes: TaskType[];
  supportsStreaming: boolean;
  supportsSchemaEnforcement: boolean;
  supportsCancellation: boolean;
  supportsMultiTurn: boolean;
  supportsSkillLoading: boolean;   // Native support for loading SKILL.md rules
  canDisableInternalFanout: boolean;
  maxContextTokens: number;
  pinnedVersionRange: string;      // Semver range verified against official docs
  observedVersion: string;
  officialDocsUrl: string;         // Mandatory citation URL
  termsOfServiceUrl: string;       // Mandatory terms URL
}

export interface TaskInput {
  runId: string;
  taskId: string;
  attemptId: string;
  prompt: string;
  workingDirectory: string;        // Absolute path to the sandboxed git worktree
  systemInstructions?: string;
  skillPaths?: string[];           // Paths to compiled SKILL.md rules to load
  outputSchema?: Record<string, unknown>;
  envVars?: Record<string, string>; // Ephemeral per-invocation credentials (never logged)
  timeoutMs: number;
  maxBudgetUsd?: number;
  modelOverride?: string;          // Configurable; never hardcoded in adapter logic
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
  | 'soft_denied'    // e.g. agy exited 0 but stderr reported tool permission denial
  | 'gate_failure'
  | 'adapter_error'
  | 'timeout'
  | 'canceled'
  | 'rate_limited'
  | 'quota_exhausted'
  | 'geo_restricted'; // e.g. Meta Muse regional availability block

export interface TaskResult {
  attemptId: string;
  status: TaskStatus;
  exitCode: number;
  rawStdout: string;               // Secret-scanned & redacted before persistence
  rawStderr: string;               // Secret-scanned & redacted before persistence
  structuredOutput?: unknown;
  filesTouched: string[];          // Computed mechanically from git status/diff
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

/**
 * Core Conclave Provider Adapter Contract
 * Required methods per master specification:
 *   run_task, report_usage, report_limits, cancel, health
 */
export interface ProviderAdapter {
  /**
   * Static and observed capability metadata, including data policy tier and URLs.
   */
  capabilities(): ProviderCapabilities;

  /**
   * Verifies binary/endpoint availability, version pin, auth validity, and regional access.
   */
  health(): Promise<HealthCheckResult>;

  /**
   * Executes a single bounded worker task inside input.workingDirectory.
   */
  run_task(input: TaskInput, onProgress?: ProgressCallback): Promise<TaskResult>;

  /**
   * Reports live or final token usage for the specified attemptId.
   */
  report_usage(attemptId: string): Promise<TokenUsage>;

  /**
   * Reports observed rate-limit headers, quota state, cooldowns, and concurrency slots.
   */
  report_limits(): Promise<ObservedLimits>;

  /**
   * Immediately terminates the running CLI process tree or aborts the HTTP session.
   */
  cancel(attemptId: string): Promise<boolean>;
}
```

---

## 3. Bridge to Paperclip (`@paperclipai/adapter-utils`)

Every Conclave adapter exports a factory `toPaperclipServerAdapter(adapter: ProviderAdapter): ServerAdapterModule` that maps Paperclip's lifecycle directly onto `ProviderAdapter`:

| Paperclip `ServerAdapterModule` Method | Mapped Conclave `ProviderAdapter` Method | Behavior |
| :--- | :--- | :--- |
| `execute(ctx: AdapterExecutionContext)` | `adapter.run_task(input, onProgress)` | Streams chunks to `ctx.onLog("stdout" \| "stderr", chunk)` after running the synchronous secret-redaction filter; reports token usage and cost via `ctx.onMeta()`. |
| `test(ctx)` | `adapter.health()` | Verifies CLI binary version pin, API key validity, and regional reachability (`api.meta.ai`, `api.x.ai`, etc.). |
| `parse(rawLog)` | `adapter.report_usage()` + event parser | Normalizes NDJSON streams from `claude`, `codex`, `agy`, `grok`, and `opencode` into Paperclip `TranscriptEntry[]`. |

---

## 4. Per-Adapter Implementation Mapping & Fan-Out Controls

| Adapter Key | Underlying Runtime | How `outputSchema` is Enforced | How Internal Sub-Agent Fan-Out is Disabled | How `cancel()` Terminates Cleanly |
| :--- | :--- | :--- | :--- | :--- |
| `claude_local` | Paperclip `claude_local` / `claude -p --bare` | `--json-schema '<json>'` (`result.structured_output`) | `--disallowedTools "Agent,Task"` | Process group `SIGINT` $\rightarrow$ 3s grace $\rightarrow$ `SIGKILL` |
| `codex_local` | Paperclip `codex_local` / `codex exec` | `--output-schema <file>` + `-o <file>` | Single-turn `codex exec --ephemeral` | Process group `SIGINT` $\rightarrow$ `SIGKILL` |
| `agy_local` | Paperclip `gemini_local` / `agy -p` | `--json-schema <file>` (`structured_output`) | Single-agent flag + `permissions.allow` whitelist | Process group `SIGINT` (status `SIGINT`) |
| `opencode_local` | Paperclip `opencode_local` / `opencode serve` | Structured JSON schema prompt + response parser | Tool whitelist in `POST /session/:id/prompt_async` (`subagent: false`) | `POST /session/:id/abort` + container stop |
| `grok_local` | **New:** `grok -p --output-format streaming-json` or `grok agent stdio` (ACP) | Schema-guided prompt + JSON validator (or ACP structured tool return) | `GROK_CONFIG='{"maxSubagents":0,"allowSubagents":false}'` | Process group `SIGINT` / ACP `session/cancel` |
| `muse_api` | **New:** `https://api.meta.ai/v1` (via `opencode serve` or direct OpenAI-compatible Responses API) | OpenAI `response_format: { type: "json_schema" }` on `/v1/responses` | Single-session execution (`maxSubagents: 0`) | AbortController / `POST /session/:id/abort` |
| `openclaw_gateway` | Paperclip `openclaw` webhook adapter (`POST /hooks`) | Strict JSON webhook payload validation | N/A (Human chat gateway only, not a code worker) | Webhook cancellation callback |

---

## 5. Shared Adapter Conformance Suite (`Phase 5 Gate`)

Before any adapter is enabled in production, it must pass `packages/adapters/test/conformance.spec.ts`:
1. **`health()` verification:** Detects missing binary, invalid API key, version mismatch, and geo-blocked status (`403` regional block).
2. **Structured output compliance:** Given a JSON Schema, returns parsed `structuredOutput` matching the schema.
3. **Sub-agent fan-out block:** Attempts to invoke a nested sub-agent inside the worker and verifies the adapter blocks it without spawning child sessions.
4. **Timeout & `cancel()` cleanup:** Starts a long-running task, calls `cancel(attemptId)` at 500ms, and asserts that the process tree exits within 3,000ms with 0 orphaned processes or open ports.
5. **Bad-output & soft-deny handling:** Feeds truncated JSONL, rate-limit `429` headers (`Retry-After`), and `agy`-style exit-0 permission denials, verifying accurate `TaskStatus` classification (`adapter_error`, `rate_limited`, `soft_denied`).
6. **Secret redaction check:** Injects a canary secret `CONCLAVE_CANARY_SECRET_99182` in `envVars`, forces the worker to print `env`, and verifies `rawStdout`/`rawStderr` have the secret scrubbed before returning.
