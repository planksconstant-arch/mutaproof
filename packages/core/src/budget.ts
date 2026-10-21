/**
 * @conclave/core — Hierarchical Budget Ledger & Hard Limit Enforcement
 * Implements ADR-0009:
 * - Hard ceilings on depth (<= 3), fan-out (<= 4), tokens, cost_usd, and wall-clock time.
 * - Two-phase pessimistic reservation before worker start and settlement after completion.
 * - Hitting any limit throws BudgetLimitExceededError immediately to halt the run safely.
 */

import type { BudgetLimits, BudgetSnapshot } from './types.js';

export const HARD_MAX_DEPTH = 3;
export const HARD_MAX_FANOUT = 4;

export class BudgetLimitExceededError extends Error {
  public readonly budgetId: string;
  public readonly limitKind: 'depth' | 'fanout' | 'tokens' | 'cost_usd' | 'wall_clock';

  constructor(
    budgetId: string,
    limitKind: 'depth' | 'fanout' | 'tokens' | 'cost_usd' | 'wall_clock',
    message: string
  ) {
    super(message);
    this.name = 'BudgetLimitExceededError';
    this.budgetId = budgetId;
    this.limitKind = limitKind;
  }
}

export interface BudgetReservation {
  reservationId: string;
  budgetId: string;
  reservedTokens: number;
  reservedCostUsd: number;
  settled: boolean;
}

export class BudgetLedger {
  private readonly nodes = new Map<string, BudgetSnapshot>();
  private readonly reservations = new Map<string, BudgetReservation>();
  private readonly childCounts = new Map<string, number>();
  private readonly runStartTimes = new Map<string, number>();
  private nextReservationSeq = 1;

  public createRootBudget(budgetId: string, limits: BudgetLimits): BudgetSnapshot {
    if (limits.maxDepth > HARD_MAX_DEPTH) {
      throw new BudgetLimitExceededError(
        budgetId,
        'depth',
        `Requested maxDepth (${limits.maxDepth}) exceeds hard architectural ceiling (${HARD_MAX_DEPTH}).`
      );
    }
    if (limits.maxFanout > HARD_MAX_FANOUT) {
      throw new BudgetLimitExceededError(
        budgetId,
        'fanout',
        `Requested maxFanout (${limits.maxFanout}) exceeds hard architectural ceiling (${HARD_MAX_FANOUT}).`
      );
    }

    const snap: BudgetSnapshot = {
      budgetId,
      limits: { ...limits },
      reservedTokens: 0,
      reservedCostUsd: 0,
      settledTokens: 0,
      settledCostUsd: 0
    };
    this.nodes.set(budgetId, snap);
    this.childCounts.set(budgetId, 0);
    this.runStartTimes.set(budgetId, Date.now());
    return { ...snap };
  }

  public spawnChildBudget(
    parentBudgetId: string,
    childBudgetId: string,
    childDepth: number,
    delegatedLimits: Partial<BudgetLimits>
  ): BudgetSnapshot {
    const parent = this.getNodeOrThrow(parentBudgetId);

    if (childDepth > parent.limits.maxDepth || childDepth > HARD_MAX_DEPTH) {
      throw new BudgetLimitExceededError(
        parentBudgetId,
        'depth',
        `Cannot spawn child budget "${childBudgetId}" at depth ${childDepth} (maxDepth=${parent.limits.maxDepth}).`
      );
    }

    const currentChildren = this.childCounts.get(parentBudgetId) ?? 0;
    if (currentChildren + 1 > parent.limits.maxFanout) {
      throw new BudgetLimitExceededError(
        parentBudgetId,
        'fanout',
        `Cannot spawn child budget "${childBudgetId}": fan-out limit (${parent.limits.maxFanout}) reached on "${parentBudgetId}".`
      );
    }

    const remainingParentTokens =
      parent.limits.maxTokens - (parent.reservedTokens + parent.settledTokens);
    const remainingParentCost =
      parent.limits.maxCostUsd - (parent.reservedCostUsd + parent.settledCostUsd);

    const maxTokens = delegatedLimits.maxTokens ?? remainingParentTokens;
    const maxCostUsd = delegatedLimits.maxCostUsd ?? remainingParentCost;

    if (maxTokens > remainingParentTokens + 1e-9) {
      throw new BudgetLimitExceededError(
        parentBudgetId,
        'tokens',
        `Child budget "${childBudgetId}" requested ${maxTokens} tokens, but parent "${parentBudgetId}" has only ${remainingParentTokens} unreserved tokens remaining.`
      );
    }

    if (maxCostUsd > remainingParentCost + 1e-9) {
      throw new BudgetLimitExceededError(
        parentBudgetId,
        'cost_usd',
        `Child budget "${childBudgetId}" requested $${maxCostUsd.toFixed(4)}, but parent "${parentBudgetId}" has only $${remainingParentCost.toFixed(4)} remaining.`
      );
    }

    this.childCounts.set(parentBudgetId, currentChildren + 1);

    const snap: BudgetSnapshot = {
      budgetId: childBudgetId,
      parentBudgetId,
      limits: {
        maxTokens,
        maxCostUsd,
        maxWallClockMs: Math.min(
          delegatedLimits.maxWallClockMs ?? parent.limits.maxWallClockMs,
          parent.limits.maxWallClockMs
        ),
        maxDepth: parent.limits.maxDepth,
        maxFanout: Math.min(
          delegatedLimits.maxFanout ?? parent.limits.maxFanout,
          parent.limits.maxFanout
        )
      },
      reservedTokens: 0,
      reservedCostUsd: 0,
      settledTokens: 0,
      settledCostUsd: 0
    };
    this.nodes.set(childBudgetId, snap);
    this.childCounts.set(childBudgetId, 0);
    this.runStartTimes.set(childBudgetId, this.runStartTimes.get(parentBudgetId) ?? Date.now());
    return { ...snap };
  }

  /**
   * Reserves worst-case tokens and cost up the entire budget ancestor chain before a worker attempt starts.
   */
  public reserve(
    budgetId: string,
    estimatedTokens: number,
    estimatedCostUsd: number
  ): BudgetReservation {
    this.checkWallClock(budgetId);

    const chain = this.getAncestorChain(budgetId);
    for (const node of chain) {
      if (node.reservedTokens + node.settledTokens + estimatedTokens > node.limits.maxTokens) {
        throw new BudgetLimitExceededError(
          node.budgetId,
          'tokens',
          `Token reservation of ${estimatedTokens} would exceed maxTokens (${node.limits.maxTokens}) on budget "${node.budgetId}".`
        );
      }
      if (
        node.reservedCostUsd + node.settledCostUsd + estimatedCostUsd >
        node.limits.maxCostUsd + 1e-9
      ) {
        throw new BudgetLimitExceededError(
          node.budgetId,
          'cost_usd',
          `Cost reservation of $${estimatedCostUsd.toFixed(4)} would exceed maxCostUsd ($${node.limits.maxCostUsd.toFixed(4)}) on budget "${node.budgetId}".`
        );
      }
    }

    for (const node of chain) {
      node.reservedTokens += estimatedTokens;
      node.reservedCostUsd += estimatedCostUsd;
    }

    const reservation: BudgetReservation = {
      reservationId: `res_${this.nextReservationSeq++}`,
      budgetId,
      reservedTokens: estimatedTokens,
      reservedCostUsd: estimatedCostUsd,
      settled: false
    };
    this.reservations.set(reservation.reservationId, reservation);
    return reservation;
  }

  /**
   * Settles actual usage against a reservation and checks if actuals breached any ceiling.
   */
  public settle(reservationId: string, actualTokens: number, actualCostUsd: number): BudgetSnapshot {
    const res = this.reservations.get(reservationId);
    if (!res) {
      throw new Error(`Unknown reservationId "${reservationId}"`);
    }
    if (res.settled) {
      throw new Error(`Reservation "${reservationId}" has already been settled.`);
    }
    res.settled = true;

    const chain = this.getAncestorChain(res.budgetId);
    for (const node of chain) {
      node.reservedTokens = Math.max(0, node.reservedTokens - res.reservedTokens);
      node.reservedCostUsd = Math.max(0, node.reservedCostUsd - res.reservedCostUsd);
      node.settledTokens += actualTokens;
      node.settledCostUsd += actualCostUsd;
    }

    // Verify no ceiling was breached by actuals
    for (const node of chain) {
      if (node.settledTokens > node.limits.maxTokens) {
        throw new BudgetLimitExceededError(
          node.budgetId,
          'tokens',
          `Settled tokens (${node.settledTokens}) exceeded maxTokens (${node.limits.maxTokens}) on "${node.budgetId}".`
        );
      }
      if (node.settledCostUsd > node.limits.maxCostUsd + 1e-9) {
        throw new BudgetLimitExceededError(
          node.budgetId,
          'cost_usd',
          `Settled cost ($${node.settledCostUsd.toFixed(4)}) exceeded maxCostUsd ($${node.limits.maxCostUsd.toFixed(4)}) on "${node.budgetId}".`
        );
      }
    }

    this.checkWallClock(res.budgetId);
    return this.getSnapshot(res.budgetId);
  }

  public checkWallClock(budgetId: string, elapsedOverrideMs?: number): void {
    const node = this.getNodeOrThrow(budgetId);
    const startMs = this.runStartTimes.get(budgetId) ?? Date.now();
    const elapsed = elapsedOverrideMs ?? Date.now() - startMs;
    if (elapsed > node.limits.maxWallClockMs) {
      throw new BudgetLimitExceededError(
        budgetId,
        'wall_clock',
        `Wall-clock time (${elapsed}ms) exceeded limit (${node.limits.maxWallClockMs}ms) on budget "${budgetId}".`
      );
    }
  }

  public getSnapshot(budgetId: string): BudgetSnapshot {
    const node = this.getNodeOrThrow(budgetId);
    return {
      ...node,
      limits: { ...node.limits }
    };
  }

  private getNodeOrThrow(budgetId: string): BudgetSnapshot {
    const node = this.nodes.get(budgetId);
    if (!node) {
      throw new Error(`Unknown budgetId "${budgetId}"`);
    }
    return node;
  }

  private getAncestorChain(budgetId: string): BudgetSnapshot[] {
    const chain: BudgetSnapshot[] = [];
    let currId: string | undefined = budgetId;
    while (currId) {
      const node = this.getNodeOrThrow(currId);
      chain.push(node);
      currId = node.parentBudgetId;
    }
    return chain;
  }
}
