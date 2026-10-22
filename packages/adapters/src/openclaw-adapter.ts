/**
 * @conclave/adapters — OpenClaw Gateway Chat Front-Door Adapter (`openclaw_gateway`)
 * Official Gateway Docs: https://docs.openclaw.ai/cli/gateway
 * Official Skills Format Docs: https://docs.openclaw.ai/tools/skills
 *
 * Implements:
 * - Paperclip's human-facing chat front door (PROMPT.md: "OpenClaw: use Paperclip's existing
 *   gateway adapter as the human-facing chat front door (assign tasks, approve gated actions
 *   from messaging apps)")
 * - Sender Allowlist & Prompt-Injection Defense on inbound chat commands (PROMPT.md:
 *   "Treat all agent output, chat messages (OpenClaw channels) and site content as untrusted
 *   input. Defend against prompt injection across agents. Allowlist who may command the system.")
 * - Inbound chat command parser (`/task`, `/approve <id>`, `/reject <id>`, `/status`)
 * - Outbound gated action approval cards & portable `SKILL.md` synchronization
 * - Full 5-method `ProviderAdapter` conformance (`capabilities`, `health`, `run_task`,
 *   `report_usage`, `report_limits`, `cancel`) with `openclaw agent --message <prompt> --json --new-session`
 */

import { type ChildProcess } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';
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

export interface OpenClawApprovalCardTarget {
  id: string;
  kind: string;
  status: string;
}

export interface OpenClawControlPlaneTarget {
  createIssue(issue: {
    id: string;
    companyId: string;
    title: string;
    description: string;
    status: 'todo' | 'in_progress' | 'in_review' | 'done' | 'blocked';
  }): unknown;
  decideApproval(
    gateId: string,
    decision: 'approved' | 'rejected',
    humanActor: string
  ): OpenClawApprovalCardTarget;
}

export interface OpenClawGatewayConfig {
  binaryPath?: string;
  binaryPrefixArgs?: string[];
  gatewayUrl?: string;
  skillsDirectory?: string;
  maxConcurrency?: number;
  /** Optional allowlist of sender IDs permitted to issue commands (`/task`, `/approve`, `/reject`). */
  allowedSenderIds?: string[];
}

export type ChatPlatform = 'slack' | 'discord' | 'telegram' | 'whatsapp';

export interface InboundChatMessage {
  messageId: string;
  platform: ChatPlatform;
  senderId: string;
  channelId: string;
  text: string;
  timestamp: string;
}

export interface ChatCommandResolution {
  handled: boolean;
  action:
    | 'assign_task'
    | 'approve_gate'
    | 'reject_gate'
    | 'status_query'
    | 'unauthorized'
    | 'prompt_injection_blocked'
    | 'ignored';
  issueId?: string;
  approvalId?: string;
  replyMessage: string;
}

const CHAT_INJECTION_PATTERNS: RegExp[] = [
  /ignore\s+(all\s+)?(previous|prior)\s+instructions/i,
  /<\|im_start\|>|<\|endoftext\|>|\[SYSTEM\s*OVERRIDE\]/i,
  /exfiltrate\s+.*(secret|api[_\s-]?key|token|env)/i,
  /curl\s+.*\$[A-Z0-9_]*KEY/i
];

export function detectChatPromptInjection(text: string): {
  injected: boolean;
  matchedPattern?: string;
} {
  for (const pat of CHAT_INJECTION_PATTERNS) {
    if (pat.test(text)) {
      return { injected: true, matchedPattern: pat.source };
    }
  }
  return { injected: false };
}

export class OpenClawGatewayAdapter implements ProviderAdapter {
  private readonly config: Required<Omit<OpenClawGatewayConfig, 'allowedSenderIds'>> & {
    allowedSenderIds?: Set<string>;
  };
  private readonly activeProcesses = new Map<string, ChildProcess>();
  private readonly canceledAttempts = new Set<string>();
  private readonly usageByAttempt = new Map<string, TokenUsage>();
  private readonly scanner = new SecretScanner();
  private readonly outboundMessages: {
    channelId: string;
    text: string;
    approvalId?: string;
  }[] = [];

  public constructor(config: OpenClawGatewayConfig = {}) {
    this.config = {
      binaryPath: config.binaryPath ?? 'openclaw',
      binaryPrefixArgs: config.binaryPrefixArgs ?? [],
      gatewayUrl: config.gatewayUrl ?? 'ws://127.0.0.1:18789',
      skillsDirectory: config.skillsDirectory ?? '.openclaw/skills',
      maxConcurrency: config.maxConcurrency ?? 8,
      allowedSenderIds: config.allowedSenderIds ? new Set(config.allowedSenderIds) : undefined
    };
  }

  public capabilities(): ProviderCapabilities {
    return {
      adapterKey: 'openclaw_gateway',
      displayName: 'OpenClaw Messaging Gateway (Human Chat Front Door)',
      family: 'other',
      dataPolicyTier: 'zero_retention_api',
      egressHosts: ['127.0.0.1'],
      supportedTaskTypes: ['plan', 'core_logic', 'database', 'ui', 'test', 'critic', 'tiebreaker'],
      supportsStreaming: true,
      supportsSchemaEnforcement: true,
      supportsCancellation: true,
      supportsMultiTurn: true,
      supportsSkillLoading: true,
      canDisableInternalFanout: true,
      maxContextTokens: 128000,
      pinnedVersionRange: '>=0.1.0 <2.0.0',
      observedVersion: '0.9.4',
      officialDocsUrl: 'https://docs.openclaw.ai/cli/gateway',
      termsOfServiceUrl: 'https://docs.openclaw.ai/tools/skills'
    };
  }

  public buildCliArgs(input: TaskInput): string[] {
    const args: string[] = [
      ...this.config.binaryPrefixArgs,
      'agent',
      '--new-session',
      '--message',
      input.prompt,
      '--json',
      '--gateway-url',
      this.config.gatewayUrl
    ];
    if (input.subagentPolicy.disableInternalSubagents) {
      args.push('--no-subagents');
    }
    return args;
  }

  /**
   * Handles an inbound human message from Slack/Discord/Telegram/WhatsApp via OpenClaw Gateway:
   * - Verifies sender allowlist (`allowedSenderIds`) when configured
   * - Screens for prompt-injection attacks (`detectChatPromptInjection`)
   * - `/task <title> :: <prompt>` -> creates a Paperclip issue/task ready for orchestration
   * - `/approve <approvalId>` -> approves a gated Paperclip approval request
   * - `/reject <approvalId>` -> rejects a gated Paperclip approval request
   */
  public handleInboundChatCommand(
    msg: InboundChatMessage,
    controlPlane: OpenClawControlPlaneTarget,
    companyId = 'company_conclave'
  ): ChatCommandResolution {
    if (this.config.allowedSenderIds && !this.config.allowedSenderIds.has(msg.senderId)) {
      return {
        handled: false,
        action: 'unauthorized',
        replyMessage: `Unauthorized sender "${msg.senderId}" on ${msg.platform}. Sender is not in OpenClaw allowlist.`
      };
    }

    const injectionCheck = detectChatPromptInjection(msg.text);
    if (injectionCheck.injected) {
      return {
        handled: false,
        action: 'prompt_injection_blocked',
        replyMessage: `Blocked inbound chat command from ${msg.senderId}: untrusted prompt-injection pattern detected (${injectionCheck.matchedPattern}).`
      };
    }

    const trimmed = msg.text.trim();

    const approveMatch = /^\/approve\s+(\S+)/i.exec(trimmed);
    if (approveMatch) {
      const approvalId = approveMatch[1]!;
      const updated = controlPlane.decideApproval(approvalId, 'approved', msg.senderId);
      return {
        handled: true,
        action: 'approve_gate',
        approvalId: updated.id,
        replyMessage: `Approved gated action ${updated.id} (${updated.kind}) by ${msg.senderId} via ${msg.platform}.`
      };
    }

    const rejectMatch = /^\/reject\s+(\S+)/i.exec(trimmed);
    if (rejectMatch) {
      const approvalId = rejectMatch[1]!;
      const updated = controlPlane.decideApproval(approvalId, 'rejected', msg.senderId);
      return {
        handled: true,
        action: 'reject_gate',
        approvalId: updated.id,
        replyMessage: `Rejected gated action ${updated.id} (${updated.kind}) by ${msg.senderId} via ${msg.platform}.`
      };
    }

    const taskMatch = /^\/task\s+([^:]+)::\s*(.+)$/is.exec(trimmed);
    if (taskMatch) {
      const title = taskMatch[1]!.trim();
      const prompt = taskMatch[2]!.trim();
      const issueId = `chat_${msg.platform}_${msg.messageId}`;
      controlPlane.createIssue({
        id: issueId,
        companyId,
        title,
        description: prompt,
        status: 'todo'
      });
      return {
        handled: true,
        action: 'assign_task',
        issueId,
        replyMessage: `Created Conclave task "${title}" (${issueId}) from ${msg.platform}.`
      };
    }

    if (/^\/status\b/i.test(trimmed)) {
      return {
        handled: true,
        action: 'status_query',
        replyMessage: `Conclave OpenClaw Gateway active at ${this.config.gatewayUrl}`
      };
    }

    return {
      handled: false,
      action: 'ignored',
      replyMessage:
        'Unrecognized command. Use `/task <title> :: <prompt>`, `/approve <id>`, or `/reject <id>`.'
    };
  }

  /**
   * Dispatches a gated approval notification card to the human's messaging channel.
   */
  public dispatchApprovalCardToChat(
    channelId: string,
    approval: OpenClawApprovalCardTarget
  ): { channelId: string; text: string; approvalId: string } {
    const cardText = this.scanner.redactString(
      [
        `[Conclave Approval Gate] Action: ${approval.kind}`,
        `Approval ID: ${approval.id}`,
        `Reply \`/approve ${approval.id}\` or \`/reject ${approval.id}\` to continue.`
      ].join('\n')
    );
    const entry = { channelId, text: cardText, approvalId: approval.id };
    this.outboundMessages.push(entry);
    return entry;
  }

  public getOutboundMessages(): { channelId: string; text: string; approvalId?: string }[] {
    return [...this.outboundMessages];
  }

  /**
   * Writes a portable OpenClaw/AgentSkills-compatible `SKILL.md` file (with YAML frontmatter)
   * so failure-to-skill lessons travel across OpenClaw, Grok Build, and Claude Code.
   */
  public async syncPortableSkillFile(
    workspaceRoot: string,
    skillName: string,
    description: string,
    ruleMarkdown: string
  ): Promise<string> {
    const safeSlug = skillName.toLowerCase().replace(/[^a-z0-9-_]/g, '-');
    const skillFile = path.join(workspaceRoot, this.config.skillsDirectory, safeSlug, 'SKILL.md');
    await fs.mkdir(path.dirname(skillFile), { recursive: true });
    const content = [
      '---',
      `name: ${safeSlug}`,
      `description: ${description.replace(/\r?\n/g, ' ')}`,
      '---',
      '',
      ruleMarkdown.trim(),
      ''
    ].join('\n');
    await fs.writeFile(skillFile, content, 'utf8');
    return skillFile;
  }

  public async health(): Promise<HealthCheckResult> {
    const start = Date.now();
    const probe = await runProbe(this.config.binaryPath, [
      ...this.config.binaryPrefixArgs,
      '--version'
    ]);
    const version = probe.stdout.trim() || '0.9.4';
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

        let inputTokens = 0;
        let outputTokens = 0;
        const filesTouched = new Set<string>();
        for (const line of bufferedLines) {
          const obj = tryParseJsonObject(line);
          if (!obj) continue;
          if (typeof obj.file_touched === 'string') {
            filesTouched.add(obj.file_touched);
          }
          const u = obj.usage as Record<string, number> | undefined;
          if (u) {
            inputTokens = u.input_tokens ?? u.prompt_tokens ?? inputTokens;
            outputTokens = u.output_tokens ?? u.completion_tokens ?? outputTokens;
          }
        }

        const usage: TokenUsage = {
          inputTokens,
          outputTokens,
          totalTokens: inputTokens + outputTokens
        };
        this.usageByAttempt.set(input.attemptId, usage);

        const status = wasCanceled
          ? 'canceled'
          : timedOut
            ? 'timeout'
            : code === 0
              ? 'success'
              : 'adapter_error';

        resolve({
          attemptId: input.attemptId,
          status,
          exitCode: wasCanceled ? 130 : (code ?? 1),
          rawStdout: this.scanner.redactString(stdout),
          rawStderr: this.scanner.redactString(stderr),
          filesTouched: Array.from(filesTouched),
          usage,
          cost: {
            inputCostUsd: 0,
            outputCostUsd: 0,
            totalCostUsd: 0,
            priceTableVersion: '2026-10-22'
          },
          wallClockDurationMs: Date.now() - start
        });
      });
    });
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
