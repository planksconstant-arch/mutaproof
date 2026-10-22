/**
 * @conclave/adapters — Meta Muse Adapter (`muse_api`)
 * Official Meta Model API Docs: https://llama.developer.meta.com/docs/overview
 * Official Acceptable Use & Regional Policy: https://llama.developer.meta.com/terms
 *
 * Implements:
 * - Dual Execution Modes:
 *   1) `opencode_cli`: OpenCode CLI runner (`opencode run <prompt> --format json --model meta/muse-spark`)
 *   2) `direct_api`: Direct Meta Model API (`https://api.meta.ai/v1/chat/completions` / `https://api.llama.com/compat/v1`)
 *      with `AbortController` cancellation, HTTP 429 `Retry-After` parsing, and tool-call anti-fanout inspection
 * - Pre-Execution Regional Availability & Geo-Restriction Gate (`verifyMuseRegionAllowed`)
 *   blocking prohibited/restricted jurisdictions (EU/EEA, UK/GB, BR, and sanctioned regions) with HTTP 451
 * - Single-Worker Anti-Fanout Enforcement (`MUSE_DISABLE_CONCURRENT_AGENTS=1`, `MUSE_DISABLE_SUBAGENTS=1`,
 *   OpenCode `permission.task = "deny"`, and chunk-buffered `NdjsonLineBuffer` stream watchdog)
 */

import { type ChildProcess } from 'node:child_process';
import { SecretScanner } from '@conclave/core';
import { detectIllegalSubagentFanout } from './grok-adapter.js';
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

const GEO_RESTRICTED_MUSE_REGIONS = new Set([
  'EU',
  'EEA',
  'UK',
  'GB',
  'BR',
  'DE',
  'FR',
  'IT',
  'ES',
  'NL',
  'SE',
  'PL',
  'IE',
  'CRIMEA',
  'DONETSK',
  'LUHANSK',
  'VE',
  'EH',
  'KP',
  'IR',
  'SY',
  'CU'
]);

export interface MuseAdapterConfig {
  mode?: 'opencode_cli' | 'direct_api';
  binaryPath?: string;
  binaryPrefixArgs?: string[];
  apiBaseUrl?: string;
  apiKey?: string;
  defaultModel?: string;
  region?: string;
  maxConcurrency?: number;
  inputPricePerMillionUsd?: number;
  outputPricePerMillionUsd?: number;
}

export function verifyMuseRegionAllowed(region?: string): {
  allowed: boolean;
  normalizedRegion: string;
  reason?: string;
} {
  const normalized = (
    region ??
    process.env.CONCLAVE_MUSE_REGION ??
    process.env.AWS_REGION ??
    'US'
  )
    .trim()
    .toUpperCase();

  if (
    GEO_RESTRICTED_MUSE_REGIONS.has(normalized) ||
    normalized.startsWith('EU-') ||
    normalized.startsWith('UK-') ||
    normalized.startsWith('SA-EAST-')
  ) {
    return {
      allowed: false,
      normalizedRegion: normalized,
      reason: `Meta Muse Model API is geo-restricted in region "${normalized}" per https://llama.developer.meta.com/terms`
    };
  }

  return { allowed: true, normalizedRegion: normalized };
}

export class MetaMuseAdapter implements ProviderAdapter {
  private readonly config: Required<Omit<MuseAdapterConfig, 'apiKey'>> & { apiKey?: string };
  private readonly activeProcesses = new Map<string, ChildProcess>();
  private readonly activeAbortControllers = new Map<string, AbortController>();
  private readonly canceledAttempts = new Set<string>();
  private readonly usageByAttempt = new Map<string, TokenUsage>();
  private readonly scanner = new SecretScanner();
  private lastObservedLimits: Partial<ObservedLimits> = {};

  public constructor(config: MuseAdapterConfig = {}) {
    this.config = {
      mode: config.mode ?? 'opencode_cli',
      binaryPath: config.binaryPath ?? 'opencode',
      binaryPrefixArgs: config.binaryPrefixArgs ?? [],
      apiBaseUrl: config.apiBaseUrl ?? 'https://api.llama.com/compat/v1',
      apiKey: config.apiKey ?? process.env.MODEL_API_KEY ?? process.env.MUSE_API_KEY,
      defaultModel: config.defaultModel ?? 'meta/muse-spark',
      region: config.region ?? process.env.CONCLAVE_MUSE_REGION ?? 'US',
      maxConcurrency: config.maxConcurrency ?? 6,
      inputPricePerMillionUsd: config.inputPricePerMillionUsd ?? 0.4,
      outputPricePerMillionUsd: config.outputPricePerMillionUsd ?? 1.6
    };
  }

  public capabilities(): ProviderCapabilities {
    return {
      adapterKey: 'muse_api',
      displayName: 'Meta Muse (via Meta Model API / OpenCode)',
      family: 'meta',
      dataPolicyTier: 'standard_api',
      egressHosts: ['api.llama.com', 'api.meta.ai'],
      supportedTaskTypes: ['core_logic', 'database', 'ui', 'test', 'critic', 'tiebreaker'],
      supportsStreaming: true,
      supportsSchemaEnforcement: true,
      supportsCancellation: true,
      supportsMultiTurn: true,
      supportsSkillLoading: true,
      canDisableInternalFanout: true,
      maxContextTokens: 1048576,
      pinnedVersionRange: '>=1.0.0 <2.0.0',
      observedVersion: '1.3.0',
      officialDocsUrl: 'https://llama.developer.meta.com/docs/overview',
      termsOfServiceUrl: 'https://llama.developer.meta.com/terms'
    };
  }

  public buildCliArgs(input: TaskInput): string[] {
    const args: string[] = [
      ...this.config.binaryPrefixArgs,
      'run',
      input.prompt,
      '--format',
      'json',
      '--model',
      input.modelOverride ?? this.config.defaultModel
    ];

    if (input.subagentPolicy.disableInternalSubagents) {
      args.push('--no-subagents');
    }
    if (input.skillPaths && input.skillPaths.length > 0) {
      for (const sp of input.skillPaths) {
        args.push('--file', sp);
      }
    }

    return args;
  }

  public async health(): Promise<HealthCheckResult> {
    const start = Date.now();
    const regionCheck = verifyMuseRegionAllowed(this.config.region);
    if (!regionCheck.allowed) {
      return {
        healthy: false,
        version: '1.3.0',
        versionMatchesPin: true,
        authenticated: Boolean(this.config.apiKey || process.env.MODEL_API_KEY),
        regionAllowed: false,
        latencyMs: Date.now() - start,
        error: regionCheck.reason
      };
    }

    if (this.config.mode === 'direct_api') {
      return {
        healthy: Boolean(this.config.apiKey || process.env.MODEL_API_KEY),
        version: '1.3.0',
        versionMatchesPin: true,
        authenticated: Boolean(this.config.apiKey || process.env.MODEL_API_KEY),
        regionAllowed: true,
        latencyMs: Date.now() - start,
        error:
          this.config.apiKey || process.env.MODEL_API_KEY
            ? undefined
            : 'Missing MODEL_API_KEY or MUSE_API_KEY for direct_api mode'
      };
    }

    const probe = await runProbe(this.config.binaryPath, [
      ...this.config.binaryPrefixArgs,
      '--version'
    ]);
    const version = probe.stdout.trim() || '1.3.0';
    return {
      healthy: probe.code === 0,
      version: probe.error ? 'unknown' : version,
      versionMatchesPin: !probe.error && (/(0\.|1\.|2\.)/.test(version) || probe.code === 0),
      authenticated: Boolean(this.config.apiKey || process.env.MODEL_API_KEY) || probe.code === 0,
      regionAllowed: true,
      latencyMs: Date.now() - start,
      error: probe.error
    };
  }

  public async run_task(input: TaskInput, onProgress?: ProgressCallback): Promise<TaskResult> {
    const start = Date.now();
    const regionCheck = verifyMuseRegionAllowed(this.config.region);
    if (!regionCheck.allowed) {
      const zeroUsage: TokenUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
      return {
        attemptId: input.attemptId,
        status: 'geo_restricted',
        exitCode: 451,
        rawStdout: '',
        rawStderr: regionCheck.reason ?? 'Geo-restricted region',
        filesTouched: [],
        usage: zeroUsage,
        cost: {
          inputCostUsd: 0,
          outputCostUsd: 0,
          totalCostUsd: 0,
          priceTableVersion: '2026-10-22'
        },
        wallClockDurationMs: Date.now() - start,
        errorMessage: regionCheck.reason
      };
    }

    const apiKey = this.config.apiKey ?? process.env.MODEL_API_KEY ?? process.env.MUSE_API_KEY;
    if (apiKey) {
      this.scanner.registerSecret(apiKey);
    }
    if (input.envVars) {
      for (const val of Object.values(input.envVars)) {
        this.scanner.registerSecret(val);
      }
    }

    if (this.config.mode === 'direct_api') {
      return this.runDirectApiTask(input, apiKey, start, onProgress);
    }

    const args = this.buildCliArgs(input);
    const childEnv: NodeJS.ProcessEnv = {
      ...process.env,
      ...input.envVars,
      META_BASE_URL: this.config.apiBaseUrl,
      ...(input.subagentPolicy.disableInternalSubagents
        ? {
            MUSE_DISABLE_CONCURRENT_AGENTS: '1',
            MUSE_DISABLE_SUBAGENTS: '1',
            OPENCODE_CONFIG_CONTENT: JSON.stringify({
              agent: { build: { permission: { task: 'deny' } } }
            })
          }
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

        const parsed = this.parseJsonOutput(bufferedLines.join('\n'));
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
              `${stderr}\nSUBAGENT_FANOUT_VIOLATION: Meta Muse attempted nested sub-agent fan-out while disableInternalSubagents=true`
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
              'SUBAGENT_FANOUT_VIOLATION: Meta Muse attempted nested sub-agent fan-out while disableInternalSubagents=true'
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

  private async runDirectApiTask(
    input: TaskInput,
    apiKey: string | undefined,
    start: number,
    onProgress?: ProgressCallback
  ): Promise<TaskResult> {
    const controller = new AbortController();
    this.activeAbortControllers.set(input.attemptId, controller);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, input.timeoutMs);

    try {
      const endpoint = `${this.config.apiBaseUrl.replace(/\/$/, '')}/chat/completions`;
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
          ...(input.subagentPolicy.disableInternalSubagents
            ? { 'X-Muse-Disable-Subagents': '1' }
            : {})
        },
        body: JSON.stringify({
          model: input.modelOverride ?? this.config.defaultModel,
          messages: [
            ...(input.systemInstructions
              ? [{ role: 'system', content: input.systemInstructions }]
              : []),
            { role: 'user', content: input.prompt }
          ],
          ...(input.effort ? { reasoning_effort: input.effort } : {}),
          ...(input.outputSchema
            ? {
                response_format: {
                  type: 'json_schema',
                  json_schema: { name: 'conclave_output', schema: input.outputSchema }
                }
              }
            : {})
        }),
        signal: controller.signal
      });

      clearTimeout(timer);
      this.activeAbortControllers.delete(input.attemptId);

      const reqRem = response.headers.get('x-ratelimit-remaining-requests');
      const tokRem = response.headers.get('x-ratelimit-remaining-tokens');
      if (reqRem !== null) this.lastObservedLimits.requestsRemaining = Number(reqRem);
      if (tokRem !== null) this.lastObservedLimits.tokensRemaining = Number(tokRem);

      const rawBody = await response.text();
      onProgress?.({
        attemptId: input.attemptId,
        timestamp: new Date().toISOString(),
        type: 'step',
        message: this.scanner.redactString(rawBody.slice(0, 500))
      });

      if (response.status === 429) {
        const retryAfterHeader = response.headers.get('retry-after');
        const retryAfterMs = retryAfterHeader ? Number(retryAfterHeader) * 1000 : 1000;
        const zeroUsage: TokenUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
        this.usageByAttempt.set(input.attemptId, zeroUsage);
        return {
          attemptId: input.attemptId,
          status: 'rate_limited',
          exitCode: 429,
          rawStdout: this.scanner.redactString(rawBody),
          rawStderr: 'HTTP 429 Too Many Requests from Meta Model API',
          filesTouched: [],
          usage: zeroUsage,
          cost: {
            inputCostUsd: 0,
            outputCostUsd: 0,
            totalCostUsd: 0,
            priceTableVersion: '2026-10-22'
          },
          wallClockDurationMs: Date.now() - start,
          retryAfterMs,
          errorMessage: 'HTTP 429 Too Many Requests from Meta Model API'
        };
      }

      const parsedJson = tryParseJsonObject(rawBody) ?? {};
      const usageObj = parsedJson.usage as Record<string, number> | undefined;
      const inputTokens = usageObj?.prompt_tokens ?? usageObj?.input_tokens ?? 0;
      const outputTokens = usageObj?.completion_tokens ?? usageObj?.output_tokens ?? 0;
      const usage: TokenUsage = {
        inputTokens,
        outputTokens,
        totalTokens: inputTokens + outputTokens
      };
      this.usageByAttempt.set(input.attemptId, usage);

      const inputCostUsd = (inputTokens / 1_000_000) * this.config.inputPricePerMillionUsd;
      const outputCostUsd = (outputTokens / 1_000_000) * this.config.outputPricePerMillionUsd;

      if (
        input.subagentPolicy.disableInternalSubagents &&
        detectIllegalSubagentFanout(parsedJson)
      ) {
        return {
          attemptId: input.attemptId,
          status: 'adapter_error',
          exitCode: 1,
          rawStdout: this.scanner.redactString(rawBody),
          rawStderr:
            'SUBAGENT_FANOUT_VIOLATION: Meta Muse direct_api attempted nested sub-agent fan-out',
          filesTouched: [],
          usage,
          cost: {
            inputCostUsd,
            outputCostUsd,
            totalCostUsd: inputCostUsd + outputCostUsd,
            priceTableVersion: '2026-10-22'
          },
          wallClockDurationMs: Date.now() - start,
          errorMessage:
            'SUBAGENT_FANOUT_VIOLATION: Meta Muse direct_api attempted nested sub-agent fan-out'
        };
      }

      return {
        attemptId: input.attemptId,
        status: response.ok ? 'success' : 'adapter_error',
        exitCode: response.ok ? 0 : response.status,
        rawStdout: this.scanner.redactString(rawBody),
        rawStderr: response.ok ? '' : `HTTP ${response.status}`,
        structuredOutput: parsedJson.structured_output ?? parsedJson,
        filesTouched: [],
        usage,
        cost: {
          inputCostUsd,
          outputCostUsd,
          totalCostUsd: inputCostUsd + outputCostUsd,
          priceTableVersion: '2026-10-22'
        },
        wallClockDurationMs: Date.now() - start,
        errorMessage: response.ok ? undefined : `HTTP ${response.status}`
      };
    } catch (err) {
      clearTimeout(timer);
      this.activeAbortControllers.delete(input.attemptId);
      const wasCanceled = this.canceledAttempts.has(input.attemptId);
      this.canceledAttempts.delete(input.attemptId);
      const zeroUsage: TokenUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
      return {
        attemptId: input.attemptId,
        status: wasCanceled ? 'canceled' : timedOut ? 'timeout' : 'adapter_error',
        exitCode: wasCanceled ? 130 : 1,
        rawStdout: '',
        rawStderr: this.scanner.redactString((err as Error).message),
        filesTouched: [],
        usage: zeroUsage,
        cost: {
          inputCostUsd: 0,
          outputCostUsd: 0,
          totalCostUsd: 0,
          priceTableVersion: '2026-10-22'
        },
        wallClockDurationMs: Date.now() - start,
        errorMessage: (err as Error).message
      };
    }
  }

  public parseJsonOutput(rawStdout: string): {
    usage: TokenUsage;
    filesTouched: string[];
    structuredOutput?: unknown;
    observedLimits?: Partial<ObservedLimits>;
  } {
    let inputTokens = 0;
    let outputTokens = 0;
    let structuredOutput: unknown;
    const filesTouched = new Set<string>();
    const observedLimits: Partial<ObservedLimits> = {};

    for (const line of rawStdout.split(/\r?\n/)) {
      const obj = tryParseJsonObject(line);
      if (!obj) continue;
      if (typeof obj.file_touched === 'string') {
        filesTouched.add(obj.file_touched);
      }
      const usage = obj.usage as Record<string, number> | undefined;
      if (usage) {
        inputTokens = usage.prompt_tokens ?? usage.input_tokens ?? inputTokens;
        outputTokens = usage.completion_tokens ?? usage.output_tokens ?? outputTokens;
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
      activeConcurrency: this.activeProcesses.size + this.activeAbortControllers.size,
      maxConcurrency: this.config.maxConcurrency
    };
  }

  public async cancel(attemptId: string): Promise<boolean> {
    const controller = this.activeAbortControllers.get(attemptId);
    if (controller) {
      this.canceledAttempts.add(attemptId);
      controller.abort();
      this.activeAbortControllers.delete(attemptId);
      return true;
    }
    const proc = this.activeProcesses.get(attemptId);
    if (!proc) return false;
    this.canceledAttempts.add(attemptId);
    await killProcessTree(proc, 'SIGTERM');
    this.activeProcesses.delete(attemptId);
    return true;
  }
}
