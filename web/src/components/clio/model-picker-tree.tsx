import { useMemo } from 'react';
import type { LanguageModelPreset } from '@clio/core/v3';
import type { CascaderNode } from '@/components/reui/cascader/cascader-types';
import { ProviderLogoMark } from './provider-logo-mark';
import type { ModelCapabilityTag } from '@/lib/model-capability-tags';
import type { ModelFactSummary } from '@/lib/model-facts';
import type { ModelFilterToken } from '@/lib/model-filter-tokens';
import { cachedModelFacts } from './model-picker-fact-cache';
import { matchesActiveTokens } from '@/lib/model-range-tokens';
import type { ClioModelOption } from '@/lib/model-options';
import {
  modelRouteName,
  providerDisplayName,
  providerLogoId,
} from '@/lib/provider-presentation';
import {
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
      const children: CascaderNode<PickerNodeData>[] = [];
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
        if (kept) children.push(node);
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
      counts.set(group.id, { shown: children.length, total: models.length });
      return {
        value: providerNodeValue(group.id),
        label: group.name,
        description: providerSearchDescription(group),
        icon: <ProviderLogoMark provider={providerLogoId(group.id)} />,
        hasChildren: true,
        // A count means "this many usable models" (a provider whose latest
        // check failed shows none). While filters hide some, the row shows
        // "shown / total" itself instead (a 0 count renders nothing).
        count: children.length === models.length ? models.length : 0,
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
