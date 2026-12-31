import { CheckIcon, ChevronDownIcon } from 'lucide-react';
import type { CascaderItemState } from '@/components/reui/cascader/cascader-context';
import type { CascaderNode } from '@/components/reui/cascader/cascader-types';
import { displayedTags } from '@/lib/model-capability-tags';
import { compactModelName } from '@/lib/model-options';
import { cachedModelFacts } from './model-picker-fact-cache';
import { cn } from '@clio/view-kit/react/cn';
import { KeyCap } from '@clio/view-kit/react/key-cap';
import { ModelRowFacts } from './model-row-facts';
import { ModelDescriptionHint } from './model-description-hint';
import { providerGroupStatus, providerRunning, type PickerNodeData } from './model-picker-model';
import type { ProviderFilterCount } from './model-picker-tree';
import { ProviderEyeToggle } from './provider-eye-toggle';
import { ProviderHeartbeat } from './provider-heartbeat';
import { providerActionStageWord } from './provider-action-flows';
import { providerActionStageLabel } from './provider-actions';
import type { ProviderSearchCount } from './use-model-picker-search-view';
import { t, ph } from '@lingui/core/macro';

interface PickerRowLabelProps {
  eyeAsStaticElement: boolean;
  /** Set while filter tokens hide some of this provider's models. */
  filterCount?: ProviderFilterCount;
  /**
   * Set while free text is searched: this provider row is a results GROUP
   * header -- "matches / total" and a fold chevron, which pressing the row
   * turns (the picker folds the group rather than drilling in).
   */
  search?: {
    count: ProviderSearchCount;
    collapsed: boolean;
    /** A narrow picker's group header with no search typed: "OpenRouter 3". */
    plain?: boolean;
    /** Two columns: the providers column, "name heartbeat 3 ›" (the cascader's chevron). */
    column?: boolean;
  };
  hidden: boolean;
  managingVisibility: boolean;
  node: CascaderNode<PickerNodeData>;
  onToggleVisibility?: () => void;
  /** The running action's stage for THIS provider: the heartbeat turns yellow. */
  stage?: string;
  /**
   * One column: a model's name sits on the group label's edge, with the ✓
   * leading only the chosen row (no reserved check slot).
   */
  flush?: boolean;
  state: CascaderItemState<PickerNodeData>;
}

function CountLabel({ shown, total, label }: { shown: number; total: number; label: string }) {
  return (
    <span
      aria-label={label}
      className="shrink-0 text-xs text-muted-foreground tabular-nums"
      data-slot="provider-filter-count"
    >
      {shown} / {total}
    </span>
  );
}

/**
 * One picker row's label. A provider row is the owner's template -- `name
 * heartbeat count ›` -- with the eye only while managing visibility; during a
 * search it becomes its results group's header (`name heartbeat 11 / 458 ⌄`).
 * A model row is one line: its name, then its facts (context, price and
 * capability icons, display only, so a click chooses the model) at the end.
 */
export function PickerRowLabel({
  eyeAsStaticElement,
  filterCount,
  search,
  hidden,
  managingVisibility,
  node,
  onToggleVisibility,
  stage,
  flush = false,
  state,
}: PickerRowLabelProps) {
  if (node.data?.kind === 'provider-more') {
    // A truncated group's last model row: "309 more", opened with → or ↵.
    return (
      <span className="flex w-full min-w-0 items-center gap-2" data-slot="provider-more">
        <span className="min-w-0 truncate text-start text-muted-foreground">{node.label}</span>
        <span className="ms-auto hidden items-center gap-1 in-data-highlighted:inline-flex">
          <KeyCap className="h-[18px] min-w-[18px] px-1 text-[0.625rem]">→</KeyCap>
          <KeyCap className="h-[18px] min-w-[18px] px-1 text-[0.625rem]">↵</KeyCap>
        </span>
      </span>
    );
  }
  if (node.data?.kind === 'search-all') {
    return (
      <span className="flex w-full min-w-0 items-center gap-1.5" data-slot="search-all-providers">
        <span className="min-w-0 flex-1 truncate text-start">{node.label}</span>
        <span
          aria-label={t`${ph({ matches: node.data.matches })} models match`}
          className="w-6 shrink-0 text-end font-mono text-[0.65625rem] text-faint tabular-nums"
        >
          {node.data.matches}
        </span>
      </span>
    );
  }
  if (node.data?.kind === 'provider' && search?.plain) {
    // One column: a small muted group label with only its count; its manage
    // row (status and actions) ends the group. Pressing it folds the group.
    return (
      <span
        className="flex w-full min-w-0 items-center gap-[7px] text-caption font-semibold text-muted-foreground"
        data-collapsed={search.collapsed ? '' : undefined}
        data-slot="provider-group-header"
      >
        <span className="min-w-0 flex-1 truncate text-start">{node.label}</span>
        <span
          aria-label={t`${ph({ matches: search.count.matches })} models`}
          className="shrink-0 font-mono text-[0.65625rem] font-normal text-faint tabular-nums"
          data-slot="provider-filter-count"
        >
          {search.count.matches || null}
        </span>
        <span className="sr-only">{search.collapsed ? t`Collapsed` : t`Expanded`}</span>
      </span>
    );
  }
  if (node.data?.kind === 'provider') {
    // The model count and the drill chevron are the Cascader's own trailing
    // slots and render after this label -- except in search results, where
    // the picker hides them and this label draws the group's own.
    return (
      <span
        className="flex w-full min-w-0 items-center gap-1.5"
        data-collapsed={search?.collapsed ? '' : undefined}
      >
        <span
          className={cn(
            'min-w-0 flex-1 truncate text-start',
            !providerRunning(node.data.group) && !stage && 'text-muted-foreground',
          )}
        >
          {node.label}
        </span>
        {!stage ? (
          <span
            className="shrink-0 text-caption text-muted-foreground"
            data-slot="provider-row-status"
            data-hint={node.data.group.detail}
          >
            {providerGroupStatus(node.data.group).label}
          </span>
        ) : stage ? (
          <span
            className="shrink-0 text-caption text-muted-foreground"
            data-slot="provider-row-status"
            data-hint={providerActionStageLabel(stage)}
          >
            {providerActionStageWord(stage)}
          </span>
        ) : null}
        {managingVisibility && onToggleVisibility ? (
          <ProviderEyeToggle
            asStaticElement={eyeAsStaticElement}
            group={node.data.group}
            hidden={hidden}
            onToggle={onToggleVisibility}
          />
        ) : null}
        <ProviderHeartbeat group={node.data.group} stage={stage} />
        {search?.column ? (
          search.count.total > 0 ? (
            <span
              aria-label={t`${ph({ matches: search.count.matches })} of ${ph({ total: search.count.total })} models match`}
              className="w-6 shrink-0 text-end font-mono text-[0.65625rem] text-faint tabular-nums"
              data-slot="provider-filter-count"
            >
              {search.count.matches}
            </span>
          ) : null
        ) : search ? (
          <>
            <CountLabel
              label={t`${ph({ matches: search.count.matches })} of ${ph({ total: search.count.total })} models match`}
              shown={search.count.matches}
              total={search.count.total}
            />
            <ChevronDownIcon
              aria-hidden="true"
              className={cn(
                'size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none',
                search.collapsed && '-rotate-90 rtl:rotate-90',
              )}
              data-slot="provider-group-chevron"
            />
            <span className="sr-only">{search.collapsed ? t`Collapsed` : t`Expanded`}</span>
          </>
        ) : filterCount && filterCount.shown !== filterCount.total ? (
          <CountLabel
            label={t`${ph({ shown: filterCount.shown })} of ${ph({ total: filterCount.total })} models shown`}
            shown={filterCount.shown}
            total={filterCount.total}
          />
        ) : null}
      </span>
    );
  }
  const choice = node.data?.kind === 'model' ? node.data.choice : undefined;
  // A model the catalog names only by its id reads as the trigger names it
  // (claude-sonnet-5-5 → sonnet 5.5); the id stays in its details and search.
  const name =
    choice && node.label === choice.id ? compactModelName(choice.id, node.label) : node.label;
  const facts = choice ? cachedModelFacts(choice) : undefined;
  const allTags = facts?.tags ?? [];
  // A router's name does not say what it routes to: its description does.
  const router = allTags.some((tag) => tag.axis === 'kind' && tag.value === 'router');
  const description = router ? facts?.facts.description : undefined;
  return (
    <span className="flex w-full min-w-0 flex-1 items-center gap-2">
      {/* The spec's ✓ leads the row; in columns every model keeps the slot so names align. */}
      {flush && !state.selected ? null : (
        <span aria-hidden="true" className="grid w-3.5 shrink-0 place-items-center">
          {state.selected ? <CheckIcon className="size-3.5 text-accent-foreground" /> : null}
        </span>
      )}
      <span
        className={cn(
          // A floor the facts and ↵ never take: the selected row always shows its name.
          'min-w-[min(6rem,50%)] truncate text-start font-normal',
          state.selected && 'text-accent-foreground',
        )}
        data-slot="model-row-name"
      >
        {name}
      </span>
      {description ? <ModelDescriptionHint description={description} name={name} /> : null}
      <ModelRowFacts
        choice={choice}
        className="ms-auto"
        contextWindow={facts?.facts.contextWindow}
        inputPrice={facts?.facts.inputPrice}
        tags={displayedTags(allTags)}
      />
      <KeyCap
        size="row"
        // Under 25rem the facts fold away, so the keycap ends the row itself.
        className="hidden in-data-highlighted:inline-flex @max-[25rem]/model-picker:ms-auto"
      >
        ↵
      </KeyCap>
    </span>
  );
}
