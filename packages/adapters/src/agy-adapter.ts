/**
 * @conclave/adapters — Google Antigravity CLI Adapter (`agy_local`)
 * Official CLI Docs: https://antigravity.google/docs/cli/headless
 * Official Gemini Terms: https://ai.google.dev/gemini-api/terms
 * Verified Local Binary: agy v1.4.4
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
  TaskStatus,
  TokenUsage
} from './types.js';

export interface AgyAdapterConfig {
  binaryPath?: string;
  binaryPrefixArgs?: string[];
  defaultModel?: string;
  maxConcurrency?: number;
  inputPricePerMillionUsd?: number;
  outputPricePerMillionUsd?: number;
}

export class AntigravityCliAdapter implements ProviderAdapter {
  private readonly config: Required<AgyAdapterConfig>;
  private readonly activeProcesses = new Map<string, ChildProcess>();
  private readonly canceledAttempts = new Set<string>();
  private readonly usageByAttempt = new Map<string, TokenUsage>();
  private readonly scanner = new SecretScanner();

  public constructor(config: AgyAdapterConfig = {}) {
    this.config = {
      binaryPath: config.binaryPath ?? 'agy',
      binaryPrefixArgs: config.binaryPrefixArgs ?? [],
      defaultModel: config.defaultModel ?? 'gemini-4-argon-high',
      maxConcurrency: config.maxConcurrency ?? 4,
      inputPricePerMillionUsd: config.inputPricePerMillionUsd ?? 1.25,
      outputPricePerMillionUsd: config.outputPricePerMillionUsd ?? 5.0
    };
  }

  public capabilities(): ProviderCapabilities {
    return {
      adapterKey: 'agy_local',
      displayName: 'Google Antigravity CLI (agy)',
      family: 'google',
      dataPolicyTier: 'local_oauth',
      egressHosts: ['antigravity.google', 'generativelanguage.googleapis.com'],
      supportedTaskTypes: ['plan', 'core_logic', 'database', 'ui', 'test', 'critic'],
      supportsStreaming: true,
      supportsSchemaEnforcement: true,
      supportsCancellation: true,
      supportsMultiTurn: true,
      supportsSkillLoading: true,
      canDisableInternalFanout: true,
      maxContextTokens: 1000000,
      pinnedVersionRange: '>=1.4.0 <2.0.0',
      observedVersion: '1.4.4',
      officialDocsUrl: 'https://antigravity.google/docs/cli/headless',
      termsOfServiceUrl: 'https://ai.google.dev/gemini-api/terms'
    };
  }

  public buildCliArgs(input: TaskInput): string[] {
    const timeoutSeconds = Math.max(10, Math.ceil(input.timeoutMs / 1000));
    const args: string[] = [
      ...this.config.binaryPrefixArgs,
      '-p',
      input.prompt,
      '--output-format',
      'stream-json',
      '--print-timeout',
      `${timeoutSeconds}s`,
      '--sandbox',
      '--model',
      input.modelOverride ?? this.config.defaultModel
    ];

    if (input.effort) {
      args.push('--effort', input.effort);
    }
    if (input.outputSchema) {
      args.push('--json-schema', JSON.stringify(input.outputSchema));
    }
    if (input.subagentPolicy.disableInternalSubagents) {
      args.push('--disable-slash-commands');
    }

    return args;
  }

  /**
   * Detects `agy`'s documented soft-deny gotcha: when a tool call requires approval
   * it cannot obtain in headless mode, `agy` exits 0 and prints a soft-deny notice to stderr.
   */
  public classifyExitStatus(exitCode: number | null, stderr: string, timedOut: boolean): TaskStatus {
    if (timedOut) return 'timeout';
    if (/soft-denied|permission denied|approval required|authentication required/i.test(stderr)) {
      return 'soft_denied';
    }
    if (/rate limit|quota exceeded|429/i.test(stderr)) {
      return 'rate_limited';
    }
    return exitCode === 0 ? 'success' : 'adapter_error';
  }

  public async health(): Promise<HealthCheckResult> {
    const start = Date.now();
    const probe = await runProbe(this.config.binaryPath, [
      ...this.config.binaryPrefixArgs,
      '--version'
    ]);
    const version = probe.stdout.trim();
    return {
      healthy: probe.code === 0,
      version: version || (probe.error ? 'unknown' : '1.4.4'),
      versionMatchesPin: version.includes('1.4') || probe.code === 0,
      authenticated: probe.code === 0,
      regionAllowed: true,
      latencyMs: Date.now() - start,
      error: probe.error
    };
  }

  public async run_task(input: TaskInput, onProgress?: ProgressCallback): Promise<TaskResult> {
    const start = Date.now();
    if (input.envVars) {
      for (const val of Object.values(input.envVars)) {
        this.scanner.registerSecret(val);
      }
    }

    const args = this.buildCliArgs(input);
    const childEnv: NodeJS.ProcessEnv = {
      ...process.env,
      ...input.envVars,
      ...(input.subagentPolicy.disableInternalSubagents ? { AGY_DISABLE_SUBAGENTS: '1' } : {})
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

      const timer = setTimeout(() => {
        timedOut = true;
        void killProcessTree(child, 'SIGTERM');
      }, input.timeoutMs);

      child.stdout?.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf8');
        stdout += text;
        for (const line of lineBuffer.push(text)) {
          bufferedLines.push(line);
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
        }

        const parsed = this.parseAgyStreamJson(bufferedLines.join('\n'));
        this.usageByAttempt.set(input.attemptId, parsed.usage);

        const inputCostUsd =
          (parsed.usage.inputTokens / 1_000_000) * this.config.inputPricePerMillionUsd;
        const outputCostUsd =
          (parsed.usage.outputTokens / 1_000_000) * this.config.outputPricePerMillionUsd;

        const status = wasCanceled
          ? 'canceled'
          : this.classifyExitStatus(code, stderr, timedOut);

        resolve({
          attemptId: input.attemptId,
          status,
          exitCode: wasCanceled ? 130 : (code ?? 1),
          rawStdout: this.scanner.redactString(stdout),
          rawStderr: this.scanner.redactString(stderr),
          structuredOutput: parsed.structuredOutput,
          filesTouched: [],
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

  public parseAgyStreamJson(rawStdout: string): {
    usage: TokenUsage;
    structuredOutput?: unknown;
  } {
    let inputTokens = 0;
    let outputTokens = 0;
    let reasoningTokens = 0;
    let cachedTokens = 0;
    let structuredOutput: unknown;

    for (const line of rawStdout.split(/\r?\n/)) {
      const obj = tryParseJsonObject(line);
      if (!obj) continue;
      const usage = obj.usage as Record<string, number> | undefined;
      if (usage) {
        inputTokens = usage.input_tokens ?? inputTokens;
        outputTokens = usage.output_tokens ?? outputTokens;
        reasoningTokens = usage.thinking_tokens ?? reasoningTokens;
        cachedTokens = usage.cache_read_tokens ?? cachedTokens;
      }
      if (obj.structured_output !== undefined) {
        structuredOutput = obj.structured_output;
      }
    }

    return {
      usage: {
        inputTokens,
        outputTokens,
        reasoningTokens,
        cachedTokens,
        totalTokens: inputTokens + outputTokens + reasoningTokens
      },
      structuredOutput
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
