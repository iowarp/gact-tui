import {
  memo,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react';
import type { RegistryModel } from '@clio/core/v3';
import { CheckIcon, LockIcon } from 'lucide-react';
import { Field, FieldLabel } from '@clio/view-kit/react/field';
import { ModelSelectorLogo } from '@/components/ai-elements/model-selector';
import { AddIcon } from '@clio/view-kit/react/icon-vocabulary';
import { formatBytes } from '@clio/view-kit/react/format';
import { cn } from '@clio/view-kit/react/cn';
import { buildModelFacets, hubTaskLabel, type FacetEntry } from '@/lib/model-facets';
import {
  matchesFilterTokens,
  modelFilterTokens,
  providerFilterToken,
} from '@/lib/model-filter-tokens';
import type { ModelCapabilityTag } from '@/lib/model-capability-tags';
import { displayedTags, modelCapabilityTagLabel } from '@/lib/model-capability-tags';
import { registryModelTags } from '@/lib/registry-model-tags';
import { modelFactSummary, parameterSizeLabel } from '@/lib/model-facts';
import { ModelPickerSearch } from './model-picker-search';
import { StateView } from '@clio/view-kit/react/state-view';
import { hubSearchFacets } from '@/lib/hub-search-facets';
import { formatLocale } from '@clio/view-kit/react/locale-format';
import { ph, plural, t } from '@lingui/core/macro';

type RepositoryModel = Pick<
  RegistryModel,
  'repository' | 'revision' | 'task' | 'gated' | 'downloads' | 'capability_tags' | 'model_facts'
> & { size_bytes?: number | null };

const compactCount = new Intl.NumberFormat(formatLocale(), {
  notation: 'compact',
  maximumFractionDigits: 1,
});

/**
 * One result as the spec's `.c3r` row reads it: the faint second line names
 * what the model does (its task and capability words) and how often it is
 * downloaded; the meta column says how big it is, by file size or parameters.
 */
function resultFacts(model: RepositoryModel) {
  const tags = model.capability_tags ? displayedTags(registryModelTags(model)) : [];
  const parameters = parameterSizeLabel(modelFactSummary(model.model_facts).parameters);
  const sizeTag = tags.find((tag) => tag.axis === 'size');
  const meta = model.size_bytes
    ? formatBytes(model.size_bytes)
    : (parameters ?? (sizeTag ? modelCapabilityTagLabel(sizeTag) : undefined));
  const words = model.capability_tags
    ? tags
        .filter((tag) => !(tag === sizeTag && meta === modelCapabilityTagLabel(tag)))
        .map(modelCapabilityTagLabel)
    : model.task
      ? [hubTaskLabel(model.task)]
      : [];
  const detail = [...words];
  const fullDetail = [...words];
  if (model.downloads != null) {
    detail.push(t`${ph({ count: compactCount.format(model.downloads) })} downloads`);
    fullDetail.push(plural(model.downloads, { one: '# download', other: '# downloads' }));
  }
  if (model.gated) fullDetail.push(t`Requires access`);
  return { meta, detail: detail.join(', '), fullDetail: fullDetail.join(', ') };
}

/** One result row; unchanged rows keep their render while the query is typed. */
const ResultRow = memo(function ResultRow({
  model,
  chosen,
  tabStop,
  onPick,
}: {
  model: RepositoryModel;
  chosen: boolean;
  /** The list is one Tab stop; arrow keys move between rows. */
  tabStop: boolean;
  onPick: (model: RepositoryModel) => void;
}) {
  const { meta, detail, fullDetail } = resultFacts(model);
  return (
    <div
      className={cn(
        'relative flex min-h-[30px] min-w-0 shrink-0 items-center gap-[9px] rounded-[6px] px-2 py-[3px] text-menu whitespace-nowrap has-[button:focus-visible]:ring-2 has-[button:focus-visible]:ring-ring/50',
        chosen ? 'bg-accent text-accent-foreground' : 'text-foreground hover:bg-hover',
      )}
      data-hint={fullDetail ? `${model.repository}\n${fullDetail}` : model.repository}
    >
      <ModelSelectorLogo
        aria-hidden="true"
        className={cn(
          'size-[15px] rounded-none bg-transparent [&>span]:size-[15px]',
          chosen ? 'text-accent-foreground' : 'text-muted-foreground',
        )}
        provider="huggingface"
      />
      <button
        type="button"
        aria-pressed={chosen}
        data-repository={model.repository}
        tabIndex={tabStop ? 0 : -1}
        className="flex min-w-0 flex-1 flex-col overflow-hidden text-left leading-[1.3] outline-none after:absolute after:inset-0 after:rounded-[6px]"
        onClick={() => onPick(model)}
      >
        <span className="truncate">{model.repository}</span>
        {detail ? (
          <small
            className={cn('truncate text-caption', chosen ? 'text-accent-foreground' : 'text-faint')}
          >
            {detail}
          </small>
        ) : null}
      </button>
      {/* Fixed columns (size | access, chosen) so every row's edge lines up. */}
      <span className="relative ml-auto grid shrink-0 grid-cols-[58px_34px] items-center gap-x-2 pl-2">
        <span
          className={cn(
            'truncate text-right text-caption tabular-nums',
            chosen ? 'text-accent-foreground' : 'text-faint',
          )}
        >
          {meta}
        </span>
        <span className="-mr-1 flex items-center justify-end gap-0.5">
          {model.gated ? (
            <span
              role="img"
              aria-label={t`Requires access`}
              data-hint={t`Requires access`}
              className="grid size-4 place-items-center"
            >
              <LockIcon aria-hidden="true" className="size-3.5" />
            </span>
          ) : null}
          {chosen ? (
            <span
              role="img"
              aria-label={t`Selected`}
              data-hint={t`Selected`}
              className="grid size-4 place-items-center"
            >
              <CheckIcon aria-hidden="true" className="size-3.5" />
            </span>
          ) : null}
        </span>
      </span>
    </div>
  );
});

/** Use the model picker's token field and facets with facts reported by the Hub. */
export function ModelDownloadSearch({
  query,
  onQuery,
  onSearch,
  models,
  selected,
  onSelect,
  searching,
  error,
  tokens: controlledTokens,
  onTokensChange,
  heading,
  headingAction,
  loadMore,
}: {
  query: string;
  onQuery: (query: string) => void;
  onSearch: () => void;
  models?: RepositoryModel[];
  selected: string;
  onSelect: (model: RepositoryModel) => void;
  searching: boolean;
  error?: Error | null;
  tokens?: string[];
  onTokensChange?: (tokens: string[]) => void;
  /** The group label over the results ("Popular text models on Hugging Face"). */
  heading?: string;
  /** A control at the group label's right (an ⓘ about the search). */
  headingAction?: ReactNode;
  /** More results exist: the list ends with a Load more row. */
  loadMore?: { onLoad: () => void; loading: boolean };
}) {
  const [localTokens, setLocalTokens] = useState<string[]>([]);
  const tokens = controlledTokens ?? localTokens;
  const setTokens = useCallback(
    (value: string[]) => {
      if (onTokensChange) onTokensChange(value);
      else setLocalTokens(value);
    },
    [onTokensChange],
  );
  const [facetsOpen, setFacetsOpen] = useState(false);
  const entries = useMemo(
    () =>
      (models ?? []).map((model): FacetEntry => {
        const organization = model.repository.split('/')[0];
        const tags: ModelCapabilityTag[] = model.capability_tags
          ? registryModelTags(model)
          : model.task
            ? [
                {
                  axis: 'task',
                  value: model.task,
                  hubTasks: [model.task],
                  evidence: [{ source: 'hf_repo' }],
                },
              ]
            : [];
        const carried = modelFilterTokens(tags);
        carried.add(providerFilterToken(organization));
        return {
          providerId: organization,
          providerName: organization,
          tags,
          tokens: carried,
          facts: modelFactSummary(model.model_facts),
          matchesText: true,
        };
      }),
    [models],
  );
  // Typing changes only the query, so the results, facets and choices are kept between keys.
  const visible = useMemo(
    () => (models ?? []).filter((_, index) => matchesFilterTokens(entries[index].tokens, tokens)),
    [models, entries, tokens],
  );
  const hubFacets = Boolean(onTokensChange);
  const facets = useMemo(() => {
    const loadedFacets = buildModelFacets(entries, tokens)
      .filter((tab) => tab.chipCount > 0)
      .map((tab) => (tab.id === 'providers' ? { ...tab, label: t`Organizations` } : tab));
    return hubFacets ? hubSearchFacets(loadedFacets, tokens) : loadedFacets;
  }, [entries, tokens, hubFacets]);
  const availableTokens = useMemo(
    () =>
      new Set([
        ...entries.flatMap((entry) => [...entry.tokens]),
        ...facets.flatMap((tab) =>
          tab.groups.flatMap((group) => group.chips.map((chip) => chip.token)),
        ),
      ]),
    [entries, facets],
  );
  const pick = useCallback(
    (model: RepositoryModel) => {
      setFacetsOpen(false);
      onSelect(model);
    },
    [onSelect],
  );
  // Roving focus: the focused (else chosen, else first) row is the list's one Tab stop.
  const [focusedRow, setFocusedRow] = useState<string>();
  const tabStop = visible.some((model) => model.repository === focusedRow)
    ? focusedRow
    : visible.some((model) => model.repository === selected)
      ? selected
      : visible[0]?.repository;
  const moveFocus = (event: KeyboardEvent<HTMLDivElement>) => {
    const rows = [
      ...event.currentTarget.querySelectorAll<HTMLButtonElement>('button[data-repository]'),
    ];
    const at = rows.indexOf(event.target as HTMLButtonElement);
    if (at < 0) return;
    const next =
      event.key === 'ArrowDown'
        ? Math.min(at + 1, rows.length - 1)
        : event.key === 'ArrowUp'
          ? Math.max(at - 1, 0)
          : event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? rows.length - 1
              : undefined;
    if (next === undefined) return;
    event.preventDefault();
    rows[next].focus();
  };
  // A search that lands after a pick replaces the rows. Keep focus in the chooser (the chosen
  // row, else the search field) instead of letting it fall to the dialog, outside the form's keys.
  const rootRef = useRef<HTMLDivElement>(null);
  const rowFocused = useRef(false);
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || !rowFocused.current) return;
    const active = document.activeElement;
    if (active && active !== document.body && root.contains(active)) return;
    if (active && active !== document.body && !active.matches('[role="dialog"]')) return;
    const rows = [...root.querySelectorAll<HTMLButtonElement>('button[data-repository]')];
    const target =
      rows.find((row) => row.dataset.repository === selected) ??
      root.querySelector<HTMLInputElement>('#model-search');
    rowFocused.current = false;
    target?.focus();
  }, [models, visible, selected, searching]);
  return (
    <div
      ref={rootRef}
      onFocus={(event) => {
        rowFocused.current = Boolean((event.target as HTMLElement).dataset.repository);
      }}
      onBlur={(event) => {
        // A removed row blurs with no next target; anywhere else ends the watch.
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) {
          rowFocused.current = false;
        }
      }}
      className="flex min-h-0 min-w-0 flex-col gap-2.5"
      onKeyDownCapture={(event) => {
        if (event.key === 'Escape' && facetsOpen) {
          event.preventDefault();
          event.stopPropagation();
          setFacetsOpen(false);
        }
      }}
    >
      <Field>
        <FieldLabel htmlFor="model-search" className="sr-only">
          {t`Find on Hugging Face`}
        </FieldLabel>
        <ModelPickerSearch
          inputId="model-search"
          label={t`Find on Hugging Face`}
          query={query}
          onQueryChange={onQuery}
          onSearch={onSearch}
          tokens={tokens}
          onTokensChange={setTokens}
          availableTokens={availableTokens}
          shown={visible.length}
          total={models?.length ?? 0}
          countScope="loaded"
          facetTabs={facets}
          facetsOpen={facetsOpen}
          onFacetsOpenChange={setFacetsOpen}
          anchors
          searching={searching}
        />
      </Field>
      <div className="-mx-2 flex min-h-0 min-w-0 flex-1 flex-col">
        {heading ? (
          <div className="flex min-w-0 items-center gap-1.5 px-2 pt-1.5 pb-0.5 text-caption font-semibold whitespace-nowrap text-muted-foreground">
            <span className="min-w-0 truncate">{heading}</span>
            {headingAction}
          </div>
        ) : null}
        {searching ? <StateView kind="loading" size="row" title={t`Searching models…`} /> : null}
        {error && !searching ? (
          <div data-hint={error.message}>
            <StateView
              action={{ label: t`Retry`, onClick: onSearch }}
              kind="error"
              size="row"
              title={t`The agent could not search Hugging Face.`}
            />
          </div>
        ) : null}
        {models ? (
          <div
            className="flex min-h-0 flex-1 flex-col overflow-y-auto"
            aria-label={t`Model search results`}
            onFocus={(event) => {
              const repository = (event.target as HTMLElement).dataset.repository;
              if (repository) setFocusedRow(repository);
            }}
            onKeyDown={moveFocus}
            role="group"
          >
            {!visible.length ? (
              <StateView
                kind="empty"
                size="row"
                title={t`No models match. Change the search or the filters.`}
              />
            ) : (
              visible.map((model) => (
                <ResultRow
                  chosen={selected === model.repository}
                  key={model.repository}
                  model={model}
                  onPick={pick}
                  tabStop={model.repository === tabStop}
                />
              ))
            )}
            {loadMore ? (
              <button
                type="button"
                disabled={loadMore.loading}
                className="flex min-h-[30px] w-full shrink-0 items-center gap-[9px] rounded-[6px] px-2 py-[3px] text-left text-menu whitespace-nowrap text-accent-foreground outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-default disabled:hover:bg-transparent"
                onClick={loadMore.onLoad}
              >
                <AddIcon aria-hidden="true" className="size-[15px] shrink-0" />
                {loadMore.loading ? t`Loading…` : t`Load more models`}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
