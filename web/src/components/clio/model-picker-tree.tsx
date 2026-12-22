import { useMemo } from 'react';
import type { LanguageModelPreset } from '@clio/core/v3';
import type { CascaderNode } from '@/components/reui/cascader/cascader-types';
import { ProviderLogoMark } from './provider-logo-mark';
import type { ModelCapabilityTag } from '@/lib/model-capability-tags';
import type { ModelFactSummary } from '@/lib/model-facts';
import type { ModelFilterToken } from '@/lib/model-filter-tokens';
import { cachedModelFacts } from './model-picker-fact-cache';
import { matchesActiveTokens } from '@/lib/model-range-tokens';
import {
  parseClaudeModelIdentity,
  type ClaudeModelIdentity,
  type ClioModelOption,
} from '@/lib/model-options';
import {
  modelRouteName,
  providerDisplayName,
  providerLogoId,
} from '@/lib/provider-presentation';
import {
  MODEL_GROUP_HEADER_PREFIX,
  modelNodeValue,
  providerNodeValue,
  providerSearchDescription,
  type PickerNodeData,
  type ProviderGroup,
} from './model-picker-model';
import { providerColumnModels } from './model-picker-provider-panel';

function providerSearchKeywords(
  group: ProviderGroup,
  preset: LanguageModelPreset | undefined,
): string[] {
  return [
    ...new Set(
      [
        group.id,
        group.name,
        preset?.id,
        preset?.provider,
        preset?.label,
        providerDisplayName(preset, group.id),
        modelRouteName(group.id, group.name),
      ].filter((value): value is string => Boolean(value)),
    ),
  ];
}

/** How many of a provider's models the filter tokens leave, of how many. */
export interface ProviderFilterCount {
  shown: number;
  total: number;
}

/** One model a provider lists, with the tags and filter tokens it carries. */
export interface PickerModelEntry {
  group: ProviderGroup;
  choice: ClioModelOption;
  /** Its tree row (the same object the cascader indexes). */
  node: CascaderNode<PickerNodeData>;
  tags: readonly ModelCapabilityTag[];
  tokens: ReadonlySet<ModelFilterToken>;
  /** Its descriptive facts (what the range tokens -- size, cost, released -- read). */
  facts: ModelFactSummary;
  /** Whether the active filter tokens keep it. */
  kept: boolean;
}

/** OpenRouter's free router leads its list; everything else keeps its order. */
function pinFreeRouter(models: readonly ClioModelOption[]): ClioModelOption[] {
  const pinned = models.filter((model) => model.id === 'openrouter/free');
  return pinned.length
    ? [...pinned, ...models.filter((model) => model.id !== 'openrouter/free')]
    : [...models];
}

const CLAUDE_FAMILY_RANK: Readonly<Record<string, number>> = {
  opus: 0,
  sonnet: 1,
  haiku: 2,
};

function claudeFamilyLabel(family: string): string {
  return family ? family[0]!.toUpperCase() + family.slice(1) : family;
}

function compareClaudeModelsNewestFirst(
  left: { choice: ClioModelOption; identity: ClaudeModelIdentity },
  right: { choice: ClioModelOption; identity: ClaudeModelIdentity },
): number {
  if (right.identity.major !== left.identity.major) {
    return right.identity.major - left.identity.major;
  }
  if (right.identity.minor !== left.identity.minor) {
    return right.identity.minor - left.identity.minor;
  }
  const leftReleased = left.choice.modelFacts?.released_at?.value.date ?? '';
  const rightReleased = right.choice.modelFacts?.released_at?.value.date ?? '';
  if (rightReleased !== leftReleased) {
    return rightReleased.localeCompare(leftReleased);
  }
  if (right.identity.snapshotDate !== left.identity.snapshotDate) {
    return right.identity.snapshotDate - left.identity.snapshotDate;
  }
  return left.choice.id.localeCompare(right.choice.id);
}

/**
 * When every kept model in a provider belongs to a Claude family and at least
 * two families are present, organize them into family sections (Opus, Sonnet,
 * Haiku, then other families alphabetically), newest first within each family,
 * using static `model-group-header` nodes.
 */
function groupClaudeChildrenByFamily(
  providerId: string,
  kept: readonly { choice: ClioModelOption; node: CascaderNode<PickerNodeData> }[],
): CascaderNode<PickerNodeData>[] {
  if (kept.length < 2) return kept.map((item) => item.node);
  const buckets = new Map<
    string,
    { choice: ClioModelOption; identity: ClaudeModelIdentity; node: CascaderNode<PickerNodeData> }[]
  >();
  for (const item of kept) {
    const identity = parseClaudeModelIdentity(item.choice.id);
    if (!identity) return kept.map((entry) => entry.node);
    const list = buckets.get(identity.family) ?? [];
    list.push({ ...item, identity });
    buckets.set(identity.family, list);
  }
  if (buckets.size < 2) return kept.map((item) => item.node);
  const families = [...buckets.keys()].sort((left, right) => {
    const leftRank = CLAUDE_FAMILY_RANK[left] ?? 3;
    const rightRank = CLAUDE_FAMILY_RANK[right] ?? 3;
    if (leftRank !== rightRank) return leftRank - rightRank;
    return left.localeCompare(right);
  });
  const grouped: CascaderNode<PickerNodeData>[] = [];
  for (const family of families) {
    const items = buckets.get(family)!.sort(compareClaudeModelsNewestFirst);
    const label = claudeFamilyLabel(family);
    grouped.push({
      value: `${MODEL_GROUP_HEADER_PREFIX}${providerId}:${family}`,
      label,
      static: true,
      data: {
        kind: 'model-group-header',
        providerId,
        family,
        label,
        modelValues: items.map((item) => item.node.value),
      },
    });
    for (const item of items) grouped.push(item.node);
  }
  return grouped;
}

/**
 * The picker's provider -> model tree, filtered by the active tokens (AND):
 * each provider keeps only the models carrying every token, with its own
 * "shown / total" count, and the totals across every listed provider. Every
 * listed model (kept or not) is also returned as an entry, which the search
 * counts and the filter panel read. The free-text query is applied by the
 * cascader's own deep search on top.
 */
export function useModelPickerTree(
  providers: readonly ProviderGroup[],
  tokens: readonly ModelFilterToken[],
  prepared?: ReadonlySet<string>,
  presetsById?: ReadonlyMap<string, LanguageModelPreset>,
) {
  const tokensByOption = useMemo(() => {
    const map = new Map<
      ClioModelOption,
      { tags: ModelCapabilityTag[]; tokens: Set<ModelFilterToken>; facts: ModelFactSummary }
    >();
    for (const group of providers) {
      if (prepared && !prepared.has(group.id)) continue;
      for (const choice of group.choices) {
        map.set(choice, cachedModelFacts(choice));
      }
    }
    return map;
  }, [providers, prepared]);

  return useMemo(() => {
    const counts = new Map<string, ProviderFilterCount>();
    const availableTokens = new Set<ModelFilterToken>();
    const entries: PickerModelEntry[] = [];
    const nodes: CascaderNode<PickerNodeData>[] = providers.map((group) => {
      const providerKeywords = providerSearchKeywords(group, presetsById?.get(group.id));
      const models = pinFreeRouter(providerColumnModels(group));
      const keptModels: { choice: ClioModelOption; node: CascaderNode<PickerNodeData> }[] = [];
      for (const choice of prepared && !prepared.has(group.id) ? [] : models) {
        const carried = tokensByOption.get(choice) ?? {
          tags: [],
          tokens: new Set<ModelFilterToken>(),
          facts: {},
        };
        for (const token of carried.tokens) availableTokens.add(token);
        const node: CascaderNode<PickerNodeData> = {
          value: modelNodeValue(choice),
          label: choice.label,
          description: choice.description,
          keywords: [choice.id, choice.providerId, choice.providerName, ...providerKeywords],
          data: { kind: 'model', choice },
        };
        const kept = matchesActiveTokens(carried.tokens, carried.facts, tokens);
        if (kept) keptModels.push({ choice, node });
        entries.push({
          group,
          choice,
          node,
          tags: carried.tags,
          tokens: carried.tokens,
          facts: carried.facts,
          kept,
        });
      }
      const children = groupClaudeChildrenByFamily(group.id, keptModels);
      counts.set(group.id, { shown: keptModels.length, total: models.length });
      return {
        value: providerNodeValue(group.id),
        label: group.name,
        description: providerSearchDescription(group),
        icon: <ProviderLogoMark provider={providerLogoId(group.id)} />,
        hasChildren: true,
        // A count means "this many usable models" (a provider whose latest
        // check failed shows none). While filters hide some, the row shows
        // "shown / total" itself instead (a 0 count renders nothing).
        count: keptModels.length === models.length ? models.length : 0,
        keywords: [
          ...providerKeywords,
          group.endpoint ?? '',
          group.detail ?? '',
          ...group.choices.flatMap((choice) => [choice.id, choice.label]),
        ],
        data: { kind: 'provider', group },
        children,
      };
    });
    const all = [...counts.values()];
    const shown = all.reduce((sum, count) => sum + count.shown, 0);
    const total = all.reduce((sum, count) => sum + count.total, 0);
    return { nodes, counts, availableTokens, entries, shown, total };
  }, [providers, tokens, tokensByOption, prepared, presetsById]);
}
