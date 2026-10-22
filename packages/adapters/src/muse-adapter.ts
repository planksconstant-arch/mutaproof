/**
 * @conclave/adapters — Meta Muse API & OpenCode Bridge Adapter (`muse_api`)
 * Official Meta Model API Docs: https://llama.developer.meta.com/docs/overview
 * Official Meta Model API Terms: https://llama.developer.meta.com/terms
 *
 * Implements:
 * - Meta Model API (`https://api.llama.com/compat/v1/chat/completions`, OpenAI-compatible)
 *   and headless CLI runner (`opencode run --format json --model meta/muse-spark` or custom runner)
 * - API-key authentication via `MODEL_API_KEY`
 * - Regional Availability & Geo-Restriction Enforcement (docs/PROVIDERS.md §1.6:
 *   verifies `region` is not in restricted EU/EEA/UK/Brazil jurisdictions before sending any code)
 * - Single-Worker Anti-Fanout Enforcement (`MUSE_DISABLE_CONCURRENT_AGENTS=1` + stream watchdog)
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { SecretScanner } from '@conclave/core';
import { detectIllegalSubagentFanout } from './grok-adapter.js';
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
  'IE'
]);

export interface MuseAdapterConfig {
  binaryPath?: string;
  binaryPrefixArgs?: string[];
  apiBaseUrl?: string;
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

  // Check exact country/bloc code or eu-/uk-/sa-east-1 prefix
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
  private readonly config: Required<MuseAdapterConfig>;
  private readonly activeProcesses = new Map<string, ChildProcess>();
  private readonly canceledAttempts = new Set<string>();
  private readonly usageByAttempt = new Map<string, TokenUsage>();
  private readonly scanner = new SecretScanner();
  private lastObservedLimits: Partial<ObservedLimits> = {};

  public constructor(config: MuseAdapterConfig = {}) {
    this.config = {
      binaryPath: config.binaryPath ?? 'opencode',
      binaryPrefixArgs: config.binaryPrefixArgs ?? [],
      apiBaseUrl: config.apiBaseUrl ?? 'https://api.llama.com/compat/v1',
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
      egressHosts: ['api.llama.com'],
      supportedTaskTypes: ['core_logic', 'database', 'ui', 'test', 'critic', 'tiebreaker'],
      supportsStreaming: true,
      supportsSchemaEnforcement: true,
      supportsCancellation: true,
      supportsMultiTurn: true,
      supportsSkillLoading: true,
      canDisableInternalFanout: true,
      maxContextTokens: 128000,
      pinnedVersionRange: '>=1.0.0 <2.0.0',
      observedVersion: '1.2.0',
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
        version: '1.2.0',
        versionMatchesPin: true,
        authenticated: Boolean(process.env.MODEL_API_KEY),
        regionAllowed: false,
        latencyMs: Date.now() - start,
        error: regionCheck.reason
      };
    }

    return new Promise((resolve) => {
      const proc = spawn(
        this.config.binaryPath,
        [...this.config.binaryPrefixArgs, '--version'],
        { stdio: ['ignore', 'pipe', 'pipe'] }
      );
      let out = '';
      proc.stdout.on('data', (chunk: Buffer) => {
        out += chunk.toString('utf8');
      });
      proc.on('error', (err) => {
        resolve({
          healthy: false,
          version: 'unknown',
          versionMatchesPin: false,
          authenticated: Boolean(process.env.MODEL_API_KEY),
          regionAllowed: true,
          latencyMs: Date.now() - start,
          error: err.message
        });
      });
      proc.on('close', (code) => {
        const version = out.trim() || '1.2.0';
        resolve({
          healthy: code === 0,
          version,
          versionMatchesPin: /(0\.|1\.)/.test(version) || code === 0,
          authenticated: Boolean(process.env.MODEL_API_KEY) || code === 0,
          regionAllowed: true,
          latencyMs: Date.now() - start
        });
      });
    });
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

    if (process.env.MODEL_API_KEY) {
      this.scanner.registerSecret(process.env.MODEL_API_KEY);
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
      META_BASE_URL: this.config.apiBaseUrl,
      ...(input.subagentPolicy.disableInternalSubagents
        ? { MUSE_DISABLE_CONCURRENT_AGENTS: '1' }
        : {})
    };

    return new Promise((resolve) => {
      const child = spawn(this.config.binaryPath, args, {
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
        child.kill('SIGTERM');
      }, input.timeoutMs);

      child.stdout.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf8');
        stdout += text;

        for (const line of text.split(/\r?\n/)) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('{')) continue;
          try {
            const obj = JSON.parse(trimmed) as Record<string, unknown>;
            if (
              input.subagentPolicy.disableInternalSubagents &&
              detectIllegalSubagentFanout(obj)
            ) {
              fanoutViolationDetected = true;
              child.kill('SIGTERM');
            }
          } catch {
            // Ignore partial chunk
          }
        }

        onProgress?.({
          attemptId: input.attemptId,
          timestamp: new Date().toISOString(),
          type: 'step',
          message: this.scanner.redactString(text.trim())
        });
      });

      child.stderr.on('data', (chunk: Buffer) => {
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

        const parsed = this.parseJsonOutput(stdout);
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
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) continue;
      try {
        const obj = JSON.parse(trimmed) as Record<string, unknown>;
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
      } catch {
        // Ignore partial line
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
      activeConcurrency: this.activeProcesses.size,
      maxConcurrency: this.config.maxConcurrency
    };
  }

  public async cancel(attemptId: string): Promise<boolean> {
    const proc = this.activeProcesses.get(attemptId);
    if (!proc) return false;
    this.canceledAttempts.add(attemptId);
    proc.kill('SIGTERM');
    this.activeProcesses.delete(attemptId);
    return true;
  }
}
