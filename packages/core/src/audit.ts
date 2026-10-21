/**
 * @conclave/core — Synchronous Secret Scanner & SHA-256 Hash-Chained Audit Log
 * Implements ADR-0008 and THREAT_MODEL.md §1.4:
 * - Scans and redacts secrets from stdout, stderr, diffs, handoffs, and event payloads
 * - Maintains an append-only SHA-256 hash chain with deterministic replay verification
 */

import crypto from 'node:crypto';
import type { AuditEvent } from './types.js';

const BUILTIN_SECRET_REGEXES: RegExp[] = [
  /sk-ant-[a-zA-Z0-9_-]{12,}/g,
  /sk-proj-[a-zA-Z0-9_-]{12,}/g,
  /sk-[a-zA-Z0-9]{20,}/g,
  /AIzaSy[a-zA-Z0-9_-]{20,}/g,
  /xai-[a-zA-Z0-9_-]{12,}/g,
  /ghp_[a-zA-Z0-9]{20,}/g,
  /github_pat_[a-zA-Z0-9_]{20,}/g,
  /Bearer\s+[a-zA-Z0-9._~+/=-]{16,}/gi,
  /(?:ANTHROPIC_API_KEY|CODEX_API_KEY|OPENAI_API_KEY|GEMINI_API_KEY|XAI_API_KEY|MODEL_API_KEY|OPENCODE_SERVER_PASSWORD)\s*=\s*[^\s"']+/g
];

export class SecretScanner {
  private readonly knownSecrets = new Set<string>();

  public constructor(initialSecrets: string[] = []) {
    for (const s of initialSecrets) {
      this.registerSecret(s);
    }
  }

  public registerSecret(secretValue: string): void {
    const trimmed = secretValue.trim();
    if (trimmed.length >= 6) {
      this.knownSecrets.add(trimmed);
    }
  }

  public redactString(input: string): string {
    let result = input;
    for (const secret of this.knownSecrets) {
      if (result.includes(secret)) {
        result = result.split(secret).join('[REDACTED_SECRET]');
      }
    }
    for (const rx of BUILTIN_SECRET_REGEXES) {
      result = result.replace(rx, '[REDACTED_SECRET]');
    }
    return result;
  }

  public redactObject<T>(value: T): T {
    if (typeof value === 'string') {
      return this.redactString(value) as unknown as T;
    }
    if (Array.isArray(value)) {
      return value.map((item) => this.redactObject(item)) as unknown as T;
    }
    if (value !== null && typeof value === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
        if (/api[_-]?key|secret|password|token|authorization/i.test(k) && typeof v === 'string') {
          out[k] = '[REDACTED_SECRET]';
        } else {
          out[k] = this.redactObject(v);
        }
      }
      return out as T;
    }
    return value;
  }
}

export class HashChainedAuditLog {
  private readonly events: AuditEvent[] = [];
  private readonly scanner: SecretScanner;

  public constructor(scanner = new SecretScanner()) {
    this.scanner = scanner;
  }

  public getScanner(): SecretScanner {
    return this.scanner;
  }

  public append(
    runId: string,
    actor: string,
    type: string,
    payload: Record<string, unknown>,
    timestamp = new Date().toISOString()
  ): AuditEvent {
    const seq = this.events.length + 1;
    const prevHash =
      this.events.length > 0 ? this.events[this.events.length - 1]!.hash : 'GENESIS_0000000000000000';
    const redactedPayload = this.scanner.redactObject(payload);
    const hash = HashChainedAuditLog.computeHash(
      prevHash,
      seq,
      runId,
      timestamp,
      actor,
      type,
      redactedPayload
    );

    const event: AuditEvent = {
      seq,
      runId,
      timestamp,
      actor,
      type,
      payload: redactedPayload,
      prevHash,
      hash
    };
    this.events.push(event);
    return event;
  }

  public verifyIntegrity(): { valid: boolean; brokenAtSeq?: number; reason?: string } {
    let expectedPrev = 'GENESIS_0000000000000000';
    for (const ev of this.events) {
      if (ev.prevHash !== expectedPrev) {
        return {
          valid: false,
          brokenAtSeq: ev.seq,
          reason: `prevHash mismatch at seq ${ev.seq}`
        };
      }
      const recomputed = HashChainedAuditLog.computeHash(
        ev.prevHash,
        ev.seq,
        ev.runId,
        ev.timestamp,
        ev.actor,
        ev.type,
        ev.payload
      );
      if (recomputed !== ev.hash) {
        return {
          valid: false,
          brokenAtSeq: ev.seq,
          reason: `hash tamper detected at seq ${ev.seq}`
        };
      }
      expectedPrev = ev.hash;
    }
    return { valid: true };
  }

  public getEvents(runId?: string): AuditEvent[] {
    if (!runId) return [...this.events];
    return this.events.filter((e) => e.runId === runId);
  }

  public static computeHash(
    prevHash: string,
    seq: number,
    runId: string,
    timestamp: string,
    actor: string,
    type: string,
    payload: Record<string, unknown>
  ): string {
    const canonicalPayload = JSON.stringify(payload);
    const input = `${prevHash}|${seq}|${runId}|${timestamp}|${actor}|${type}|${canonicalPayload}`;
    return crypto.createHash('sha256').update(input, 'utf8').digest('hex');
  }
}
