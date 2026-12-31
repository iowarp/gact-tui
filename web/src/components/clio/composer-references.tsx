import type { PluginMention, SummonTargets, WorkspaceReference } from '@clio/core/v3';
import { onComposerRowDegraded } from '@clio/core/v3';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronRightIcon, CircleAlertIcon, SearchIcon } from 'lucide-react';
import {
  createElement,
  memo,
  startTransition,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type Ref,
} from 'react';
import { MenuKeyHints } from '@clio/view-kit/react/menu-key-hints';
import { RingSpinner } from '@clio/view-kit/react/ring-spinner';
import { ShortcutKeys } from '@/components/clio/primitives/key-chip';
import { useRepository } from '@/hooks/use-repository';
import { useConnectionSettings } from '@/providers/connection-provider';
import { queryKeys } from '@/lib/query-keys';
import { QUERY_STALE_TIME_MS, REFERENCE_ROW_LIMIT } from '@/lib/runtime-limits';
import { SEARCH_DEBOUNCE_MS } from '@clio/view-kit/a2ui/limits';
import { cn } from '@clio/view-kit/react/cn';
import {
  isSummonReference,
  matchingSummons,
  unavailableSummons,
  workspaceReferenceIdentity,
} from '@/lib/composer-reference-domain';
import { placeDrillQuery, placeUpQuery, usePlaceRows } from './composer-place-references';
import { listedBefore, mentionRowsKey } from '@/hooks/use-plugin-mentions';
import { publishActiveOption } from './composer-reference-controller-active-option';
import { referenceKindIcon } from './composer-reference-presentation';
import {
  COMPOSER_GROUP_HEADING,
  ComposerSuggestionPopup,
  Highlighted,
  MatchCount,
  ROW_CUT_SLOT,
  SuggestionDetail,
} from './composer-suggestion-popup';
import { ComposerUnavailableSummons } from './composer-unavailable-summons';
import { useHoveredRow } from './use-hovered-row';
import { identifierInputProps } from '@clio/view-kit/react/identifier-input';
import { plural, t, ph } from '@lingui/core/macro';

/** The local-file group: its list loads only while the group is open. */
const WORKSPACE_FILES = t`Workspace files`;

const groups: Array<{
  defaultOpen: boolean;
  browseOpen?: boolean;
  kinds: WorkspaceReference['kind'][];
  label: string;
}> = [
  // An @ mention starts with only local files open (`defaultOpen`); typing shows each
  // category's matches. The "Reference existing context" picker is for browsing, so it
  // opens the common categories (`browseOpen`). What can be summoned comes first.
  { defaultOpen: false, browseOpen: true, kinds: ['subagent'], label: t`Agents` },
  { defaultOpen: false, browseOpen: true, kinds: ['workflow'], label: t`Workflows` },
  { defaultOpen: false, browseOpen: true, kinds: ['flow'], label: t`Flows` },
  { defaultOpen: false, browseOpen: true, kinds: ['server'], label: t`Tools` },
  { defaultOpen: false, browseOpen: true, kinds: ['plugin'], label: t`Plugins to add` },
  { defaultOpen: true, browseOpen: true, kinds: ['workspace_file'], label: WORKSPACE_FILES },
  // Uploaded files and tool-observed evidence have different wire identities, but both are
  // user-facing sources. Artifacts remain reserved for generated or registered outputs.
  {
    defaultOpen: false,
    browseOpen: true,
    kinds: ['resource', 'evidence_source'],
    label: t`Sources`,
  },
  { defaultOpen: false, browseOpen: true, kinds: ['artifact'], label: t`Artifacts` },
  { defaultOpen: false, kinds: ['session'], label: t`Conversations` },
  { defaultOpen: false, kinds: ['agent_run'], label: t`Agents and runs` },
  { defaultOpen: false, kinds: ['context_frame'], label: t`Context records` },
  { defaultOpen: false, kinds: ['diff'], label: t`Changed files` },
  { defaultOpen: false, kinds: ['plan'], label: t`Plans` },
];

/** Kinds the workspace reference search serves (summon targets come from the session). */
const nonFileKinds = groups
  .flatMap((group) => group.kinds)
  .filter((kind) => kind !== 'workspace_file' && !isSummonReference({ kind }));

/**
 * Rows mounted in the frame the menu opens: a little more than the ~10 rows its
 * 380px fit. The rest of a listing (up to REFERENCE_ROW_LIMIT) mounts in an
 * idle, interruptible transition, so typing `@` paints the menu without first
 * building a hundred rows nobody can see yet.
 */
const FIRST_FRAME_ROWS = 12;

const NO_SUMMONS: readonly WorkspaceReference[] = [];
const NO_MENTIONS: readonly PluginMention[] = [];
/** What plugins add stands after this group, with the rest of what the agent has. */
const BEFORE_PLUGIN_GROUPS = t`Flows`;

const KEY_HINTS = [
  { id: 'menu-move', label: t`Move` },
  { id: 'menu-pick', label: t`Add` },
  { id: 'menu-close', label: t`Close` },
] as const;

/** Inside a file the footer offers the way back up instead of moving. */
const INSIDE_FILE_KEY_HINTS = [
  { id: 'menu-pick', label: t`Add` },
  { id: 'menu-up', label: t`Up` },
  { id: 'menu-close', label: t`Close` },
] as const;

/** What the composer's keyboard asks of the open menu while the editor keeps focus. */
export interface ReferenceMenuHandle {
  /** Moves the highlight one row; false when nothing is listed. */
  move: (direction: 1 | -1) => boolean;
  /** Moves the highlight to the first row of the next or previous group (PgDn, PgUp). */
  moveGroup: (direction: 1 | -1) => boolean;
  /** The highlighted reference, which Enter adds and Tab looks inside. */
  active: () => WorkspaceReference | undefined;
  /**
   * The menu lists, or is still fetching, something to add, so Enter belongs
   * to it even with no row highlighted yet rather than sending a bare `@`.
   */
  offering: () => boolean;
}

function useDebouncedValue(value: string, delay: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timeout = window.setTimeout(() => setDebounced(value), delay);
    return () => window.clearTimeout(timeout);
  }, [delay, value]);
  return debounced;
}

/** FIRST_FRAME_ROWS until the browser is idle after opening, then every row. */
function useRowBudget(): number {
  const [budget, setBudget] = useState(FIRST_FRAME_ROWS);
  useEffect(() => {
    const expand = () => startTransition(() => setBudget(Number.POSITIVE_INFINITY));
    if (typeof window.requestIdleCallback === 'function') {
      const handle = window.requestIdleCallback(expand, { timeout: 200 });
      return () => window.cancelIdleCallback(handle);
    }
    const handle = window.setTimeout(expand, 16);
    return () => window.clearTimeout(handle);
  }, []);
  return budget;
}

function conciseDetail(reference: WorkspaceReference): string {
  // The server joins reference details with a middle dot; never show it (UI copy rule).
  return reference.detail
    .replace(/\s+\u00b7\s+(?:source|sha256):[^\s]+$/iu, '')
    .replace(/\s+\u00b7\s+/gu, ' — ');
}

/** Rows with the typed text in what the menu shows of them, those with it in their name first. */
function narrowedTo(
  rows: readonly WorkspaceReference[] | undefined,
  typed: string,
): readonly WorkspaceReference[] {
  const needle = typed.toLocaleLowerCase();
  const has = (text: string) => text.toLocaleLowerCase().includes(needle);
  const found = (rows ?? []).filter(({ label, detail }) => has(label) || has(detail));
  return [...found.filter(({ label }) => has(label)), ...found.filter(({ label }) => !has(label))];
}

/** The faint words after a row's name: a file's folder, otherwise its detail. */
function rowDetail(reference: WorkspaceReference): string {
  if (reference.kind === 'workspace_file' && !reference.navigation['locator']) {
    const slash = reference.id.lastIndexOf('/');
    return slash > 0 ? reference.id.slice(0, slash) : '';
  }
  return conciseDetail(reference);
}

const keepFocus = (event: MouseEvent) => event.preventDefault();

/** A row's name and description in full, for its tooltip. */
function rowSummary(name: string, detail: string): string {
  return detail ? `${name} — ${detail}` : name;
}

/** One 30px suggestion: kind icon, name, faint folder or detail, and its keys. */
const ReferenceOption = memo(function ReferenceOption({
  active,
  drillable,
  id,
  name,
  onHover,
  onPick,
  query,
  reference,
}: {
  active: boolean;
  /** Tab lists what is inside it. */
  drillable: boolean;
  id: string;
  name: string;
  /** The pointer reached this row, so the detail strip shows it. */
  onHover: (identity: string) => void;
  onPick: (reference: WorkspaceReference) => void;
  query: string;
  reference: WorkspaceReference;
}) {
  const detail = rowDetail(reference);
  return (
    // The editor or search box keeps focus and owns the keys (aria-activedescendant);
    // a press only picks, and must not take focus from them.
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events
    <div
      aria-label={`${reference.label} ${conciseDetail(reference)}`}
      aria-selected={active}
      className={cn(
        'flex h-[30px] min-w-0 cursor-default items-center gap-[9px] rounded-[7px] px-2 whitespace-nowrap hover:bg-hover',
        active && 'bg-menu-highlight hover:bg-menu-highlight',
      )}
      id={id}
      onClick={() => onPick(reference)}
      onMouseDown={keepFocus}
      onMouseEnter={() => onHover(workspaceReferenceIdentity(reference))}
      role="option"
      data-hint={rowSummary(name, detail)}
    >
      {createElement(
        referenceKindIcon(
          reference.kind,
          reference.label,
          reference.media_type,
          reference.navigation['icon'],
        ),
        { 'aria-hidden': true, className: 'size-[15px] shrink-0 text-muted-foreground' },
      )}
      {/* The name takes the room it needs; only a name wider than the row is cut. */}
      <span className="min-w-0 shrink truncate text-foreground" data-slot={ROW_CUT_SLOT}>
        <Highlighted query={query} text={name} />
      </span>
      {detail ? (
        // A zero basis gives the description only the room the name leaves.
        <span
          className="min-w-0 flex-1 basis-0 truncate text-label text-muted-foreground"
          data-slot={ROW_CUT_SLOT}
        >
          {detail}
        </span>
      ) : null}
      {drillable || active ? (
        <span className="ml-auto flex shrink-0 items-center gap-[11px] pl-2 text-caption text-muted-foreground">
          {drillable ? <span>{t`Tab to look inside`}</span> : null}
          {active ? <ShortcutKeys id="menu-pick" variant="row" /> : null}
        </span>
      ) : null}
    </div>
  );
});

interface Section {
  /** The group's own name, or the plugin's id for what it adds. */
  key: string;
  label: string;
  /** Every match, so a collapsed group still says how many it holds. */
  rows: readonly WorkspaceReference[];
  open: boolean;
  /** The count shown beside the heading; an ellipsis while it is still unknown. */
  count: string;
  collapsible: boolean;
}

export function ClioComposerReferenceMenu({
  handleRef,
  mentions = NO_MENTIONS,
  onDismiss,
  onRestoreFocus,
  onSelect,
  popoverId,
  query: mentionQuery,
  searchInput,
  sessionId = '',
  summons = NO_SUMMONS,
  summonTargets,
  workspaceId,
}: {
  /** Lets the composer's editor move the highlight and read it while it keeps focus. */
  handleRef?: Ref<ReferenceMenuHandle>;
  /** What plugins add to `@` in this conversation. */
  mentions?: readonly PluginMention[];
  /** Escape, or a press outside this surface. */
  onDismiss: () => void;
  /** Hand focus back to the composer when this surface has no input of its own. */
  onRestoreFocus: () => void;
  onSelect: (reference: WorkspaceReference) => void;
  /** The id the editor's `aria-controls` names; the popup carries it. */
  popoverId: string;
  /** The typed mention after `@`, or the picker's first search. */
  query: string;
  /** Browsing from the + menu: the menu has its own search box. */
  searchInput: boolean;
  sessionId?: string;
  /** The conversation's subagents and MCP servers, as summonable rows. */
  summons?: readonly WorkspaceReference[];
  /** The service's answer those rows came from: it also says what cannot be named here. */
  summonTargets?: SummonTargets;
  workspaceId: string;
}) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const searchRef = useRef<HTMLInputElement>(null);
  // The picker's search is the menu's own state, so typing in it re-renders the
  // menu rather than the composer that hosts it.
  const [searchQuery, setSearchQuery] = useState(mentionQuery);
  const query = searchInput ? searchQuery : mentionQuery;
  const trimmedQuery = query.trim();
  const [openGroups, setOpenGroups] = useState<Record<string, boolean>>(() =>
    Object.fromEntries(
      groups.map((group) => [
        group.label,
        searchInput ? (group.browseOpen ?? group.defaultOpen) : group.defaultOpen,
      ]),
    ),
  );
  /**
   * Whichever control drives this surface keeps the keyboard: its own search
   * box when it has one, the composer's editor when the person typed `@`.
   */
  const restoreFocus = useCallback(() => {
    if (searchInput && searchRef.current) searchRef.current.focus();
    else onRestoreFocus();
  }, [onRestoreFocus, searchInput]);
  const debouncedQuery = useDebouncedValue(trimmedQuery, SEARCH_DEBOUNCE_MS);
  const isSearching = Boolean(trimmedQuery);
  // `file.h5::/group/` lists what is there instead of searching the workspace.
  const place = usePlaceRows(workspaceId, sessionId, trimmedQuery, mentions);
  const kinds = useMemo(() => mentions.filter(({ files }) => !files.length), [mentions]);
  const requestedKinds = debouncedQuery ? [] : nonFileKinds;
  const requestedKindsKey = requestedKinds.join(',');
  const references = useQuery({
    enabled: Boolean(workspaceId) && !place.mention,
    queryKey: queryKeys.workspaceReferences(
      settings.endpoint,
      workspaceId,
      debouncedQuery,
      requestedKindsKey,
    ),
    queryFn: ({ signal }) =>
      repository.workspaceReferences(
        workspaceId,
        { q: debouncedQuery, kinds: requestedKinds },
        signal,
      ),
    // While the next search runs, keep this workspace's last results (narrowed
    // to what is typed below) instead of flashing an empty list per keystroke.
    placeholderData: (previous, previousQuery) =>
      previousQuery?.queryKey[2] === workspaceId ? previous : undefined,
    staleTime: QUERY_STALE_TIME_MS,
  });
  const localFiles = useQuery({
    enabled: Boolean(workspaceId) && !isSearching && openGroups[WORKSPACE_FILES],
    queryKey: queryKeys.workspaceReferences(settings.endpoint, workspaceId, '', 'workspace_file'),
    queryFn: ({ signal }) =>
      repository.workspaceReferences(workspaceId, { kinds: ['workspace_file'] }, signal),
    staleTime: QUERY_STALE_TIME_MS,
  });
  // Each plugin lists for itself, so a slow one holds up nothing but its own group.
  const pluginRows = useQueries({
    queries: kinds.map((kind) => ({
      enabled: Boolean(workspaceId) && !place.mention,
      queryKey: mentionRowsKey(settings.endpoint, sessionId, workspaceId, kind.id, debouncedQuery),
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        repository.mentionRows(
          workspaceId,
          { q: debouncedQuery, sessionId, mention: kind.id },
          signal,
        ),
      placeholderData: () =>
        listedBefore(
          queryClient,
          settings.endpoint,
          sessionId,
          workspaceId,
          kind.id,
          debouncedQuery,
        ),
      staleTime: QUERY_STALE_TIME_MS,
    })),
  });
  // While a plugin lists for the next letter, what it listed for the text before it stays.
  const pluginListing = pluginRows.map((listed) =>
    listed.isPlaceholderData || debouncedQuery !== trimmedQuery
      ? narrowedTo(listed.data?.rows, trimmedQuery)
      : listed.data?.rows,
  );
  const pluginSettled = pluginRows.every((listed) => !listed.isFetching);
  const problems = [
    ...(place.problem ? [{ ...place.problem, title: place.mention?.file ?? '' }] : []),
    ...pluginRows.flatMap((listed, index) => {
      const title = kinds[index]?.title ?? '';
      if (listed.data?.problem && !listed.isPlaceholderData)
        return [{ ...listed.data.problem, title }];
      if (!listed.isError || listed.isFetching) return [];
      const plugin_title = kinds[index]?.plugin_title ?? '';
      return [{ plugin_title, title, detail: t`the service did not answer` }];
    }),
  ];
  // Older servers may return an unbounded workspace inventory. Keep the
  // menu responsive even when connected to one of them.
  const listing = useMemo(() => {
    // React Query retains the collapsed inventory in its cache after the user
    // starts typing. Do not mix those stale unfiltered files into live search
    // results; a query must reflect only the bounded server search.
    const summoned = matchingSummons(summons, query);
    // Until the server has searched for exactly what is typed, show only the
    // rows already listed that contain it.
    const lagging = references.isPlaceholderData || debouncedQuery !== trimmedQuery;
    const needle = trimmedQuery.toLowerCase();
    const served = (references.data ?? []).filter(
      (reference) =>
        !lagging ||
        !needle ||
        reference.label.toLowerCase().includes(needle) ||
        reference.id.toLowerCase().includes(needle),
    );
    const combined = [...summoned, ...served, ...(!isSearching ? (localFiles.data ?? []) : [])];
    const identities = new Set<string>();
    const deduplicated = combined.filter((reference) => {
      const identity = workspaceReferenceIdentity(reference);
      if (identities.has(identity)) return false;
      identities.add(identity);
      return true;
    });
    // A kind this build has no group for cannot be offered — selecting it would
    // put a `ref_kind` on the wire that neither side agreed on. It is counted so
    // the footer can say the listing is short rather than hiding the gap.
    const supported = groups.flatMap((group) =>
      deduplicated.filter((reference) => group.kinds.includes(reference.kind)),
    );
    return {
      rows: supported.slice(0, REFERENCE_ROW_LIMIT),
      unsupported: deduplicated.length - supported.length,
    };
  }, [
    debouncedQuery,
    isSearching,
    localFiles.data,
    query,
    references.data,
    references.isPlaceholderData,
    summons,
    trimmedQuery,
  ]);
  const unsupported = listing.unsupported;

  // Rows the contract refused are reported through the shared degradation
  // catalog rather than returned, so the menu counts them while it is open.
  const [unreadable, setUnreadable] = useState(0);
  useEffect(
    () =>
      onComposerRowDegraded((degradation) => {
        if (degradation.collection === 'workspace_references') setUnreadable((count) => count + 1);
      }),
    [],
  );

  const localFilesKnown = localFiles.isFetched;
  const localFilesLoading = localFiles.isLoading;
  const sections = useMemo((): Section[] => {
    if (place.mention)
      return [
        {
          collapsible: false,
          count: String(place.rows.length),
          label: t`Inside ${ph({ file: place.mention.file.split('/').at(-1) ?? place.mention.file })} — ${ph({ group: place.mention.level })}`,
          key: 'place',
          open: true,
          rows: place.rows,
        },
      ];
    const added = kinds.flatMap((kind, index): Section[] => {
      const rows = pluginListing[index] ?? [];
      if (!rows.length) return [];
      return [
        {
          collapsible: !isSearching,
          count: String(rows.length),
          key: kind.id,
          label: kind.title,
          open: isSearching || (openGroups[kind.id] ?? searchInput),
          rows,
        },
      ];
    });
    return groups.flatMap((group) => {
      const own = group.label === BEFORE_PLUGIN_GROUPS ? added : [];
      const matches = listing.rows.filter((row) => group.kinds.includes(row.kind));
      // While the file list's first fetch runs, the single loading row stands
      // in for it rather than an empty heading.
      const alwaysVisible = !isSearching && group.label === WORKSPACE_FILES && !localFilesLoading;
      if (!matches.length && !alwaysVisible) return own;
      return [
        {
          // A search opens every group, so its headings are plain labels.
          collapsible: !isSearching,
          count:
            group.label === WORKSPACE_FILES && !isSearching && !localFilesKnown
              ? '…'
              : String(matches.length),
          key: group.label,
          label: group.label,
          open: isSearching || Boolean(openGroups[group.label]),
          rows: matches,
        },
        ...own,
      ];
    });
  }, [
    place.mention,
    place.rows,
    isSearching,
    kinds,
    listing.rows,
    localFilesKnown,
    localFilesLoading,
    openGroups,
    pluginListing,
    searchInput,
  ]);

  const visibleRows = useMemo(
    () => sections.flatMap((section) => (section.open ? section.rows : [])),
    [sections],
  );
  // Every listed reference in order, including collapsed groups': the arrow
  // keys walk all of them and open a group as the highlight enters it.
  const allRows = useMemo(
    () => sections.flatMap((section) => section.rows.map((row) => ({ group: section.key, row }))),
    [sections],
  );
  const identities = useMemo(() => visibleRows.map(workspaceReferenceIdentity), [visibleRows]);

  // The highlight lives here, not in the composer: arrowing re-renders this
  // menu and the editor's aria-activedescendant, never the composer around them.
  const [activeIdentity, setActiveIdentity] = useState<string>();
  const found = activeIdentity ? identities.indexOf(activeIdentity) : -1;
  const activeIndex = identities.length ? Math.max(found, 0) : -1;
  const optionId = useCallback(
    (identity: string) => `${popoverId}-option-${encodeURIComponent(identity)}`,
    [popoverId],
  );
  const activeOptionId = activeIndex >= 0 ? optionId(identities[activeIndex]!) : undefined;
  const scrollToActive = useRef(false);

  useEffect(() => {
    publishActiveOption(popoverId, activeOptionId);
    if (!scrollToActive.current || !activeOptionId) return;
    scrollToActive.current = false;
    document.getElementById(activeOptionId)?.scrollIntoView?.({ block: 'nearest' });
  }, [activeOptionId, popoverId]);
  useEffect(() => () => publishActiveOption(popoverId, undefined), [popoverId]);

  const settledError = (query: { isError: boolean; isFetching: boolean }) =>
    query.isError && !query.isFetching;
  const failed = place.mention
    ? settledError(place.listing)
    : settledError(references) || settledError(localFiles);
  const loading =
    !failed &&
    (place.mention
      ? place.listing.isFetching
      : references.isFetching || localFiles.isFetching || !pluginSettled);

  const latest = useRef({ activeIndex, allRows, loading, visibleRows });
  useLayoutEffect(() => {
    latest.current = { activeIndex, allRows, loading, visibleRows };
  }, [activeIndex, allRows, loading, visibleRows]);
  const handle = useMemo<ReferenceMenuHandle>(() => {
    const highlightRow = (next: { group: string; row: WorkspaceReference }) => {
      const { visibleRows: rows } = latest.current;
      scrollToActive.current = true;
      setOpenGroups((open) => (open[next.group] ? open : { ...open, [next.group]: true }));
      // Two keys in one frame each move one row, before React commits the first.
      const nextVisible = rows.includes(next.row) ? rows : [...rows, next.row];
      latest.current = {
        ...latest.current,
        activeIndex: nextVisible.indexOf(next.row),
        visibleRows: nextVisible,
      };
      setActiveIdentity(workspaceReferenceIdentity(next.row));
      return true;
    };
    const currentRow = () => {
      const { activeIndex: index, allRows: all, visibleRows: rows } = latest.current;
      const current = index >= 0 ? rows[index] : undefined;
      return current ? all.findIndex(({ row }) => row === current) : -1;
    };
    return {
      active: () => {
        const { activeIndex: index, visibleRows: rows } = latest.current;
        return index >= 0 ? rows[index] : undefined;
      },
      move: (direction) => {
        const all = latest.current.allRows;
        if (!all.length) return false;
        const found = currentRow();
        const at = found >= 0 ? found : direction === 1 ? -1 : all.length;
        return highlightRow(all[(at + direction + all.length) % all.length]!);
      },
      moveGroup: (direction) => {
        const all = latest.current.allRows;
        const keys = [...new Set(all.map(({ group }) => group))];
        if (!keys.length) return false;
        const found = currentRow();
        const at = found >= 0 ? keys.indexOf(all[found]!.group) : direction === 1 ? -1 : 0;
        const group = keys[(at + direction + keys.length) % keys.length];
        return highlightRow(all.find((entry) => entry.group === group)!);
      },
      offering: () => latest.current.allRows.length > 0 || latest.current.loading,
    };
  }, []);
  useImperativeHandle(handleRef, () => handle, [handle]);

  const onSelectRef = useRef(onSelect);
  useLayoutEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);
  const pick = useCallback((reference: WorkspaceReference) => onSelectRef.current(reference), []);

  const budget = Math.max(useRowBudget(), activeIndex + 1);

  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (handle.move(event.key === 'ArrowDown' ? 1 : -1)) event.preventDefault();
      return;
    }
    if (event.key === 'PageDown' || event.key === 'PageUp') {
      if (handle.moveGroup(event.key === 'PageDown' ? 1 : -1)) event.preventDefault();
      return;
    }
    // Back one step, then close: inside a file Shift Tab and Escape go up a level.
    if (
      place.mention &&
      (event.key === 'Escape' || (event.key === 'Tab' && event.shiftKey)) &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      event.stopPropagation();
      setSearchQuery(placeUpQuery(place.mention));
      return;
    }
    if (event.shiftKey || event.nativeEvent.isComposing) return;
    const active = handle.active();
    if (!active) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      onSelect(active);
    } else if (event.key === 'Tab') {
      const inside = placeDrillQuery(active, mentions);
      if (!inside) return;
      event.preventDefault();
      setSearchQuery(inside);
    }
  };

  const rowName = (reference: WorkspaceReference) =>
    place.mention
      ? String(reference.navigation['title'] ?? reference.navigation['locator'] ?? reference.label)
      : reference.label;
  const hover = useHoveredRow();
  const described =
    visibleRows[hover.hovered ? identities.indexOf(hover.hovered) : -1] ??
    (activeIndex >= 0 ? visibleRows[activeIndex] : undefined);
  const highlight = place.mention ? place.mention.filter : trimmedQuery;
  // How many of each open group's rows fit in this frame's budget, in order.
  const mountedRows = sections.reduce<number[]>((counts, section) => {
    const used = counts.reduce((sum, count) => sum + count, 0);
    counts.push(section.open ? Math.min(section.rows.length, Math.max(0, budget - used)) : 0);
    return counts;
  }, []);

  const emptyText = place.mention
    ? failed
      ? t`${ph({ file: place.mention.file })} could not be looked into.`
      : loading
        ? t`Reading ${ph({ group: place.mention.level })} in ${ph({ file: place.mention.file })}…`
        : t`Nothing matches.`
    : failed
      ? t`Workspace context could not be searched.`
      : loading
        ? t`Searching workspace context…`
        : t`No workspace context matches.`;
  const total = sections.reduce((sum, section) => sum + section.rows.length, 0);
  const settled = place.mention
    ? !place.listing.isFetching
    : !references.isFetching && pluginSettled;
  // A typed name that exists but cannot be summoned here is explained as soon as it
  // matches. A menu that found nothing at all explains every such name.
  const unavailable =
    place.mention || !trimmedQuery ? [] : unavailableSummons(summonTargets, trimmedQuery);
  const foundNothing =
    !place.mention && !total && !loading && !failed && debouncedQuery === trimmedQuery;
  const explained =
    !unavailable.length && foundNothing ? unavailableSummons(summonTargets, '') : unavailable;
  // "Nothing matches" would contradict a line that says the typed name exists.
  const showEmpty =
    visibleRows.length === 0 &&
    !(foundNothing && unavailable.length) &&
    !(place.problem && !place.listing.isFetching);

  return (
    <ComposerSuggestionPopup onDismiss={onDismiss} popupId={popoverId}>
      <div className="flex h-10 min-w-0 shrink-0 items-center gap-1.5 pr-2 pl-3">
        {createElement(
          place.mention ? referenceKindIcon('workspace_file', place.mention.file) : SearchIcon,
          { 'aria-hidden': true, className: 'size-[15px] shrink-0 text-muted-foreground' },
        )}
        {searchInput ? (
          <input
            {...identifierInputProps}
            aria-activedescendant={activeOptionId}
            aria-autocomplete="list"
            aria-controls={`${popoverId}-listbox`}
            aria-expanded="true"
            aria-label={t`Search workspace context`}
            autoFocus
            className="h-full min-w-0 flex-1 bg-transparent text-ui text-foreground outline-none placeholder:text-faint"
            onChange={(event) => setSearchQuery(event.target.value)}
            onKeyDown={onSearchKeyDown}
            placeholder={t`Search evidence, files, conversations, and agent runs…`}
            ref={searchRef}
            role="combobox"
            value={searchQuery}
          />
        ) : (
          <span aria-hidden="true" className="min-w-0 flex-1 truncate text-ui">
            <span className="text-foreground">@{query}</span>
            {query ? null : <span className="text-faint"> {t`type to search`}</span>}
          </span>
        )}
        {settled || total ? <MatchCount total={total} /> : null}
      </div>
      <div
        aria-label={t`Suggestions`}
        className={cn(
          'min-h-0 flex-1 overflow-y-auto overscroll-contain border-t px-1.5 pt-0.5 pb-1.5',
          !showEmpty && !sections.length && 'hidden',
        )}
        id={`${popoverId}-listbox`}
        onMouseLeave={hover.onLeave}
        role="listbox"
      >
        {showEmpty ? (
          <div
            className="flex h-[30px] min-w-0 items-center gap-2 px-2 text-meta text-muted-foreground"
            data-slot={loading ? 'composer-references-loading' : undefined}
          >
            {loading ? <RingSpinner /> : null}
            {failed ? (
              <CircleAlertIcon aria-hidden="true" className="size-3.5 shrink-0 text-destructive" />
            ) : null}
            <span className="truncate">{emptyText}</span>
            {failed ? (
              <button
                className="ml-auto h-6 shrink-0 rounded-[5px] px-1.5 text-meta font-medium text-foreground outline-none hover:bg-hover focus-visible:ring-1 focus-visible:ring-ring"
                onClick={() => {
                  if (place.mention) void place.listing.refetch();
                  else {
                    void references.refetch();
                    if (localFiles.isError) void localFiles.refetch();
                  }
                  window.requestAnimationFrame(restoreFocus);
                }}
                onMouseDown={keepFocus}
                tabIndex={-1}
                type="button"
              >
                {t`Retry`}
              </button>
            ) : null}
          </div>
        ) : null}
        {sections.map((section, index) => {
          const rendered = section.rows.slice(0, mountedRows[index]);
          const heading = (
            <>
              {section.collapsible ? (
                <ChevronRightIcon
                  aria-hidden="true"
                  className={cn(
                    'size-3 shrink-0 text-faint motion-safe:transition-transform',
                    section.open && 'rotate-90',
                  )}
                />
              ) : null}
              <span className="min-w-0 truncate">{section.label}</span>
              <span className="ml-auto shrink-0 font-mono text-[0.65625rem] font-normal text-faint tabular-nums">
                {section.count}
              </span>
            </>
          );
          const headingClass = cn(COMPOSER_GROUP_HEADING, 'w-full text-left');
          return (
            <div aria-label={section.label} key={section.key} role="group">
              {section.collapsible ? (
                <button
                  aria-expanded={section.open}
                  aria-label={`${section.open ? 'Collapse' : 'Expand'} ${section.label}`}
                  className={cn(headingClass, 'rounded-[6px] hover:text-foreground')}
                  onClick={() => {
                    setOpenGroups((current) => ({
                      ...current,
                      [section.key]: !section.open,
                    }));
                    window.requestAnimationFrame(restoreFocus);
                  }}
                  onMouseDown={keepFocus}
                  tabIndex={-1}
                  type="button"
                >
                  {heading}
                </button>
              ) : (
                <div className={headingClass}>{heading}</div>
              )}
              {rendered.map((reference) => {
                const identity = workspaceReferenceIdentity(reference);
                return (
                  <ReferenceOption
                    active={identities[activeIndex] === identity}
                    drillable={Boolean(placeDrillQuery(reference, mentions))}
                    id={optionId(identity)}
                    key={identity}
                    name={rowName(reference)}
                    onHover={hover.onHover}
                    onPick={pick}
                    query={highlight}
                    reference={reference}
                  />
                );
              })}
            </div>
          );
        })}
      </div>
      <ComposerUnavailableSummons groups={explained} query={trimmedQuery} />
      {problems.length ? (
        <div
          className="flex shrink-0 flex-col gap-0.5 border-t px-2.5 py-1.5 text-caption text-muted-foreground"
          role="status"
        >
          {problems.map(({ plugin_title, title, detail }) => (
            <span key={`${plugin_title}:${title}`}>
              {t`${ph({ plugin: plugin_title })} could not list ${ph({ what: title })}: ${ph({ reason: detail })}`}
            </span>
          ))}
        </div>
      ) : null}
      {unreadable + listing.unsupported > 0 ? (
        <div
          className="flex shrink-0 flex-col gap-0.5 border-t px-2.5 py-1.5 text-caption text-muted-foreground"
          role="status"
        >
          {unreadable > 0 ? (
            <span>
              {plural(unreadable, {
                one: '# reference could not be read from this workspace.',
                other: '# references could not be read from this workspace.',
              })}
            </span>
          ) : null}
          {listing.unsupported > 0 ? (
            <span>
              {plural(unsupported, {
                one: '# reference needs a newer version of this app.',
                other: '# references need a newer version of this app.',
              })}
            </span>
          ) : null}
        </div>
      ) : null}
      {described ? (
        <SuggestionDetail
          description={rowDetail(described)}
          name={rowName(described)}
          rowId={optionId(workspaceReferenceIdentity(described))}
        />
      ) : null}
      <MenuKeyHints
        className="h-[34px] shrink-0 px-2.5 text-faint"
        hints={place.mention ? INSIDE_FILE_KEY_HINTS : KEY_HINTS}
      />
    </ComposerSuggestionPopup>
  );
}
