/**
 * @conclave/core — Pre-Run Provider Disclosure & Exclusion Gate
 * Enforces SECURITY AND PRIVACY requirement:
 * "Show users, before a run, which provider will receive which code, and let them exclude providers per project."
 */

import type {
  DataPolicyTier,
  ModelFamily,
  PreRunDisclosureItem,
  PreRunDisclosureManifest,
  TaskNode
} from './types.js';

export interface ProviderDescriptor {
  adapterKey: string;
  modelFamily: ModelFamily;
  dataPolicyTier: DataPolicyTier;
  egressHosts: string[];
}

export class ProviderExcludedError extends Error {
  public readonly adapterKey: string;
  public readonly taskId: string;

  constructor(taskId: string, adapterKey: string) {
    super(
      `Task "${taskId}" cannot be assigned to provider "${adapterKey}" because "${adapterKey}" is excluded by project configuration.`
    );
    this.name = 'ProviderExcludedError';
    this.adapterKey = adapterKey;
    this.taskId = taskId;
  }
}

export function buildPreRunDisclosureManifest(
  runId: string,
  tasks: TaskNode[],
  assignments: Map<string, ProviderDescriptor>,
  excludedProviders: string[] = []
): PreRunDisclosureManifest {
  const excludedSet = new Set(excludedProviders);
  const items: PreRunDisclosureItem[] = [];
  let totalEstimatedCostUsd = 0;
  let requiresWarningAck = false;

  for (const task of tasks) {
    const provider = assignments.get(task.id);
    if (!provider) {
      throw new Error(`Missing provider assignment for task "${task.id}" in pre-run disclosure.`);
    }

    if (excludedSet.has(provider.adapterKey) || excludedSet.has(provider.modelFamily)) {
      throw new ProviderExcludedError(task.id, provider.adapterKey);
    }

    const warnings: string[] = [];
    if (provider.dataPolicyTier === 'contributor_or_unpaid') {
      warnings.push(
        `Provider "${provider.adapterKey}" is configured on a Contributor/Unpaid tier where prompts and code may be logged or used for model training.`
      );
      requiresWarningAck = true;
    }
    if (provider.dataPolicyTier === 'local_oauth') {
      warnings.push(
        `Provider "${provider.adapterKey}" uses local host interactive OAuth credentials (--sandbox mode).`
      );
    }

    const estCost = task.estimatedCostUsd ?? 0.02;
    totalEstimatedCostUsd += estCost;

    items.push({
      taskId: task.id,
      taskTitle: task.title,
      adapterKey: provider.adapterKey,
      modelFamily: provider.modelFamily,
      dataPolicyTier: provider.dataPolicyTier,
      egressHosts: [...provider.egressHosts],
      filesSentGlobs: Array.from(new Set([...task.writeGlobs, ...task.readOnlyGlobs])),
      estimatedCostUsd: estCost,
      warnings
    });
  }

  return {
    runId,
    generatedAt: new Date().toISOString(),
    excludedProviders: [...excludedProviders],
    items,
    totalEstimatedCostUsd,
    requiresWarningAck
  };
}
