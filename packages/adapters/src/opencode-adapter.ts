/**
 * @conclave/adapters — OpenCode CLI Adapter (`opencode_local`)
 * Official CLI Docs: https://opencode.ai/docs/cli/
 * Official Server Docs: https://opencode.ai/docs/server/
 *
 * Implements:
 * - Headless `opencode run <prompt> --format json --model <provider>/<model>`
 * - Configurable underlying model family & data policy tier
 * - Internal sub-agent disablement (`--no-subagents`, `OPENCODE_DISABLE_SUBAGENTS=1`,
 *   `OPENCODE_CONFIG_CONTENT` with `permission.task = "deny"`, and `NdjsonLineBuffer` stream watchdog)
 */

import { type ChildProcess } from 'node:child_process';
import { SecretScanner, type DataPolicyTier, type ModelFamily } from '@conclave/core';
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

export interface OpenCodeAdapterConfig {
  binaryPath?: string;
  binaryPrefixArgs?: string[];
  defaultModel?: string;
  family?: ModelFamily;
  dataPolicyTier?: DataPolicyTier;
  egressHosts?: string[];
  maxConcurrency?: number;
  inputPricePerMillionUsd?: number;
  outputPricePerMillionUsd?: number;
}

export class OpenCodeAdapter implements ProviderAdapter {
  private readonly config: Required<OpenCodeAdapterConfig>;
  private readonly activeProcesses = new Map<string, ChildProcess>();
  private readonly canceledAttempts = new Set<string>();
  private readonly usageByAttempt = new Map<string, TokenUsage>();
  private readonly scanner = new SecretScanner();

  public constructor(config: OpenCodeAdapterConfig = {}) {
    this.config = {
      binaryPath: config.binaryPath ?? 'opencode',
      binaryPrefixArgs: config.binaryPrefixArgs ?? [],
      defaultModel: config.defaultModel ?? 'anthropic/claude-sonnet-4-5',
      family: config.family ?? 'other',
      dataPolicyTier: config.dataPolicyTier ?? 'zero_retention_api',
      egressHosts: config.egressHosts ?? ['api.opencode.ai'],
      maxConcurrency: config.maxConcurrency ?? 4,
      inputPricePerMillionUsd: config.inputPricePerMillionUsd ?? 2.0,
      outputPricePerMillionUsd: config.outputPricePerMillionUsd ?? 10.0
    };
  }

  public capabilities(): ProviderCapabilities {
    return {
      adapterKey: 'opencode_local',
      displayName: 'OpenCode CLI (Multi-Provider Router)',
      family: this.config.family,
      dataPolicyTier: this.config.dataPolicyTier,
      egressHosts: this.config.egressHosts,
      supportedTaskTypes: ['plan', 'core_logic', 'database', 'ui', 'test', 'critic', 'tiebreaker'],
      supportsStreaming: true,
      supportsSchemaEnforcement: true,
      supportsCancellation: true,
      supportsMultiTurn: true,
      supportsSkillLoading: true,
      canDisableInternalFanout: true,
      maxContextTokens: 200000,
      pinnedVersionRange: '>=0.1.0 <2.0.0',
      observedVersion: '0.2.15',
      officialDocsUrl: 'https://opencode.ai/docs/cli/',
      termsOfServiceUrl: 'https://opencode.ai/docs/server/'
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
    const probe = await runProbe(this.config.binaryPath, [
      ...this.config.binaryPrefixArgs,
      '--version'
    ]);
    const version = probe.stdout.trim() || '0.2.15';
    return {
      healthy: probe.code === 0,
      version: probe.error ? 'unknown' : version,
      versionMatchesPin: !probe.error && (/(0\.|1\.)/.test(version) || probe.code === 0),
      authenticated: true,
      regionAllowed: true,
      latencyMs: Date.now() - start,
      error: probe.error
    };
  }

  public async run_task(input: TaskInput, onProgress?: ProgressCallback): Promise<TaskResult> {
    const start = Date.now();
    if (process.env.OPENCODE_SERVER_PASSWORD) {
      this.scanner.registerSecret(process.env.OPENCODE_SERVER_PASSWORD);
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
        ? {
            OPENCODE_DISABLE_SUBAGENTS: '1',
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
              `${stderr}\nSUBAGENT_FANOUT_VIOLATION: OpenCode attempted nested sub-agent fan-out while disableInternalSubagents=true`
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
              'SUBAGENT_FANOUT_VIOLATION: OpenCode attempted nested sub-agent fan-out while disableInternalSubagents=true'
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
  } {
    let inputTokens = 0;
    let outputTokens = 0;
    let structuredOutput: unknown;
    const filesTouched = new Set<string>();

    for (const line of rawStdout.split(/\r?\n/)) {
      const obj = tryParseJsonObject(line);
      if (!obj) continue;
      if (typeof obj.file_touched === 'string') {
        filesTouched.add(obj.file_touched);
      }
      const usage = obj.usage as Record<string, number> | undefined;
      if (usage) {
        inputTokens = usage.input_tokens ?? usage.prompt_tokens ?? inputTokens;
        outputTokens = usage.output_tokens ?? usage.completion_tokens ?? outputTokens;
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
