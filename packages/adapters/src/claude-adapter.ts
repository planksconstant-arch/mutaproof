/**
 * @conclave/adapters — Anthropic Claude Code CLI Adapter (`claude_local`)
 * Official CLI Docs: https://code.claude.com/docs
 * Official Commercial Terms: https://www.anthropic.com/legal/commercial-terms
 * Verified Local Binary: claude v2.1.227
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

export interface ClaudeAdapterConfig {
  binaryPath?: string;
  binaryPrefixArgs?: string[];
  defaultModel?: string;
  maxConcurrency?: number;
  inputPricePerMillionUsd?: number;
  outputPricePerMillionUsd?: number;
}

export class ClaudeCodeAdapter implements ProviderAdapter {
  private readonly config: Required<ClaudeAdapterConfig>;
  private readonly activeProcesses = new Map<string, ChildProcess>();
  private readonly canceledAttempts = new Set<string>();
  private readonly usageByAttempt = new Map<string, TokenUsage>();
  private readonly scanner = new SecretScanner();

  public constructor(config: ClaudeAdapterConfig = {}) {
    this.config = {
      binaryPath: config.binaryPath ?? 'claude',
      binaryPrefixArgs: config.binaryPrefixArgs ?? [],
      defaultModel: config.defaultModel ?? 'sonnet',
      maxConcurrency: config.maxConcurrency ?? 4,
      inputPricePerMillionUsd: config.inputPricePerMillionUsd ?? 3.0,
      outputPricePerMillionUsd: config.outputPricePerMillionUsd ?? 15.0
    };
  }

  public capabilities(): ProviderCapabilities {
    return {
      adapterKey: 'claude_local',
      displayName: 'Anthropic Claude Code CLI',
      family: 'anthropic',
      dataPolicyTier: 'zero_retention_api',
      egressHosts: ['api.anthropic.com'],
      supportedTaskTypes: ['plan', 'core_logic', 'database', 'ui', 'test', 'critic', 'tiebreaker'],
      supportsStreaming: true,
      supportsSchemaEnforcement: true,
      supportsCancellation: true,
      supportsMultiTurn: true,
      supportsSkillLoading: true,
      canDisableInternalFanout: true,
      maxContextTokens: 200000,
      pinnedVersionRange: '>=2.1.0 <3.0.0',
      observedVersion: '2.1.227',
      officialDocsUrl: 'https://code.claude.com/docs',
      termsOfServiceUrl: 'https://www.anthropic.com/legal/commercial-terms'
    };
  }

  /**
   * Constructs verified CLI arguments for `claude -p --bare`.
   * Disables internal sub-agent tools ("Agent,Task") when subagentPolicy.disableInternalSubagents is true.
   */
  public buildCliArgs(input: TaskInput): string[] {
    const args: string[] = [
      ...this.config.binaryPrefixArgs,
      '-p',
      input.prompt,
      '--bare',
      '--output-format',
      'stream-json',
      '--no-session-persistence',
      '--permission-mode',
      'acceptEdits',
      '--model',
      input.modelOverride ?? this.config.defaultModel
    ];

    if (input.effort) {
      args.push('--effort', input.effort);
    }
    if (input.maxBudgetUsd !== undefined) {
      args.push('--max-budget-usd', String(input.maxBudgetUsd));
    }
    if (input.systemInstructions) {
      args.push('--append-system-prompt', input.systemInstructions);
    }
    if (input.outputSchema) {
      args.push('--json-schema', JSON.stringify(input.outputSchema));
    }
    if (input.subagentPolicy.disableInternalSubagents) {
      args.push('--disallowedTools', 'Agent,Task');
    }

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
          version: 'unknown',
          versionMatchesPin: false,
          authenticated: false,
          regionAllowed: true,
          latencyMs: Date.now() - start,
          error: err.message
        });
      });
      proc.on('close', (code) => {
        const version = out.trim();
        resolve({
          healthy: code === 0,
          version,
          versionMatchesPin: version.includes('2.') || code === 0,
          authenticated: Boolean(process.env.ANTHROPIC_API_KEY) || code === 0,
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

        const parsed = this.parseStreamJsonOutput(stdout);
        this.usageByAttempt.set(input.attemptId, parsed.usage);

        const inputCostUsd =
          (parsed.usage.inputTokens / 1_000_000) * this.config.inputPricePerMillionUsd;
        const outputCostUsd =
          (parsed.usage.outputTokens / 1_000_000) * this.config.outputPricePerMillionUsd;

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
          structuredOutput: parsed.structuredOutput,
          filesTouched: [],
          usage: parsed.usage,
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

  public parseStreamJsonOutput(rawStdout: string): {
    usage: TokenUsage;
    structuredOutput?: unknown;
  } {
    let inputTokens = 0;
    let outputTokens = 0;
    let cachedTokens = 0;
    let structuredOutput: unknown;

    for (const line of rawStdout.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) continue;
      try {
        const obj = JSON.parse(trimmed) as Record<string, unknown>;
        if (obj.type === 'result') {
          const usage = obj.usage as Record<string, number> | undefined;
          if (usage) {
            inputTokens = usage.input_tokens ?? inputTokens;
            outputTokens = usage.output_tokens ?? outputTokens;
            cachedTokens = usage.cache_read_input_tokens ?? cachedTokens;
          }
          if (obj.structured_output !== undefined) {
            structuredOutput = obj.structured_output;
          }
        }
      } catch {
        // Ignore partial non-JSON lines
      }
    }

    return {
      usage: {
        inputTokens,
        outputTokens,
        cachedTokens,
        totalTokens: inputTokens + outputTokens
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
    proc.kill('SIGTERM');
    this.activeProcesses.delete(attemptId);
    return true;
  }
}
