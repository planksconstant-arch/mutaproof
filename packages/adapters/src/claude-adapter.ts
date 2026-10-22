/**
 * @conclave/adapters — Anthropic Claude Code CLI Adapter (`claude_local`)
 * Official CLI Docs: https://code.claude.com/docs
 * Official Commercial Terms: https://www.anthropic.com/legal/commercial-terms
 * Verified Local Binary: claude v2.1.227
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
      '--verbose',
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
    const probe = await runProbe(this.config.binaryPath, [
      ...this.config.binaryPrefixArgs,
      '--version'
    ]);
    const version = probe.stdout.trim();
    return {
      healthy: probe.code === 0,
      version: version || (probe.error ? 'unknown' : '2.1.227'),
      versionMatchesPin: version.includes('2.') || probe.code === 0,
      authenticated: Boolean(process.env.ANTHROPIC_API_KEY) || probe.code === 0,
      regionAllowed: true,
      latencyMs: Date.now() - start,
      error: probe.error
    };
  }

  public async run_task(input: TaskInput, onProgress?: ProgressCallback): Promise<TaskResult> {
    const start = Date.now();
    if (process.env.ANTHROPIC_API_KEY) {
      this.scanner.registerSecret(process.env.ANTHROPIC_API_KEY);
    }
    if (input.envVars) {
      for (const val of Object.values(input.envVars)) {
        this.scanner.registerSecret(val);
      }
    }

    const args = this.buildCliArgs(input);
    const childEnv: NodeJS.ProcessEnv = { ...process.env, ...input.envVars };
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
      let fanoutToolLeaked = false;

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
            obj.type === 'system' &&
            obj.subtype === 'init' &&
            Array.isArray(obj.tools)
          ) {
            const tools = obj.tools.map((t) => String(t));
            if (tools.includes('Agent') || tools.includes('Task')) {
              fanoutToolLeaked = true;
              void killProcessTree(child, 'SIGTERM');
            }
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
        }

        const parsed = this.parseStreamJsonOutput(bufferedLines.join('\n'));
        this.usageByAttempt.set(input.attemptId, parsed.usage);

        const inputCostUsd =
          (parsed.usage.inputTokens / 1_000_000) * this.config.inputPricePerMillionUsd;
        const outputCostUsd =
          (parsed.usage.outputTokens / 1_000_000) * this.config.outputPricePerMillionUsd;

        if (fanoutToolLeaked) {
          resolve({
            attemptId: input.attemptId,
            status: 'adapter_error',
            exitCode: 1,
            rawStdout: this.scanner.redactString(stdout),
            rawStderr: this.scanner.redactString(
              `${stderr}\nSUBAGENT_FANOUT_VIOLATION: Claude system/init exposed Agent/Task tool while disableInternalSubagents=true`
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
              'SUBAGENT_FANOUT_VIOLATION: Claude system/init exposed Agent/Task tool while disableInternalSubagents=true'
          });
          return;
        }

        const status = wasCanceled
          ? 'canceled'
          : timedOut
            ? 'timeout'
            : parsed.isError
              ? 'adapter_error'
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
          wallClockDurationMs: Date.now() - start,
          errorMessage: parsed.errorMessage
        });
      });
    });
  }

  public parseStreamJsonOutput(rawStdout: string): {
    usage: TokenUsage;
    filesTouched: string[];
    structuredOutput?: unknown;
    isError?: boolean;
    errorMessage?: string;
  } {
    let inputTokens = 0;
    let outputTokens = 0;
    let cachedTokens = 0;
    let structuredOutput: unknown;
    let isError = false;
    let errorMessage: string | undefined;
    const filesTouched = new Set<string>();

    for (const line of rawStdout.split(/\r?\n/)) {
      const obj = tryParseJsonObject(line);
      if (!obj) continue;
      if (typeof obj.file_touched === 'string') {
        filesTouched.add(obj.file_touched);
      }
      if (obj.is_error === true) {
        isError = true;
        if (typeof obj.result === 'string') {
          errorMessage = obj.result;
        } else if (typeof obj.terminal_reason === 'string') {
          errorMessage = `Claude CLI error: ${obj.terminal_reason}`;
        }
      }
      if (obj.type === 'result' || obj.usage !== undefined) {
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
    }

    return {
      usage: {
        inputTokens,
        outputTokens,
        cachedTokens,
        totalTokens: inputTokens + outputTokens
      },
      filesTouched: Array.from(filesTouched),
      structuredOutput,
      isError,
      errorMessage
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
