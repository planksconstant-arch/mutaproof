/**
 * @conclave/adapters — Scripted Worker Adapter
 * Executes deterministic, real file modifications inside sandboxed git worktrees
 * for unit/integration testing and reproducible benchmark evaluation.
 */

import fs from 'node:fs/promises';
import path from 'node:path';
import { SecretScanner, type DataPolicyTier, type ModelFamily } from '@conclave/core';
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

export interface ScriptedTaskHandlerResult {
  filesToWrite: Record<string, string>;
  simulatedLatencyMs?: number;
  inputTokens?: number;
  outputTokens?: number;
  stdoutMessage?: string;
  stderrMessage?: string;
  exitCode?: number;
}

export type ScriptedTaskHandler = (input: TaskInput) => Promise<ScriptedTaskHandlerResult>;

export interface ScriptedAdapterOptions {
  adapterKey: string;
  displayName: string;
  family: ModelFamily;
  dataPolicyTier?: DataPolicyTier;
  inputPricePerMillionUsd?: number;
  outputPricePerMillionUsd?: number;
  handler: ScriptedTaskHandler;
}

export class ScriptedWorkerAdapter implements ProviderAdapter {
  private readonly options: Required<ScriptedAdapterOptions>;
  private readonly usageByAttempt = new Map<string, TokenUsage>();
  private readonly activeAttempts = new Set<string>();
  private readonly canceledAttempts = new Set<string>();
  private readonly scanner = new SecretScanner();

  public constructor(options: ScriptedAdapterOptions) {
    this.options = {
      dataPolicyTier: 'zero_retention_api',
      inputPricePerMillionUsd: 3.0,
      outputPricePerMillionUsd: 15.0,
      ...options
    };
  }

  public capabilities(): ProviderCapabilities {
    return {
      adapterKey: this.options.adapterKey,
      displayName: this.options.displayName,
      family: this.options.family,
      dataPolicyTier: this.options.dataPolicyTier,
      egressHosts: ['localhost'],
      supportedTaskTypes: ['plan', 'core_logic', 'database', 'ui', 'test', 'critic'],
      supportsStreaming: true,
      supportsSchemaEnforcement: true,
      supportsCancellation: true,
      supportsMultiTurn: true,
      supportsSkillLoading: true,
      canDisableInternalFanout: true,
      maxContextTokens: 200000,
      pinnedVersionRange: '1.0.0',
      observedVersion: '1.0.0',
      officialDocsUrl: 'https://modelcontextprotocol.io/specification/2026-07-28',
      termsOfServiceUrl: 'https://www.apache.org/licenses/LICENSE-2.0'
    };
  }

  public async health(): Promise<HealthCheckResult> {
    return {
      healthy: true,
      version: '1.0.0',
      versionMatchesPin: true,
      authenticated: true,
      regionAllowed: true,
      latencyMs: 1
    };
  }

  public async run_task(input: TaskInput, onProgress?: ProgressCallback): Promise<TaskResult> {
    const start = Date.now();
    this.activeAttempts.add(input.attemptId);

    if (input.envVars) {
      for (const val of Object.values(input.envVars)) {
        this.scanner.registerSecret(val);
      }
    }

    onProgress?.({
      attemptId: input.attemptId,
      timestamp: new Date().toISOString(),
      type: 'init',
      message: `Starting task ${input.taskId} on ${this.options.adapterKey}`
    });

    const outcome = await this.options.handler(input);

    if (outcome.simulatedLatencyMs && outcome.simulatedLatencyMs > 0) {
      await new Promise((r) => setTimeout(r, outcome.simulatedLatencyMs));
    }

    if (this.canceledAttempts.has(input.attemptId)) {
      this.activeAttempts.delete(input.attemptId);
      const zeroUsage: TokenUsage = { inputTokens: 0, outputTokens: 0, totalTokens: 0 };
      return {
        attemptId: input.attemptId,
        status: 'canceled',
        exitCode: 130,
        rawStdout: '',
        rawStderr: 'Canceled by orchestrator',
        filesTouched: [],
        usage: zeroUsage,
        cost: { inputCostUsd: 0, outputCostUsd: 0, totalCostUsd: 0, priceTableVersion: '2026-10-21' },
        wallClockDurationMs: Date.now() - start
      };
    }

    const filesTouched: string[] = [];
    for (const [relPath, content] of Object.entries(outcome.filesToWrite)) {
      const absPath = path.join(input.workingDirectory, relPath);
      await fs.mkdir(path.dirname(absPath), { recursive: true });
      await fs.writeFile(absPath, content, 'utf8');
      filesTouched.push(relPath.replace(/\\/g, '/'));
    }

    const inputTokens = outcome.inputTokens ?? 1500;
    const outputTokens = outcome.outputTokens ?? 900;
    const usage: TokenUsage = {
      inputTokens,
      outputTokens,
      totalTokens: inputTokens + outputTokens
    };
    this.usageByAttempt.set(input.attemptId, usage);

    const inputCostUsd = (inputTokens / 1_000_000) * this.options.inputPricePerMillionUsd;
    const outputCostUsd = (outputTokens / 1_000_000) * this.options.outputPricePerMillionUsd;

    this.activeAttempts.delete(input.attemptId);

    const exitCode = outcome.exitCode ?? 0;
    return {
      attemptId: input.attemptId,
      status: exitCode === 0 ? 'success' : 'adapter_error',
      exitCode,
      rawStdout: this.scanner.redactString(outcome.stdoutMessage ?? `Completed ${input.taskId}`),
      rawStderr: this.scanner.redactString(outcome.stderrMessage ?? ''),
      filesTouched,
      usage,
      cost: {
        inputCostUsd,
        outputCostUsd,
        totalCostUsd: inputCostUsd + outputCostUsd,
        priceTableVersion: '2026-10-21'
      },
      wallClockDurationMs: Date.now() - start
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
      activeConcurrency: this.activeAttempts.size,
      maxConcurrency: 8
    };
  }

  public async cancel(attemptId: string): Promise<boolean> {
    if (!this.activeAttempts.has(attemptId)) return false;
    this.canceledAttempts.add(attemptId);
    this.activeAttempts.delete(attemptId);
    return true;
  }
}
