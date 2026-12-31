import type { MemoryDocument, MemoryPromptBudget } from '@clio/core/v3';
import { DownloadIcon, HistoryIcon, PinIcon, PinOffIcon, SearchIcon } from 'lucide-react';
import { createElement, forwardRef, useEffect, useState, type Ref } from 'react';
import { InputGroup, InputGroupAddon, InputGroupInput } from '@clio/view-kit/react/input-group';
import { Skeleton } from '@clio/view-kit/react/skeleton';
import { DeleteIcon } from '@clio/view-kit/react/icon-vocabulary';
import { formatNumber } from '@clio/view-kit/react/locale-format';
import { SEARCH_DEBOUNCE_MS } from '@clio/view-kit/a2ui/limits';
import { InfoTip } from '@clio/view-kit/react/info-tip';
import {
  factCountLabel,
  liveFactCount,
  memoryCategoryIcon,
  memoryDocumentTitle,
  memoryPlacementSummary,
  memoryScopeTitle,
  useMemoryDocumentExport,
  useMemoryDocumentPin,
} from './memory-document-helpers';
import { MemoryErrorLine } from './memory-error-line';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { ItemList, ItemRow, ItemRowTrigger } from './primitives/item-row';
import { ShortcutKeys } from './primitives/key-chip';
import { StateView } from '@clio/view-kit/react/state-view';
import { Tag } from './primitives/tag';
import { SettingsGroupLabel } from './settings-row';
import { ph, plural, t } from '@lingui/core/macro';

function DocumentRow({
  document,
  selected,
  onOpen,
  onHistory,
  onDelete,
  onExport,
  onTogglePin,
  exporting,
  pinning,
}: {
  document: MemoryDocument;
  selected: boolean;
  onOpen: () => void;
  onHistory: () => void;
  onDelete: () => void;
  onExport: () => void;
  onTogglePin: (pinned: boolean) => void;
  exporting: boolean;
  pinning: boolean;
}) {
  const title = memoryDocumentTitle(document);
  const placement = memoryPlacementSummary(document);
  return (
    <ItemRow
      actions={
        <>
          {!placement.builtInCore ? (
            <IconButton
              disabled={pinning}
              icon={placement.pinnedCore ? <PinOffIcon /> : <PinIcon />}
              label={placement.pinnedCore ? t`Unpin from Core` : t`Pin to Core`}
              onClick={() => onTogglePin(!placement.pinnedCore)}
              size="sm"
            />
          ) : null}
          <IconButton icon={<HistoryIcon />} label={t`History`} onClick={onHistory} size="sm" />
          <IconButton
            disabled={exporting}
            icon={<DownloadIcon />}
            label={t`Export`}
            onClick={onExport}
            size="sm"
          />
          <IconButton icon={<DeleteIcon />} label={t`Delete`} onClick={onDelete} size="sm" />
        </>
      }
      actionsWidth={122}
      floatActions
      icon={createElement(memoryCategoryIcon(document.category))}
      meta={factCountLabel(liveFactCount(document))}
      selected={selected}
      slot={
        <span className="inline-flex min-w-0 items-center justify-end gap-1">
          <Tag tone={placement.tone} width="auto">
            {placement.badge}
          </Tag>
          <InfoTip label={t`Placement for ${ph({ title })}: ${ph({ placement: placement.badge })}`}>
            {placement.reason}
          </InfoTip>
        </span>
      }
      title={
        <ItemRowTrigger aria-current={selected || undefined} onClick={onOpen}>
          {title}
        </ItemRowTrigger>
      }
    />
  );
}

function MemoryBudgetSummary({
  budget,
  onOpenSettings,
}: {
  budget: MemoryPromptBudget;
  onOpenSettings?: () => void;
}) {
  const coreUsed = formatNumber(budget.core_tokens_used);
  const coreMax = formatNumber(budget.core_max_tokens);
  const indexUsed = formatNumber(budget.index_tokens_used);
  const indexMax = formatNumber(budget.index_max_tokens);
  const coreDocs = plural(budget.core_count, { one: '# memory', other: '# memories' });
  const indexDocs = plural(budget.index_count, { one: '# memory', other: '# memories' });
  return (
    <div
      className="mb-1 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1.5 rounded-[7px] border border-border/70 bg-muted/30 px-2.5 py-1.5 text-caption"
      data-slot="memory-budget-summary"
    >
      <span className="inline-flex items-center gap-1.5">
        <Tag tone="info" width="auto">
          {t`Core`}
        </Tag>
        <span className="font-mono text-muted-foreground tabular-nums">
          {t`${ph({ used: coreUsed })} / ${ph({ max: coreMax })} tokens`}
        </span>
      </span>
      <span className="inline-flex items-center gap-1.5">
        <Tag tone="chip" width="auto">
          {t`Index`}
        </Tag>
        <span className="font-mono text-muted-foreground tabular-nums">
          {t`${ph({ used: indexUsed })} / ${ph({ max: indexMax })} tokens`}
        </span>
      </span>
      {budget.core_overflow_count > 0 ? (
        <Tag tone="caution" width="auto">
          {plural(budget.core_overflow_count, {
            one: '# moved to Index',
            other: '# moved to Index',
          })}
        </Tag>
      ) : null}
      {budget.index_omitted_count > 0 ? (
        <Tag tone="warning" width="auto">
          {plural(budget.index_omitted_count, {
            one: '# omitted',
            other: '# omitted',
          })}
        </Tag>
      ) : null}
      <span className="ml-auto inline-flex items-center gap-2">
        <InfoTip label={t`About Core and Index token budgets`}>
          <div className="grid gap-1.5">
            <p>
              {t`Core (${ph({ docs: coreDocs })}, ${ph({ used: coreUsed })} of ${ph({ max: coreMax })} tokens): full facts loaded into every conversation prompt.`}
            </p>
            <p>
              {t`Index (${ph({ docs: indexDocs })}, ${ph({ used: indexUsed })} of ${ph({ max: indexMax })} tokens): one-line summaries expanded on demand with memory_read.`}
            </p>
            {budget.core_overflow_count > 0 ? (
              <p>
                {plural(budget.core_overflow_count, {
                  one: '# Core memory exceeded the Core budget and appears as a one-line summary in the Index.',
                  other:
                    '# Core memories exceeded the Core budget and appear as one-line summaries in the Index.',
                })}
              </p>
            ) : null}
            {budget.index_omitted_count > 0 ? (
              <p>
                {plural(budget.index_omitted_count, {
                  one: '# older memory is past the Index budget and remains reachable with memory_search or memory_read.',
                  other:
                    '# older memories are past the Index budget and remain reachable with memory_search or memory_read.',
                })}
              </p>
            ) : null}
          </div>
        </InfoTip>
        {onOpenSettings ? (
          <button
            className="cursor-pointer text-primary underline-offset-4 hover:underline"
            onClick={onOpenSettings}
            type="button"
          >
            {t`Adjust budgets`}
          </button>
        ) : null}
      </span>
    </div>
  );
}

function placementRank(document: MemoryDocument): number {
  const placement = memoryPlacementSummary(document);
  if (placement.builtInCore) return 0;
  if (placement.pinnedCore) return 1;
  if (placement.promptState === 'omitted') return 3;
  return 2;
}

function MemorySearchField({
  inputRef,
  onSearch,
}: {
  inputRef: Ref<HTMLInputElement>;
  onSearch: (text: string) => void;
}) {
  // Keystrokes re-render only this field; the list filters once typing pauses.
  const [text, setText] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => onSearch(text), SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [onSearch, text]);
  return (
    <div className="py-2">
      {/* The spec's search field (.xsr): 30 px, outlined, 12.5 px faint text, 14 px icon. */}
      <InputGroup className="@container/memory-search h-[1.875rem] rounded-[7px] dark:bg-transparent">
        {/* In a narrow field the placeholder needs the room more than the icons do: it names
            the search itself, and the shortcut stays listed in the keyboard shortcuts. */}
        <InputGroupAddon className="@max-[12rem]/memory-search:hidden [&>svg:not([class*='size-'])]:size-3.5">
          <SearchIcon aria-hidden="true" />
        </InputGroupAddon>
        <InputGroupInput
          aria-label={t`Search memories`}
          className="text-menu placeholder:text-faint md:text-menu @max-[12rem]/memory-search:pl-2"
          // The window's Esc listener runs first; while there is a query, Esc only clears it.
          data-escape-scope={text ? '' : undefined}
          onChange={(event) => setText(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && text) {
              event.stopPropagation();
              setText('');
              onSearch('');
            }
          }}
          placeholder={t`Search memories`}
          ref={inputRef}
          value={text}
        />
        <InputGroupAddon align="inline-end" className="@max-[12rem]/memory-search:hidden">
          <ShortcutKeys id="memory-search" variant="inline" />
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
}

/** The Memories tab list: a search field, then documents grouped by account and workspace. */
export const MemoryDocuments = forwardRef<
  HTMLInputElement,
  {
    documents?: MemoryDocument[];
    budget?: MemoryPromptBudget | null;
    pending: boolean;
    error?: Error | null;
    onRetry: () => void;
    /** Show one scope only (`user` or `project/<id>`), from the page address. */
    scope?: string;
    workspaceNames: ReadonlyMap<string, string>;
    opened: string;
    onOpen: (name: string, tab?: 'facts' | 'history') => void;
    onDelete: (document: MemoryDocument) => void;
    onCreate: () => void;
    onOpenSettings?: () => void;
  }
>(function MemoryDocuments(
  {
    documents,
    budget,
    pending,
    error,
    onRetry,
    scope,
    workspaceNames,
    opened,
    onOpen,
    onDelete,
    onCreate,
    onOpenSettings,
  },
  searchRef,
) {
  const [filter, setFilter] = useState('');
  const exportOne = useMemoryDocumentExport();
  const pinOne = useMemoryDocumentPin();
  const needle = filter.trim().toLowerCase();
  const filtered = (documents ?? []).filter(
    (document) =>
      (!scope || document.scope === scope) &&
      (!needle ||
        [
          document.slug,
          document.description,
          ...document.facts.filter((fact) => fact.live).map((fact) => fact.text),
        ].some((text) => text.toLowerCase().includes(needle))),
  );
  const scopes = [...new Set(filtered.map((document) => document.scope))].sort((a, b) =>
    a === 'user'
      ? -1
      : b === 'user'
        ? 1
        : memoryScopeTitle(a, workspaceNames).localeCompare(memoryScopeTitle(b, workspaceNames)),
  );
  return (
    <div className="grid min-w-0">
      <MemorySearchField inputRef={searchRef} onSearch={setFilter} />
      {budget ? <MemoryBudgetSummary budget={budget} onOpenSettings={onOpenSettings} /> : null}
      {pending ? <Skeleton className="mt-2 h-32 w-full" /> : null}
      {error ? (
        <MemoryErrorLine error={error} onRetry={onRetry} what={t`Memories could not be loaded.`} />
      ) : null}
      {!error && documents && !documents.length ? (
        <StateView
          action={{ label: t`Create a memory`, onClick: onCreate }}
          kind="empty"
          size="row"
          title={t`No memories saved yet`}
        />
      ) : null}
      {documents?.length && !filtered.length ? (
        <StateView
          kind="empty"
          size="row"
          title={needle ? t`No memories match “${filter.trim()}”` : t`No memories in this scope`}
        />
      ) : null}
      {scopes.map((group) => {
        const label = memoryScopeTitle(group, workspaceNames);
        const groupDocs = filtered
          .filter((document) => document.scope === group)
          .sort((a, b) => placementRank(a) - placementRank(b));
        return (
          <section aria-label={label} className="min-w-0" key={group}>
            <SettingsGroupLabel>{label}</SettingsGroupLabel>
            <ItemList label={t`${label} memories`}>
              {groupDocs.map((document) => (
                <DocumentRow
                  document={document}
                  exporting={exportOne.isPending && exportOne.variables === document.name}
                  key={document.name}
                  onDelete={() => onDelete(document)}
                  onExport={() => exportOne.mutate(document.name)}
                  onHistory={() => onOpen(document.name, 'history')}
                  onOpen={() => onOpen(document.name)}
                  onTogglePin={(pinned) => pinOne.mutate({ document, pinned })}
                  pinning={pinOne.isPending && pinOne.variables?.document.name === document.name}
                  selected={opened === document.name}
                />
              ))}
            </ItemList>
          </section>
        );
      })}
    </div>
  );
});
