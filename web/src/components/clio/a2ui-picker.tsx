import { createComponentImplementation } from '@a2ui/react/v0_9';
import { CommonSchemas } from '@a2ui/web_core/v0_9';
import { ChevronRightIcon, SearchIcon } from 'lucide-react';
import { useId, useMemo, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { z } from 'zod';
import { ClioDataTable, type ClioDataColumn, type ClioDataRow } from './data-table';
import { Button } from '@clio/view-kit/react/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@clio/view-kit/react/select';
import { fireRawAction, type RawActionContext } from '@/lib/a2ui/raw-action';
import { RetainViewState } from '@/lib/a2ui/retain-view-state';
import { useRetainedState } from '@/lib/a2ui/retained-state';
import { cn } from '@clio/view-kit/react/cn';
import { t, ph } from '@lingui/core/macro';

/*
 * `clio.picker.v1`: one choice from a server's list, as a bordered list of
 * rows (radio, title, subtitle, chips, meta), a select, or a table (the
 * shared data table, one per group, with sortable columns and a filter per
 * column that asks for one). A pick writes the bound value, then sends
 * `onPick` with `{value}` in its context. `groups` order the headings, and a
 * table's group can start collapsed: a search or filter with matches in it opens it.
 */

const pickerItem = z
  .object({
    value: z.string().min(1),
    title: z.string().min(1),
    subtitle: z.string().optional(),
    chips: z.array(z.string().min(1)).max(8).optional(),
    meta: z.string().optional(),
    group: z.string().optional(),
    cells: z.record(z.string(), z.string()).optional(),
  })
  .strict();

const pickerColumn = z
  .object({
    id: z.string().regex(/^[A-Za-z0-9_-]{1,32}$/),
    title: z.string().min(1),
    filter: z.boolean().optional(),
  })
  .strict();

const pickerGroup = z
  .object({
    title: z.string().min(1),
    note: z.string().optional(),
    collapsed: z.boolean().optional(),
  })
  .strict();

const pickerSchema = z
  .object({
    label: z.string().min(1),
    items: z.array(pickerItem).max(200),
    // Dynamic, not a bare DataBinding: the binder resolves only dynamic props and gives them setters.
    value: CommonSchemas.DynamicString,
    search: z.string().optional(),
    help: z.string().optional(),
    hint: z.string().optional(),
    hiddenNote: z.string().optional(),
    rowActionLabel: z.string().min(1).optional(),
    error: z.string().optional(),
    limit: z.number().int().min(1).optional(),
    variant: z.enum(['list', 'select', 'table']).optional(),
    columns: z.array(pickerColumn).min(1).max(8).optional(),
    groups: z.array(pickerGroup).max(8).optional(),
    empty: z.string().optional(),
    onPick: CommonSchemas.Action.optional(),
    accessibility: CommonSchemas.AccessibilityAttributes.optional(),
    weight: z.number().optional(),
  })
  .strict();

/** The value binding arrives resolved: the picked item's value, if any. */
type Props = Omit<z.infer<typeof pickerSchema>, 'value'> & { value?: unknown };
type Item = z.infer<typeof pickerItem>;
type Group = z.infer<typeof pickerGroup>;

function matches(item: Item, query: string): boolean {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return true;
  return [
    item.title,
    item.subtitle,
    item.value,
    item.meta,
    item.group,
    ...(item.chips ?? []),
    ...Object.values(item.cells ?? {}),
  ].some((text) => text?.toLocaleLowerCase().includes(needle));
}

/** Items in their groups: the declared `groups` first, in order, then the rest as first seen. */
function grouped(
  items: readonly Item[],
  groups: readonly Group[] = [],
): { group?: string; items: Item[] }[] {
  const out: { group?: string; items: Item[] }[] = groups.map((group) => ({
    group: group.title,
    items: [],
  }));
  for (const item of items) {
    const last = out.at(-1);
    const existing = item.group ? out.find((entry) => entry.group === item.group) : undefined;
    if (existing) existing.items.push(item);
    else if (last && !last.group && !item.group) last.items.push(item);
    else out.push({ group: item.group, items: [item] });
  }
  return out.filter((section) => section.items.length);
}

function PickerRow({
  item,
  selected,
  focusable,
  onPick,
  onKeyDown,
}: {
  item: Item;
  selected: boolean;
  focusable: boolean;
  onPick: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
}) {
  return (
    <div
      aria-checked={selected}
      className={cn(
        'flex min-h-[38px] min-w-0 cursor-pointer items-center gap-2.5 border-t border-border px-2.5 py-1.5 text-menu outline-none first:border-t-0 hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset',
        selected && 'bg-accent shadow-[inset_2px_0_0_var(--primary)] hover:bg-accent',
      )}
      data-slot="picker-row"
      data-value={item.value}
      onClick={onPick}
      onKeyDown={onKeyDown}
      role="radio"
      tabIndex={focusable ? 0 : -1}
    >
      <span
        aria-hidden="true"
        className={cn(
          'size-3.5 shrink-0 rounded-full border-[1.5px] border-input',
          selected &&
            'border-primary shadow-[inset_0_0_0_3px_var(--accent),inset_0_0_0_7px_var(--primary)]',
        )}
      />
      <span className="grid min-w-0 flex-1">
        <span className="truncate font-medium text-foreground">{item.title}</span>
        {item.subtitle ? (
          <span
            className={cn(
              'truncate text-label text-muted-foreground',
              selected && 'text-accent-foreground',
            )}
          >
            {item.subtitle}
          </span>
        ) : null}
      </span>
      {item.chips?.length ? (
        <span className="flex shrink-0 flex-wrap justify-end gap-1">
          {item.chips.map((chip) => (
            <span
              className={cn(
                'inline-flex h-[18px] items-center rounded-[10px] border border-border px-[7px] text-label whitespace-nowrap text-muted-foreground',
                selected && 'border-primary/50 text-accent-foreground',
              )}
              key={chip}
            >
              {chip}
            </span>
          ))}
        </span>
      ) : null}
      {item.meta ? (
        <span className="inline-flex h-[18px] shrink-0 items-center rounded-full border border-border bg-muted/60 px-2 text-label whitespace-nowrap text-muted-foreground">
          {item.meta}
        </span>
      ) : null}
    </div>
  );
}

function PickerList({
  props,
  labelId,
  pick,
}: {
  props: Props;
  labelId: string;
  pick: (value: string) => void;
}) {
  const [query, setQuery] = useRetainedState('query', '');
  const [expanded, setExpanded] = useRetainedState('expanded', false);
  const [toggled, setToggled] = useRetainedState<{ key: string; open: Record<string, boolean> }>(
    'groups',
    { key: '', open: {} },
  );
  const listRef = useRef<HTMLDivElement>(null);
  const found = useMemo(
    () => props.items.filter((item) => matches(item, query)),
    [props.items, query],
  );
  // The limit trims only the unsearched list; a search always shows every match.
  const limited = !query.trim() && !expanded && props.limit && found.length > props.limit;
  // A chosen item past the limit stays in view, in the last visible place.
  const chosen = limited
    ? found.findIndex((item) => item.value === props.value) >= props.limit!
      ? found.find((item) => item.value === props.value)
      : undefined
    : undefined;
  const shown = limited
    ? chosen
      ? [...found.slice(0, props.limit! - 1), chosen]
      : found.slice(0, props.limit)
    : found;
  const hidden = limited ? found.filter((item) => !shown.includes(item)) : [];
  const focusValue = shown.some((item) => item.value === props.value)
    ? props.value
    : shown[0]?.value;

  const focusRow = (index: number) => {
    const rows = listRef.current?.querySelectorAll<HTMLElement>('[data-slot=picker-row]');
    if (!rows?.length) return;
    rows[Math.max(0, Math.min(rows.length - 1, index))]?.focus();
  };
  const rowKeys = (index: number, item: Item) => (event: KeyboardEvent<HTMLDivElement>) => {
    const step: Record<string, number> = { ArrowDown: 1, ArrowUp: -1 };
    if (event.key in step) {
      event.preventDefault();
      focusRow(index + step[event.key]!);
    } else if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      focusRow(event.key === 'Home' ? 0 : shown.length - 1);
    } else if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      pick(item.value);
    }
  };
  const searchKeys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && shown[0]) {
      event.preventDefault();
      pick(shown[0].value);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      focusRow(0);
    }
  };

  const sections = grouped(shown, props.groups);
  const declared = new Map((props.groups ?? []).map((group) => [group.title, group]));
  const filtering = Boolean(query.trim());
  const filterKey = query.trim();
  const opened = toggled.key === filterKey ? toggled.open : {};
  const visibleItems = sections.flatMap((section) => {
    const group = section.group ? declared.get(section.group) : undefined;
    const holdsPick = section.items.some((item) => item.value === props.value);
    const isOpen =
      !section.group ||
      (opened[section.group] ?? (filtering || holdsPick || !group?.collapsed));
    return isOpen ? section.items : [];
  });
  const order = new Map(visibleItems.map((item, i) => [item, i]));
  return (
    <div className="grid min-w-0 gap-1.5">
      {props.search ? (
        <div className="relative">
          <SearchIcon
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            aria-label={props.search}
            className="pl-8"
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={searchKeys}
            placeholder={props.search}
            type="search"
            value={query}
          />
        </div>
      ) : null}
      {shown.length ? (
        <div
          aria-invalid={props.error ? true : undefined}
          aria-labelledby={labelId}
          className={cn(
            'max-h-[19rem] min-w-0 overflow-y-auto rounded-lg border border-border bg-background',
            props.error && 'border-destructive',
          )}
          data-slot="picker-list"
          ref={listRef}
          role="radiogroup"
        >
          {sections.map((section, sectionIndex) => {
            const group = section.group ? declared.get(section.group) : undefined;
            const collapsible = Boolean(section.group && group?.collapsed !== undefined);
            const holdsPick = section.items.some((item) => item.value === props.value);
            const isOpen =
              !collapsible ||
              (opened[section.group!] ?? (filtering || holdsPick || !group?.collapsed));
            return (
              <div
                aria-label={section.group}
                className="border-t border-border first:border-t-0 [&>[data-slot=picker-row]:first-of-type]:border-t-0"
                key={section.group ?? `-${sectionIndex}`}
                role={section.group ? 'group' : 'presentation'}
              >
                {section.group ? (
                  collapsible ? (
                    <button
                      aria-expanded={isOpen}
                      className="flex min-h-[30px] w-full cursor-pointer items-center gap-1.5 bg-muted/70 px-2.5 py-1 text-left text-label font-semibold text-muted-foreground outline-none hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:ring-inset"
                      data-slot="picker-group-toggle"
                      onClick={() =>
                        setToggled({
                          key: filterKey,
                          open: { ...opened, [section.group!]: !isOpen },
                        })
                      }
                      type="button"
                    >
                      <ChevronRightIcon
                        aria-hidden="true"
                        className={cn(
                          'size-3.5 shrink-0 transition-transform',
                          isOpen && 'rotate-90',
                        )}
                      />
                      <span className="truncate">{section.group}</span>
                      <span className="tabular-nums">{section.items.length}</span>
                      {group?.note ? (
                        <span className="min-w-0 truncate font-normal">{group.note}</span>
                      ) : null}
                    </button>
                  ) : (
                    <div
                      aria-hidden="true"
                      className="flex h-[26px] items-center gap-2 bg-muted px-2.5 text-label font-semibold text-muted-foreground"
                    >
                      <span>{section.group}</span>
                      {group?.note ? (
                        <span className="min-w-0 truncate font-normal">{group.note}</span>
                      ) : null}
                    </div>
                  )
                ) : null}
                {isOpen
                  ? section.items.map((item) => (
                      <PickerRow
                        focusable={item.value === focusValue}
                        item={item}
                        key={item.value}
                        onKeyDown={rowKeys(order.get(item) ?? 0, item)}
                        onPick={() => pick(item.value)}
                        selected={item.value === props.value}
                      />
                    ))
                  : null}
              </div>
            );
          })}
        </div>
      ) : (
        <p
          className="rounded-lg border border-dashed border-border px-2.5 py-3 text-center text-menu text-muted-foreground"
          data-slot="picker-empty"
        >
          {query.trim()
            ? t`Nothing matches “${query.trim()}”.`
            : (props.empty ?? t`Nothing to choose from yet.`)}
        </p>
      )}
      {hidden.length ? (
        <button
          className="w-fit max-w-full truncate text-left text-label text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:underline focus-visible:outline-none"
          data-slot="picker-more"
          onClick={() => setExpanded(true)}
          type="button"
        >
          {t`${hidden.length} more: ${hidden.map((item) => item.title).join(', ')}`}
        </button>
      ) : null}
    </div>
  );
}

/** The title column's key: a space never appears in a producer's column id. */
const TITLE_COLUMN = ' title';
const ANY = '\u0000any';

function cellOf(item: Item, column: string): string {
  return column === TITLE_COLUMN ? item.title : (item.cells?.[column] ?? '');
}

function TableGroup({
  title,
  note,
  count,
  open,
  onToggle,
  children,
}: {
  title?: string;
  note?: string;
  count: number;
  open: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  if (!title) return <>{children}</>;
  return (
    <section aria-label={title} className="grid min-w-0 gap-1.5" data-slot="picker-group">
      <button
        aria-expanded={open}
        className="flex min-w-0 items-center gap-1.5 rounded-md py-0.5 text-left text-sm outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50"
        onClick={onToggle}
        type="button"
      >
        <ChevronRightIcon
          aria-hidden="true"
          className={cn(
            'size-4 shrink-0 text-muted-foreground transition-transform',
            open && 'rotate-90',
          )}
        />
        <span className="font-medium text-foreground">{title}</span>
        <span className="text-muted-foreground tabular-nums">{count}</span>
        {note ? <span className="min-w-0 truncate text-muted-foreground">{note}</span> : null}
      </button>
      {open ? children : null}
    </section>
  );
}

type PickerItem = z.infer<typeof pickerItem>;
type PickerColumn = z.infer<typeof pickerColumn>;
type PickerTrackKind = 'wide' | 'narrow' | 'medium';

const WRAPPING_COLUMN_IDS = new Set([
  'address',
  'host',
  'hostname',
  'endpoint',
  'url',
  'path',
  'description',
  'summary',
  'notes',
]);

function classifyTableColumn(column: PickerColumn, items: readonly PickerItem[]): PickerTrackKind {
  if (WRAPPING_COLUMN_IDS.has(column.id.toLowerCase())) return 'wide';
  let maxLen = 0;
  let hasSpaces = false;
  for (const item of items) {
    const raw = item.cells?.[column.id]?.trim() ?? '';
    if (raw.length > maxLen) maxLen = raw.length;
    if (raw.includes(' ')) hasSpaces = true;
  }
  if (maxLen > 24 || (hasSpaces && maxLen > 16)) return 'wide';
  if (maxLen <= 8) return 'narrow';
  return 'medium';
}

function narrowTrackRem(column: PickerColumn, items: readonly PickerItem[]): number {
  let maxChars = column.title.length;
  for (const item of items) {
    const len = (item.cells?.[column.id]?.trim() ?? '').length;
    if (len > maxChars) maxChars = len;
  }
  return Math.min(6.25, Math.max(4.25, Math.round((maxChars * 0.4 + 1.35) * 20) / 20));
}

function actionTrackRem(label: string): number {
  return Math.min(7, Math.max(4.75, Math.round((label.length * 0.48 + 1.85) * 20) / 20));
}

function PickerTable({
  props,
  labelId,
  pick,
}: {
  props: Props;
  labelId: string;
  pick: (value: string) => void;
}) {
  const [query, setQuery] = useRetainedState('query', '');
  const [sort, setSort] = useRetainedState<{ column: string; desc: boolean } | undefined>(
    'sort',
    undefined,
  );
  const [facets, setFacets] = useRetainedState<Record<string, string>>('facets', {});
  // Groups the person opened or closed, for the search and filters they were set under.
  const [toggled, setToggled] = useRetainedState<{ key: string; open: Record<string, boolean> }>(
    'groups',
    { key: '', open: {} },
  );
  const columns = useMemo(() => props.columns ?? [], [props.columns]);
  const facetColumns = useMemo(() => columns.filter((column) => column.filter), [columns]);
  const columnKinds = useMemo(
    () =>
      columns.map((column) => ({
        column,
        kind: classifyTableColumn(column, props.items),
      })),
    [columns, props.items],
  );
  const tableColumns = useMemo<ClioDataColumn[]>(
    () => [
      { key: TITLE_COLUMN, label: t`Name`, size: 120 },
      ...columnKinds.map(({ column, kind }) => ({
        key: column.id,
        label: column.title,
        size: kind === 'wide' ? 180 : kind === 'narrow' ? 80 : 110,
      })),
    ],
    [columnKinds],
  );
  const gridTemplateColumns = useMemo(() => {
    const tracks: string[] = [
      'minmax(0, 1.15fr)',
      ...columnKinds.map(({ column, kind }) => {
        if (kind === 'wide') return 'minmax(0, 2fr)';
        if (kind === 'narrow') return `${narrowTrackRem(column, props.items)}rem`;
        return 'minmax(0, 1.05fr)';
      }),
    ];
    if (props.rowActionLabel) {
      tracks.push(`${actionTrackRem(props.rowActionLabel)}rem`);
    }
    return tracks.join(' ');
  }, [columnKinds, props.items, props.rowActionLabel]);
  const filtering = Boolean(query.trim()) || Object.values(facets).some(Boolean);
  const filterKey = JSON.stringify([query.trim(), facets]);
  const opened = toggled.key === filterKey ? toggled.open : {};
  const found = useMemo(() => {
    const kept = props.items.filter(
      (item) =>
        matches(item, query) &&
        facetColumns.every(
          (column) => !facets[column.id] || cellOf(item, column.id) === facets[column.id],
        ),
    );
    if (!sort) return kept;
    const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
    const sorted = [...kept].sort((a, b) =>
      collator.compare(cellOf(a, sort.column), cellOf(b, sort.column)),
    );
    return sort.desc ? sorted.reverse() : sorted;
  }, [facetColumns, facets, props.items, query, sort]);
  const sections = grouped(found, props.groups);
  const declared = new Map((props.groups ?? []).map((group) => [group.title, group]));

  const searchKeys = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter' && found[0]) {
      event.preventDefault();
      pick(found[0].value);
    }
  };

  return (
    <div className="grid min-w-0 gap-2.5" aria-labelledby={labelId} role="group">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        {props.search ? (
          <div className="relative min-w-[12rem] flex-1">
            <SearchIcon
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-muted-foreground"
            />
            <Input
              aria-label={props.search}
              className="pl-8"
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={searchKeys}
              placeholder={props.search}
              type="search"
              value={query}
            />
          </div>
        ) : null}
        {facetColumns.map((column) => {
          const values = [
            ...new Set(props.items.map((item) => cellOf(item, column.id)).filter(Boolean)),
          ].sort((a, b) => a.localeCompare(b));
          return (
            <Select
              key={column.id}
              onValueChange={(value) =>
                setFacets((current) => ({ ...current, [column.id]: value === ANY ? '' : value }))
              }
              value={facets[column.id] || ANY}
            >
              <SelectTrigger aria-label={column.title} className="min-w-[8rem]" size="sm">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ANY}>{t`${ph({ title: column.title })}: all`}</SelectItem>
                {values.map((value) => (
                  <SelectItem key={value} value={value}>
                    {value}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          );
        })}
      </div>
      {sections.length ? (
        sections.map((section, sectionIndex) => {
          const group = section.group ? declared.get(section.group) : undefined;
          const holdsPick = section.items.some((item) => item.value === props.value);
          const open = opened[section.group ?? ''] ?? (filtering || holdsPick || !group?.collapsed);
          // A cell the producer left out has no value to show, which is not "Unavailable".
          const rows: ClioDataRow[] = section.items.map((item) => ({
            ...Object.fromEntries(columns.map((column) => [column.id, '—'])),
            ...item.cells,
            [TITLE_COLUMN]: item.title,
          }));
          const selected = section.items.findIndex((item) => item.value === props.value);
          return (
            <TableGroup
              count={section.items.length}
              key={section.group ?? `-${sectionIndex}`}
              note={group?.note}
              onToggle={() =>
                setToggled({
                  key: filterKey,
                  open: { ...opened, [section.group ?? '']: !open },
                })
              }
              open={open}
              title={section.group}
            >
              <div className="min-w-0" data-slot="picker-table">
                {props.rowActionLabel ? (
                  <div className="min-w-0 overflow-x-auto rounded-lg border border-border bg-background">
                    <table className="block w-full min-w-[30rem] text-left text-sm">
                      <thead className="block">
                        <tr
                          className="grid items-center border-b border-border bg-muted/40 text-xs font-medium text-muted-foreground"
                          style={{ gridTemplateColumns }}
                        >
                          <th className="min-w-0 py-2 pr-2 pl-3 font-medium">
                            <span className="block truncate">{t`Name`}</span>
                          </th>
                          {columnKinds.map(({ column }) => (
                            <th className="min-w-0 px-2 py-2 font-medium" key={column.id}>
                              <span className="block truncate">{column.title}</span>
                            </th>
                          ))}
                          <th className="min-w-0 py-2 pr-3 pl-1.5 text-right font-medium">
                            <span className="sr-only">{t`Action`}</span>
                          </th>
                        </tr>
                      </thead>
                      <tbody className="block divide-y divide-border/70">
                        {section.items.map((item) => {
                          const isSelected = item.value === props.value;
                          return (
                            <tr
                              className={cn(
                                'grid cursor-pointer items-center hover:bg-hover/60',
                                isSelected && 'bg-accent/50',
                              )}
                              key={item.value}
                              onClick={() => pick(item.value)}
                              style={{ gridTemplateColumns }}
                            >
                              <td className="min-w-0 py-2 pr-2 pl-3 font-medium text-foreground">
                                <span className="block truncate">{item.title}</span>
                              </td>
                              {columnKinds.map(({ column, kind }) => {
                                const text = item.cells?.[column.id] ?? '—';
                                return (
                                  <td
                                    className={cn(
                                      'min-w-0 px-2 py-2 text-muted-foreground',
                                      kind === 'wide' && 'break-words [overflow-wrap:anywhere]',
                                    )}
                                    key={column.id}
                                  >
                                    {kind === 'wide' ? (
                                      text
                                    ) : (
                                      <span className="block truncate">{text}</span>
                                    )}
                                  </td>
                                );
                              })}
                              <td className="min-w-0 py-2 pr-3 pl-1.5 text-right">
                                <Button
                                  className="cursor-pointer whitespace-nowrap"
                                  onClick={(event) => {
                                    event.stopPropagation();
                                    pick(item.value);
                                  }}
                                  size="xs"
                                  type="button"
                                  variant="outline"
                                >
                                  {props.rowActionLabel}
                                </Button>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : (
                  <ClioDataTable
                    columns={tableColumns}
                    label={section.group ?? props.label}
                    onInlineSortChange={setSort}
                    onRowClick={(_row, { index }) => {
                      const item = section.items[index];
                      if (item) pick(item.value);
                    }}
                    rows={rows}
                    inlineSort={sort}
                    selectedRows={selected >= 0 ? new Set([selected]) : new Set()}
                    showLabel={false}
                    showToolbar={false}
                  />
                )}
              </div>
            </TableGroup>
          );
        })
      ) : (
        <p
          className="rounded-lg border border-dashed border-border px-2.5 py-3 text-center text-sm text-muted-foreground"
          data-slot="picker-empty"
        >
          {filtering
            ? t`Nothing matches these filters.`
            : (props.empty ?? t`Nothing to choose from yet.`)}
        </p>
      )}
    </div>
  );
}

function PickerSelect({
  props,
  labelId,
  pick,
}: {
  props: Props;
  labelId: string;
  pick: (value: string) => void;
}) {
  const known = props.items.some((item) => item.value === props.value);
  return (
    <Select
      disabled={!props.items.length}
      onValueChange={pick}
      value={known ? String(props.value) : undefined}
    >
      <SelectTrigger
        aria-invalid={props.error ? true : undefined}
        aria-labelledby={labelId}
        className="w-full min-w-0 cursor-pointer hover:bg-hover/40"
      >
        <SelectValue
          placeholder={
            props.items.length ? props.label : (props.empty ?? t`Nothing to choose from yet.`)
          }
        />
      </SelectTrigger>
      <SelectContent>
        {grouped(props.items, props.groups).map((section, sectionIndex) => (
          <SelectGroup key={section.group ?? `-${sectionIndex}`}>
            {section.group ? <SelectLabel>{section.group}</SelectLabel> : null}
            {section.items.map((item) => (
              <SelectItem
                description={item.subtitle}
                key={item.value}
                meta={item.meta}
                value={item.value}
              >
                {item.title}
              </SelectItem>
            ))}
          </SelectGroup>
        ))}
      </SelectContent>
    </Select>
  );
}

export function ClioPicker({
  props,
  context,
}: {
  props: Props & { setValue?: (value: string) => void };
  context: RawActionContext & { componentModel: { properties: Record<string, unknown> } };
}) {
  const labelId = useId();
  const onPick = (context.componentModel.properties as { onPick?: unknown }).onPick;
  const pick = (value: string) => {
    props.setValue?.(value);
    if (onPick) void fireRawAction(context, onPick, { value });
  };
  return (
    <div
      className="grid min-w-0 gap-1.5"
      data-slot="picker"
      style={typeof props.weight === 'number' ? { flex: props.weight, minWidth: 0 } : undefined}
    >
      <div className="grid min-w-0 gap-0.5">
        <span className="text-sm leading-snug font-medium text-foreground" id={labelId}>
          {props.label}
        </span>
        {props.help ? (
          <p className="text-xs leading-snug text-pretty text-muted-foreground">{props.help}</p>
        ) : null}
      </div>
      {props.variant === 'select' ? (
        <PickerSelect labelId={labelId} pick={pick} props={props} />
      ) : props.variant === 'table' ? (
        <PickerTable labelId={labelId} pick={pick} props={props} />
      ) : (
        <PickerList labelId={labelId} pick={pick} props={props} />
      )}
      {props.error ? (
        <p className="text-sm text-pretty text-destructive" role="alert">
          {props.error}
        </p>
      ) : props.hint ? (
        <p className="text-xs text-pretty text-muted-foreground">{props.hint}</p>
      ) : null}
      {props.hiddenNote ? (
        <p className="text-xs text-pretty text-muted-foreground" data-slot="picker-hidden-note">
          {props.hiddenNote}
        </p>
      ) : null}
    </div>
  );
}

// oxlint-disable-next-line react/only-export-components
export const ClioPickerCatalogComponent = createComponentImplementation(
  { name: 'clio.picker.v1', schema: pickerSchema },
  ({ props, context }) => (
    <RetainViewState id={context.componentModel.id} owner={context.surfaceComponents}>
      <ClioPicker
        context={context as unknown as Parameters<typeof ClioPicker>[0]['context']}
        props={props as unknown as Parameters<typeof ClioPicker>[0]['props']}
      />
    </RetainViewState>
  ),
);
