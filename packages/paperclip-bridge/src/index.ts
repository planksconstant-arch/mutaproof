/**
 * @conclave/paperclip-bridge — Paperclip Control Plane & Adapter Bridge Layer
 * Implements ADR-0012:
 * Bridges Conclave's `ProviderAdapter` contract with Paperclip's `@paperclipai/adapter-utils`
 * (`ServerAdapterModule`, `AdapterExecutionContext`, `AdapterExecutionResult`) and synchronizes
 * org chart agents, issues/tickets, approvals, and budgets with Paperclip.
 * Official Source Reference: https://github.com/paperclipai/paperclip
 */

import { SecretScanner } from '@conclave/core';
import type { ProviderAdapter, TaskInput } from '@conclave/adapters';

export interface AdapterAgent {
  id: string;
  companyId: string;
  name: string;
  role: 'planner' | 'squad_lead' | 'worker' | 'critic' | 'tiebreaker';
  reportsToAgentId?: string;
  adapterType: string;
  adapterConfig: Record<string, unknown>;
  monthlyBudgetUsd: number;
  spentUsd: number;
}

export interface AdapterRuntime {
  sessionId: string;
  issueId: string;
  workingDirectory: string;
  prompt: string;
  timeoutMs?: number;
  maxBudgetUsd?: number;
  outputSchema?: Record<string, unknown>;
}

export interface AdapterInvocationMeta {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costUsd: number;
  durationMs: number;
  status: string;
}

/**
 * Matches `@paperclipai/adapter-utils` `AdapterExecutionContext`
 */
export interface AdapterExecutionContext {
  runId: string;
  agent: AdapterAgent;
  runtime: AdapterRuntime;
  config: Record<string, unknown>;
  context: Record<string, unknown>;
  onLog: (stream: 'stdout' | 'stderr', chunk: string) => Promise<void>;
  onMeta?: (meta: AdapterInvocationMeta) => Promise<void>;
  authToken?: string;
}

export interface AdapterExecutionResult {
  exitCode: number;
  status: string;
  stdout: string;
  stderr: string;
  filesTouched: string[];
  structuredOutput?: unknown;
  usage: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
  };
  costUsd: number;
}

export interface TranscriptEntry {
  timestamp: string;
  stream: 'stdout' | 'stderr' | 'system';
  text: string;
}

/**
 * Matches Paperclip's `ServerAdapterModule` contract (`server/index.ts`)
 */
export interface ServerAdapterModule {
  typeKey: string;
  label: string;
  execute(ctx: AdapterExecutionContext): Promise<AdapterExecutionResult>;
  test(): Promise<{ ok: boolean; version: string; message?: string }>;
  parse(rawStdout: string): TranscriptEntry[];
}

/**
 * Wraps any Conclave `ProviderAdapter` into a Paperclip-compatible `ServerAdapterModule`.
 */
export function toPaperclipServerAdapter(adapter: ProviderAdapter): ServerAdapterModule {
  const caps = adapter.capabilities();
  const scanner = new SecretScanner();

  return {
    typeKey: caps.adapterKey,
    label: caps.displayName,
    async execute(ctx: AdapterExecutionContext): Promise<AdapterExecutionResult> {
      const taskInput: TaskInput = {
        runId: ctx.runId,
        taskId: ctx.runtime.issueId,
        attemptId: ctx.runtime.sessionId,
        prompt: ctx.runtime.prompt,
        workingDirectory: ctx.runtime.workingDirectory,
        timeoutMs: ctx.runtime.timeoutMs ?? 120000,
        maxBudgetUsd: ctx.runtime.maxBudgetUsd,
        outputSchema: ctx.runtime.outputSchema,
        subagentPolicy: {
          disableInternalSubagents: true
        }
      };

      const res = await adapter.run_task(taskInput, (ev) => {
        void ctx.onLog('stdout', scanner.redactString(ev.message));
      });

      if (res.rawStderr) {
        await ctx.onLog('stderr', scanner.redactString(res.rawStderr));
      }

      await ctx.onMeta?.({
        inputTokens: res.usage.inputTokens,
        outputTokens: res.usage.outputTokens,
        totalTokens: res.usage.totalTokens,
        costUsd: res.cost.totalCostUsd,
        durationMs: res.wallClockDurationMs,
        status: res.status
      });

      return {
        exitCode: res.exitCode,
        status: res.status,
        stdout: res.rawStdout,
        stderr: res.rawStderr,
        filesTouched: res.filesTouched,
        structuredOutput: res.structuredOutput,
        usage: {
          inputTokens: res.usage.inputTokens,
          outputTokens: res.usage.outputTokens,
          totalTokens: res.usage.totalTokens
        },
        costUsd: res.cost.totalCostUsd
      };
    },
    async test() {
      const h = await adapter.health();
      return {
        ok: h.healthy,
        version: h.version,
        message: h.error
      };
    },
    parse(rawStdout: string): TranscriptEntry[] {
      const redacted = scanner.redactString(rawStdout);
      return redacted
        .split(/\r?\n/)
        .filter((l) => l.trim().length > 0)
        .map((line) => ({
          timestamp: new Date().toISOString(),
          stream: 'stdout' as const,
          text: line
        }));
    }
  };
}

export interface PaperclipIssue {
  id: string;
  companyId: string;
  title: string;
  description: string;
  assignedAgentId?: string;
  status: 'todo' | 'in_progress' | 'in_review' | 'done' | 'blocked';
  parentIssueId?: string;
  costUsd: number;
}

export interface PaperclipApprovalGate {
  id: string;
  runId: string;
  kind: 'contract_approval' | 'deploy' | 'budget_override' | 'secret_access' | 'escalation';
  requestedByAgentId: string;
  status: 'pending' | 'approved' | 'rejected';
  decidedByHuman?: string;
  decidedAt?: string;
}

/**
 * Paperclip Control Plane Registry & State Manager
 * Manages the mutable adapter registry, org chart hierarchy, tickets/issues, and human approval gates.
 */
export class PaperclipControlPlane {
  private readonly adapters = new Map<string, ProviderAdapter>();
  private readonly serverModules = new Map<string, ServerAdapterModule>();
  private readonly agents = new Map<string, AdapterAgent>();
  private readonly issues = new Map<string, PaperclipIssue>();
  private readonly approvals = new Map<string, PaperclipApprovalGate>();

  public registerAdapter(adapter: ProviderAdapter): ServerAdapterModule {
    const caps = adapter.capabilities();
    const mod = toPaperclipServerAdapter(adapter);
    this.adapters.set(caps.adapterKey, adapter);
    this.serverModules.set(caps.adapterKey, mod);
    return mod;
  }

  public getAdapter(adapterKey: string): ProviderAdapter {
    const adapter = this.adapters.get(adapterKey);
    if (!adapter) {
      throw new Error(`Paperclip adapter "${adapterKey}" is not registered.`);
    }
    return adapter;
  }

  public listAdapters(): ProviderAdapter[] {
    return Array.from(this.adapters.values());
  }

  public registerOrgAgent(agent: AdapterAgent): void {
    this.agents.set(agent.id, { ...agent });
  }

  public getOrgAgent(agentId: string): AdapterAgent | undefined {
    return this.agents.get(agentId);
  }

  public createIssue(issue: Omit<PaperclipIssue, 'costUsd'> & { costUsd?: number }): PaperclipIssue {
    const record: PaperclipIssue = {
      ...issue,
      costUsd: issue.costUsd ?? 0
    };
    this.issues.set(record.id, record);
    return record;
  }

  public updateIssueStatus(
    issueId: string,
    status: PaperclipIssue['status'],
    deltaCostUsd = 0
  ): PaperclipIssue {
    const issue = this.issues.get(issueId);
    if (!issue) {
      throw new Error(`Unknown Paperclip issue "${issueId}"`);
    }
    issue.status = status;
    issue.costUsd += deltaCostUsd;
    if (issue.assignedAgentId) {
      const ag = this.agents.get(issue.assignedAgentId);
      if (ag) {
        ag.spentUsd += deltaCostUsd;
      }
    }
    return { ...issue };
  }

  public listIssues(): PaperclipIssue[] {
    return Array.from(this.issues.values());
  }

  public getIssue(issueId: string): PaperclipIssue | undefined {
    return this.issues.get(issueId);
  }

  public requestHumanApproval(
    gate: Omit<PaperclipApprovalGate, 'status'>
  ): PaperclipApprovalGate {
    const record: PaperclipApprovalGate = {
      ...gate,
      status: 'pending'
    };
    this.approvals.set(record.id, record);
    return record;
  }

  public getApproval(gateId: string): PaperclipApprovalGate | undefined {
    return this.approvals.get(gateId);
  }

  public decideApproval(
    gateId: string,
    decision: 'approved' | 'rejected',
    humanActor: string
  ): PaperclipApprovalGate {
    const gate = this.approvals.get(gateId);
    if (!gate) {
      throw new Error(`Unknown approval gate "${gateId}"`);
    }
    gate.status = decision;
    gate.decidedByHuman = humanActor;
    gate.decidedAt = new Date().toISOString();
    return { ...gate };
  }
}
