/**
 * @conclave/adapters — OpenAI Codex CLI Adapter (`codex_local`)
 * Official CLI Docs: https://developers.openai.com/codex/noninteractive
 * Official Business Terms: https://openai.com/policies/business-terms/
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { SecretScanner } from '@conclave/core';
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

export interface CodexAdapterConfig {
  binaryPath?: string;
  binaryPrefixArgs?: string[];
  defaultModel?: string;
  maxConcurrency?: number;
  inputPricePerMillionUsd?: number;
  outputPricePerMillionUsd?: number;
}

export class CodexCliAdapter implements ProviderAdapter {
  private readonly config: Required<CodexAdapterConfig>;
  private readonly activeProcesses = new Map<string, ChildProcess>();
  private readonly canceledAttempts = new Set<string>();
  private readonly usageByAttempt = new Map<string, TokenUsage>();
  private readonly scanner = new SecretScanner();

  public constructor(config: CodexAdapterConfig = {}) {
    this.config = {
      binaryPath: config.binaryPath ?? 'codex',
      binaryPrefixArgs: config.binaryPrefixArgs ?? [],
      defaultModel: config.defaultModel ?? 'gpt-5-codex',
      maxConcurrency: config.maxConcurrency ?? 4,
      inputPricePerMillionUsd: config.inputPricePerMillionUsd ?? 2.5,
      outputPricePerMillionUsd: config.outputPricePerMillionUsd ?? 10.0
    };
  }

  public capabilities(): ProviderCapabilities {
    return {
      adapterKey: 'codex_local',
      displayName: 'OpenAI Codex CLI',
      family: 'openai',
      dataPolicyTier: 'zero_retention_api',
      egressHosts: ['api.openai.com'],
      supportedTaskTypes: ['plan', 'core_logic', 'database', 'ui', 'test', 'critic', 'tiebreaker'],
      supportsStreaming: true,
      supportsSchemaEnforcement: true,
      supportsCancellation: true,
      supportsMultiTurn: true,
      supportsSkillLoading: true,
      canDisableInternalFanout: true,
      maxContextTokens: 200000,
      pinnedVersionRange: '>=0.1.0 <2.0.0',
      observedVersion: '0.1.0',
      officialDocsUrl: 'https://developers.openai.com/codex/noninteractive',
      termsOfServiceUrl: 'https://openai.com/policies/business-terms/'
    };
  }

  public buildCliArgs(input: TaskInput): string[] {
    const args: string[] = [
      ...this.config.binaryPrefixArgs,
      'exec',
      input.prompt,
      '--json',
      '--sandbox',
      'workspace-write',
      '--ignore-user-config',
      '--ignore-rules',
      '--ephemeral',
      '--model',
      input.modelOverride ?? this.config.defaultModel
    ];

    return args;
  }

  public async health(): Promise<HealthCheckResult> {
    const start = Date.now();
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
          version: 'not-installed',
          versionMatchesPin: false,
          authenticated: false,
          regionAllowed: true,
          latencyMs: Date.now() - start,
          error: err.message
        });
      });
      proc.on('close', (code) => {
        resolve({
          healthy: code === 0,
          version: out.trim(),
          versionMatchesPin: code === 0,
          authenticated: Boolean(process.env.CODEX_API_KEY || process.env.OPENAI_API_KEY) || code === 0,
          regionAllowed: true,
          latencyMs: Date.now() - start
        });
      });
    });
  }

  public async run_task(input: TaskInput, onProgress?: ProgressCallback): Promise<TaskResult> {
    const start = Date.now();
    if (input.envVars) {
      for (const val of Object.values(input.envVars)) {
        this.scanner.registerSecret(val);
      }
    }

    const args = this.buildCliArgs(input);
    return new Promise((resolve) => {
      const child = spawn(this.config.binaryPath, args, {
        cwd: input.workingDirectory,
        env: { ...process.env, ...input.envVars },
        stdio: ['ignore', 'pipe', 'pipe']
      });

      this.activeProcesses.set(input.attemptId, child);
      let stdout = '';
      let stderr = '';
      let timedOut = false;

      const timer = setTimeout(() => {
        timedOut = true;
        child.kill('SIGTERM');
      }, input.timeoutMs);

      child.stdout.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf8');
        stdout += text;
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
            priceTableVersion: '2026-10-21'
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

        const usage = this.parseCodexJsonlUsage(stdout);
        this.usageByAttempt.set(input.attemptId, usage);

        const inputCostUsd =
          (usage.inputTokens / 1_000_000) * this.config.inputPricePerMillionUsd;
        const outputCostUsd =
          (usage.outputTokens / 1_000_000) * this.config.outputPricePerMillionUsd;

        resolve({
          attemptId: input.attemptId,
          status: wasCanceled
            ? 'canceled'
            : timedOut
              ? 'timeout'
              : code === 0
                ? 'success'
                : 'adapter_error',
          exitCode: wasCanceled ? 130 : (code ?? 1),
          rawStdout: this.scanner.redactString(stdout),
          rawStderr: this.scanner.redactString(stderr),
          filesTouched: [],
          usage,
          cost: {
            inputCostUsd,
            outputCostUsd,
            totalCostUsd: inputCostUsd + outputCostUsd,
            priceTableVersion: '2026-10-21'
          },
          wallClockDurationMs: Date.now() - start
        });
      });
    });
  }

  public parseCodexJsonlUsage(rawStdout: string): TokenUsage {
    let inputTokens = 0;
    let outputTokens = 0;
    let cachedTokens = 0;
    let reasoningTokens = 0;

    for (const line of rawStdout.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) continue;
      try {
        const obj = JSON.parse(trimmed) as Record<string, unknown>;
        if (obj.type === 'turn.completed') {
          const usage = obj.usage as Record<string, number> | undefined;
          if (usage) {
            inputTokens += usage.input_tokens ?? 0;
            outputTokens += usage.output_tokens ?? 0;
            cachedTokens += usage.cached_input_tokens ?? 0;
            reasoningTokens += usage.reasoning_output_tokens ?? 0;
          }
        }
      } catch {
        // Ignore non-JSON lines
      }
    }

    return {
      inputTokens,
      outputTokens,
      cachedTokens,
      reasoningTokens,
      totalTokens: inputTokens + outputTokens + reasoningTokens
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
    proc.kill('SIGTERM');
    this.activeProcesses.delete(attemptId);
    return true;
  }
}
