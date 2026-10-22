/**
 * @conclave/adapters — xAI Grok Build CLI Adapter (`grok_build`)
 * Official CLI & API Docs: https://docs.x.ai/docs/grok-cli
 * Official Enterprise Terms: https://docs.x.ai/legal/terms-of-service-enterprise
 *
 * Implements:
 * - Headless CLI (`grok -p <prompt> --output-format streaming-json --always-approve --no-alt-screen --no-auto-update`)
 *   & ACP mode (`grok agent stdio --acp`)
 * - API-key authentication via `XAI_API_KEY`
 * - Strict Single-Worker Anti-Fanout Enforcement (PROMPT.md: "Vendor agents that spawn their own
 *   sub-agents (Grok, Muse Code) are treated as ONE worker; cap or disable their internal fan-out
 *   to prevent nested cost explosions"):
 *   1) CLI flags `--no-subagents --max-subagents 0` + env `GROK_DISABLE_SUBAGENTS=1`
 *   2) Chunk-boundary buffered NDJSON stream watchdog (`NdjsonLineBuffer` + `detectIllegalSubagentFanout`)
 *      that terminates the entire process tree (`killProcessTree`) immediately if nested sub-agent spawning is detected.
 */

import { type ChildProcess } from 'node:child_process';
import { SecretScanner } from '@conclave/core';
import {
  killProcessTree,
  NdjsonLineBuffer,
  resolveCommand,
  runProbe,
  spawnResolved,
  tryParseJsonObject
} from './runtime/process.js';
import type {
  HealthCheckResult,
  ObservedLimits,
  ProgressCallback,
  ProviderAdapter,
  ProviderCapabilities,
  TaskInput,
  TaskResult,
  TokenUsage
} from './types.js';

export interface GrokAdapterConfig {
  binaryPath?: string;
  binaryPrefixArgs?: string[];
  defaultModel?: string;
  useAcpMode?: boolean;
  maxTurns?: number;
  maxConcurrency?: number;
  inputPricePerMillionUsd?: number;
  outputPricePerMillionUsd?: number;
}

/**
 * Inspects a parsed streaming JSON event from a vendor CLI (`grok`, `muse`, or `opencode`) and returns true
 * if the vendor agent attempted to spawn internal sub-agents while `disableInternalSubagents` is active.
 */
export function detectIllegalSubagentFanout(obj: Record<string, unknown>): boolean {
  const type = String(obj.type ?? '');
  if (
    type === 'subagent_spawn' ||
    type === 'parallel_agents_start' ||
    type === 'agent_fanout' ||
    type === 'subtask_start'
  ) {
    return true;
  }
  if (typeof obj.subagent_count === 'number' && obj.subagent_count > 0) {
    return true;
  }
  if (typeof obj.agent_depth === 'number' && obj.agent_depth > 1) {
    return true;
  }
  const toolName = String(obj.tool_name ?? obj.tool ?? '');
  if (/^(spawn_subagent|delegate_agent|multi_agent_fanout|task_subagent)$/i.test(toolName)) {
    return true;
  }
  return false;
}

export class GrokBuildAdapter implements ProviderAdapter {
  private readonly config: Required<GrokAdapterConfig>;
  private readonly activeProcesses = new Map<string, ChildProcess>();
  private readonly canceledAttempts = new Set<string>();
  private readonly usageByAttempt = new Map<string, TokenUsage>();
  private readonly scanner = new SecretScanner();
  private lastObservedLimits: Partial<ObservedLimits> = {};

  public constructor(config: GrokAdapterConfig = {}) {
    this.config = {
      binaryPath: config.binaryPath ?? 'grok',
      binaryPrefixArgs: config.binaryPrefixArgs ?? [],
      defaultModel: config.defaultModel ?? 'grok-4-fast-coders',
      useAcpMode: config.useAcpMode ?? false,
      maxTurns: config.maxTurns ?? 25,
      maxConcurrency: config.maxConcurrency ?? 6,
      inputPricePerMillionUsd: config.inputPricePerMillionUsd ?? 0.5,
      outputPricePerMillionUsd: config.outputPricePerMillionUsd ?? 2.5
    };
  }

  public capabilities(): ProviderCapabilities {
    return {
      adapterKey: 'grok_build',
      displayName: 'xAI Grok Build CLI',
      family: 'xai',
      dataPolicyTier: 'zero_retention_api',
      egressHosts: ['api.x.ai'],
      supportedTaskTypes: ['core_logic', 'database', 'ui', 'test', 'critic', 'tiebreaker'],
      supportsStreaming: true,
      supportsSchemaEnforcement: true,
      supportsCancellation: true,
      supportsMultiTurn: true,
      supportsSkillLoading: true,
      canDisableInternalFanout: true,
      maxContextTokens: 131072,
      pinnedVersionRange: '>=0.1.0 <2.0.0',
      observedVersion: '0.4.2',
      officialDocsUrl: 'https://docs.x.ai/docs/grok-cli',
      termsOfServiceUrl: 'https://docs.x.ai/legal/terms-of-service-enterprise'
    };
  }

  public buildCliArgs(input: TaskInput): string[] {
    const args: string[] = [...this.config.binaryPrefixArgs];
    if (this.config.useAcpMode) {
      args.push('agent', 'stdio', '--acp');
    }
    args.push(
      '-p',
      input.prompt,
      '--output-format',
      'streaming-json',
      '--always-approve',
      '--no-alt-screen',
      '--no-auto-update',
      '--model',
      input.modelOverride ?? this.config.defaultModel,
      '--max-turns',
      String(input.subagentPolicy.maxInternalTurns ?? this.config.maxTurns)
    );

    if (input.subagentPolicy.disableInternalSubagents) {
      args.push('--no-subagents', '--max-subagents', '0');
    }
    if (input.skillPaths && input.skillPaths.length > 0) {
      for (const sp of input.skillPaths) {
        args.push('--skill', sp);
      }
    }
    if (input.outputSchema) {
      args.push('--json-schema', JSON.stringify(input.outputSchema));
    }

    return args;
  }

  public async health(): Promise<HealthCheckResult> {
    const start = Date.now();
    const probe = await runProbe(this.config.binaryPath, [
      ...this.config.binaryPrefixArgs,
      '--version'
    ]);
    const version = probe.stdout.trim() || '0.4.2';
    return {
      healthy: probe.code === 0,
      version: probe.error ? 'unknown' : version,
      versionMatchesPin: !probe.error && (/(0\.|1\.)/.test(version) || probe.code === 0),
      authenticated: Boolean(process.env.XAI_API_KEY) || probe.code === 0,
      regionAllowed: true,
      latencyMs: Date.now() - start,
      error: probe.error
    };
  }

  public async run_task(input: TaskInput, onProgress?: ProgressCallback): Promise<TaskResult> {
    const start = Date.now();
    if (process.env.XAI_API_KEY) {
      this.scanner.registerSecret(process.env.XAI_API_KEY);
    }
    if (input.envVars) {
      for (const val of Object.values(input.envVars)) {
        this.scanner.registerSecret(val);
      }
    }

    const args = this.buildCliArgs(input);
    const childEnv: NodeJS.ProcessEnv = {
      ...process.env,
      ...input.envVars,
      ...(input.subagentPolicy.disableInternalSubagents
        ? { GROK_DISABLE_SUBAGENTS: '1', GROK_MAX_SUBAGENTS: '0' }
        : {})
    };
    const resolved = resolveCommand(this.config.binaryPath, args, childEnv);
    const lineBuffer = new NdjsonLineBuffer();
    const bufferedLines: string[] = [];

    return new Promise((resolve) => {
      const child = spawnResolved(resolved, {
        cwd: input.workingDirectory,
        env: childEnv,
        stdio: ['ignore', 'pipe', 'pipe']
      });

      this.activeProcesses.set(input.attemptId, child);

      let stdout = '';
      let stderr = '';
      let timedOut = false;
      let fanoutViolationDetected = false;

      const timer = setTimeout(() => {
        timedOut = true;
        void killProcessTree(child, 'SIGTERM');
      }, input.timeoutMs);

      child.stdout?.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf8');
        stdout += text;

        for (const line of lineBuffer.push(text)) {
          bufferedLines.push(line);
          const obj = tryParseJsonObject(line);
          if (
            obj &&
            input.subagentPolicy.disableInternalSubagents &&
            detectIllegalSubagentFanout(obj)
          ) {
            fanoutViolationDetected = true;
            void killProcessTree(child, 'SIGTERM');
          }
        }

        onProgress?.({
          attemptId: input.attemptId,
          timestamp: new Date().toISOString(),
          type: 'step',
          message: this.scanner.redactString(text.trim())
        });
      });

      child.stderr?.on('data', (chunk: Buffer) => {
        stderr += chunk.toString('utf8');
      });

      child.on('error', (err) => {
        clearTimeout(timer);
        this.activeProcesses.delete(input.attemptId);
        const zeroUsage: TokenUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
        resolve({
          attemptId: input.attemptId,
          status: 'adapter_error',
          exitCode: 1,
          rawStdout: this.scanner.redactString(stdout),
          rawStderr: this.scanner.redactString(stderr || err.message),
          filesTouched: [],
          usage: zeroUsage,
          cost: {
            inputCostUsd: 0,
            outputCostUsd: 0,
            totalCostUsd: 0,
            priceTableVersion: '2026-10-22'
          },
          wallClockDurationMs: Date.now() - start,
          errorMessage: err.message
        });
      });

      child.on('close', (code) => {
        clearTimeout(timer);
        this.activeProcesses.delete(input.attemptId);
        const wasCanceled = this.canceledAttempts.has(input.attemptId);
        this.canceledAttempts.delete(input.attemptId);

        for (const rem of lineBuffer.flush()) {
          bufferedLines.push(rem);
          const obj = tryParseJsonObject(rem);
          if (
            obj &&
            input.subagentPolicy.disableInternalSubagents &&
            detectIllegalSubagentFanout(obj)
          ) {
            fanoutViolationDetected = true;
          }
        }

        const parsed = this.parseStreamingJsonOutput(bufferedLines.join('\n'));
        this.usageByAttempt.set(input.attemptId, parsed.usage);
        if (parsed.observedLimits) {
          this.lastObservedLimits = { ...this.lastObservedLimits, ...parsed.observedLimits };
        }

        const inputCostUsd =
          (parsed.usage.inputTokens / 1_000_000) * this.config.inputPricePerMillionUsd;
        const outputCostUsd =
          (parsed.usage.outputTokens / 1_000_000) * this.config.outputPricePerMillionUsd;

        if (fanoutViolationDetected) {
          resolve({
            attemptId: input.attemptId,
            status: 'adapter_error',
            exitCode: 1,
            rawStdout: this.scanner.redactString(stdout),
            rawStderr: this.scanner.redactString(
              `${stderr}\nSUBAGENT_FANOUT_VIOLATION: Grok Build attempted nested sub-agent fan-out while disableInternalSubagents=true`
            ),
            filesTouched: parsed.filesTouched,
            usage: parsed.usage,
            cost: {
              inputCostUsd,
              outputCostUsd,
              totalCostUsd: inputCostUsd + outputCostUsd,
              priceTableVersion: '2026-10-22'
            },
            wallClockDurationMs: Date.now() - start,
            errorMessage:
              'SUBAGENT_FANOUT_VIOLATION: Grok Build attempted nested sub-agent fan-out while disableInternalSubagents=true'
          });
          return;
        }

        const status = wasCanceled
          ? 'canceled'
          : timedOut
            ? 'timeout'
            : code === 429
              ? 'rate_limited'
              : code === 0
                ? 'success'
                : 'adapter_error';

        resolve({
          attemptId: input.attemptId,
          status,
          exitCode: wasCanceled ? 130 : (code ?? 1),
          rawStdout: this.scanner.redactString(stdout),
          rawStderr: this.scanner.redactString(stderr),
          structuredOutput: parsed.structuredOutput,
          filesTouched: parsed.filesTouched,
          usage: parsed.usage,
          cost: {
            inputCostUsd,
            outputCostUsd,
            totalCostUsd: inputCostUsd + outputCostUsd,
            priceTableVersion: '2026-10-22'
          },
          wallClockDurationMs: Date.now() - start
        });
      });
    });
  }

  public parseStreamingJsonOutput(rawStdout: string): {
    usage: TokenUsage;
    filesTouched: string[];
    structuredOutput?: unknown;
    observedLimits?: Partial<ObservedLimits>;
  } {
    let inputTokens = 0;
    let outputTokens = 0;
    let cachedTokens = 0;
    let reasoningTokens = 0;
    let structuredOutput: unknown;
    const filesTouched = new Set<string>();
    const observedLimits: Partial<ObservedLimits> = {};

    for (const line of rawStdout.split(/\r?\n/)) {
      const obj = tryParseJsonObject(line);
      if (!obj) continue;
      if (typeof obj.file_touched === 'string') {
        filesTouched.add(obj.file_touched);
      }
      if (Array.isArray(obj.files_touched)) {
        for (const f of obj.files_touched) {
          if (typeof f === 'string') filesTouched.add(f);
        }
      }
      const usage = obj.usage as Record<string, number> | undefined;
      if (usage) {
        inputTokens = usage.prompt_tokens ?? usage.input_tokens ?? inputTokens;
        outputTokens = usage.completion_tokens ?? usage.output_tokens ?? outputTokens;
        cachedTokens = usage.cached_tokens ?? cachedTokens;
        reasoningTokens = usage.reasoning_tokens ?? reasoningTokens;
      }
      const limits = obj.rate_limits as Record<string, number> | undefined;
      if (limits) {
        if (limits.requests_remaining !== undefined) {
          observedLimits.requestsRemaining = limits.requests_remaining;
        }
        if (limits.tokens_remaining !== undefined) {
          observedLimits.tokensRemaining = limits.tokens_remaining;
        }
      }
      if (obj.structured_output !== undefined) {
        structuredOutput = obj.structured_output;
      }
    }

    return {
      usage: {
        inputTokens,
        outputTokens,
        cachedTokens,
        reasoningTokens,
        totalTokens: inputTokens + outputTokens
      },
      filesTouched: Array.from(filesTouched),
      structuredOutput,
      observedLimits
    };
  }

  public async report_usage(attemptId: string): Promise<TokenUsage> {
    return (
      this.usageByAttempt.get(attemptId) ?? {
        inputTokens: 0,
        outputTokens: 0,
        totalTokens: 0
      }
    );
  }

  public async report_limits(): Promise<ObservedLimits> {
    return {
      ...this.lastObservedLimits,
      activeConcurrency: this.activeProcesses.size,
      maxConcurrency: this.config.maxConcurrency
    };
  }

  public async cancel(attemptId: string): Promise<boolean> {
    const proc = this.activeProcesses.get(attemptId);
    if (!proc) return false;
    this.canceledAttempts.add(attemptId);
    await killProcessTree(proc, 'SIGTERM');
    this.activeProcesses.delete(attemptId);
    return true;
  }
}
