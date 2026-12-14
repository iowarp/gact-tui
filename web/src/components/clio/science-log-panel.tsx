import type { ScienceBranch, ScienceEntry } from '@clio/core/v3';
import { ChevronRightIcon, GitBranchIcon, ListIcon, MessageSquareTextIcon } from 'lucide-react';
import { Fragment, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { CloseIcon } from '@/lib/icon-vocabulary';
import { cn } from '@/lib/utils';
import { EntryKindIcon, ScienceStatus } from './science-log-icons';
import {
  ENTRY_TYPE_LABELS,
  derivedFrom,
  entryHoverHint,
  entryReference,
  entryState,
  entrySummary,
  fromCalls,
  isStaleRunningExperiment,
  lineage,
  measurements,
  outgoing,
  scienceEntryDomId,
  sourceFiles,
  type EntryEdge,
} from './science-log-model';
import { humanizeToolName, summarizeCallAction } from './science-log-explorer';
import {
  AnalysisCall,
  ObservationSources,
  type ScienceCallLinks,
  type ScienceFileReference,
} from './science-log-sources';
import { formatLocale } from '@/lib/locale-format';
import { t, ph } from '@lingui/core/macro';

export interface ScienceLogListProps {
  /** The entries the log shows, in the order they were written. */
  entries: readonly ScienceEntry[];
  /** Every entry of the study, to name a link's target in another branch. */
  byId: ReadonlyMap<string, ScienceEntry>;
  /** Branch titles by session id. */
  titles: ReadonlyMap<string, string>;
  backlinks: ReadonlyMap<string, EntryEdge[]>;
  /** The entry whose details are open below its row. */
  selectedEntry?: string;
  /** Pick a row: open its details, or close them when it is already open. */
  onPickEntry: (entryId: string) => void;
  /** Follow a citation to another entry, bringing it into view. */
  onSelectEntry: (entryId: string) => void;
  /** Scroll the transcript to a call an entry cites (a source or an analysis). */
  onViewCall?: (sessionId: string, callId: string) => void;
  /** A link to a cited file, when this surface carries it. */
  fileHref?: (file: ScienceFileReference) => string | undefined;
}

/**
 * The log as a flush list: each entry's kind, its key field and its state in
 * a fixed column. The selected entry opens below its row with its facts and
 * citations as aligned label and value rows.
 */
export function ScienceLogList({
  entries,
  byId,
  titles,
  backlinks,
  selectedEntry,
  onPickEntry,
  onSelectEntry,
  onViewCall,
  fileHref,
}: ScienceLogListProps) {
  const links: ScienceCallLinks = { onViewCall, fileHref, titles };
  return (
    // One grid for the whole log: the state column is as wide as the widest state, so every
    // title takes the rest and the states line up. The first track holds the row's inset
    // (6px margin, 8px padding) and its 14px icon: a subgrid's edge spacing comes out of it.
    <ol
      aria-label={t`Science log entries`}
      className="grid min-w-0 grid-cols-[28px_minmax(0,1fr)_max-content] gap-x-2.5 py-1"
    >
      {entries.map((entry) => {
        const selected = entry.id === selectedEntry;
        const name = t`${ph({ type: ENTRY_TYPE_LABELS[entry.type] })}: ${ph({ summary: entrySummary(entry) || entry.id })}`;
        const state = entryState(entry);
        return (
          <li
            aria-label={name}
            className="col-span-3 grid min-w-0 scroll-mt-2 grid-cols-subgrid outline-none"
            data-focused={selected || undefined}
            id={scienceEntryDomId(entry.id)}
            key={entry.id}
            tabIndex={-1}
          >
            <button
              aria-expanded={selected}
              aria-label={`${name}, ${state.label}`}
              className={cn(
                'col-span-3 mx-1.5 grid h-8 min-w-0 cursor-pointer grid-cols-subgrid items-center rounded-md px-2 text-left text-menu outline-none hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
                selected && 'bg-accent text-accent-foreground hover:bg-accent',
              )}
              data-entry-row=""
              onClick={() => onPickEntry(entry.id)}
              type="button"
            >
              <EntryKindIcon
                className={selected ? 'text-accent-foreground' : 'text-muted-foreground'}
                type={entry.type}
              />
              <span className="min-w-0 truncate" data-hint={entryHoverHint(entry)}>
                {entrySummary(entry) || ENTRY_TYPE_LABELS[entry.type]}
              </span>
              <ScienceStatus
                className={
                  selected && state.tone !== 'supported' && state.tone !== 'refuted'
                    ? 'text-accent-foreground'
                    : undefined
                }
                state={state}
              />
            </button>
            {selected ? (
              <ScienceEntryDetail
                backlinks={backlinks.get(entry.id) ?? []}
                byId={byId}
                className="col-span-3 mt-0.5 mr-3 mb-1.5 ml-[34px] border-l pl-3"
                entry={entry}
                links={links}
                onSelectEntry={onSelectEntry}
                titles={titles}
              />
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

type Row = [label: string, value: ReactNode];

export interface ScienceEntryDetailProps {
  entry: ScienceEntry;
  byId: ReadonlyMap<string, ScienceEntry>;
  titles: ReadonlyMap<string, string>;
  backlinks: readonly EntryEdge[];
  links: ScienceCallLinks;
  onSelectEntry: (entryId: string) => void;
  className?: string;
}

/**
 * The shared full-detail view for any science-log entry: its complete primary text,
 * every typed field without truncation, clickable call/entry links, and secondary
 * provenance under More.
 */
export function ScienceEntryDetail({
  entry,
  byId,
  titles,
  backlinks,
  links,
  onSelectEntry,
  className,
}: ScienceEntryDetailProps) {
  const reference = (id: string) => {
    const target = byId.get(id);
    const elsewhere = target && target.branch !== entry.branch;
    const text = entryReference(target, id);
    const fullText = target ? entryHoverHint(target) : text;
    const branch = elsewhere ? ` (in ${titles.get(target.branch) || target.branch})` : '';
    return (
      <button
        className="min-w-0 cursor-pointer break-words text-left text-primary underline decoration-primary/40 underline-offset-2 hover:decoration-primary"
        key={id}
        onClick={() => onSelectEntry(id)}
        data-hint={`${fullText}${branch}`}
        type="button"
      >
        {text}
        {branch ? <span className="text-muted-foreground">{branch}</span> : null}
      </button>
    );
  };
  // A conclusion's citations sit on its claims; an observation's derivations under Derived from.
  const linked = outgoing(entry).filter(
    (edge) =>
      !(entry.type === 'conclusion' && edge.relation === 'cites') &&
      edge.relation !== 'derived from',
  );
  const rows: Row[] = [...typeRows(entry, links, reference)];
  if (entry.status_stale) {
    rows.push([
      t`Run status`,
      entry.status_stale_reason || t`Last marked running, but no job is currently active in this branch.`,
    ]);
  }
  if (entry.status_reason) rows.push([t`Why`, entry.status_reason]);
  if (linked.length) rows.push([t`Based on`, edgeList(linked, (edge) => edge.to, reference)]);
  // Secondary provenance waits behind one quiet disclosure.
  const more: Row[] = [];
  if (backlinks.length)
    more.push([t`Used by`, edgeList(backlinks, (edge) => edge.from, reference)]);
  if (entry.created_at)
    more.push([
      t`Recorded`,
      <time dateTime={entry.created_at} key="time">
        {formatTime(entry.created_at)}
      </time>,
    ]);
  const sources = entry.type === 'observation' && lineage(entry).length > 0;
  return (
    <div
      className={cn('@container/entry-detail min-w-0', className)}
      data-slot="science-entry-detail"
    >
      <FactGrid label={t`Details of ${ph({ type: ENTRY_TYPE_LABELS[entry.type] })}`} rows={rows} />
      {more.length || sources ? (
        <details className="group/more mt-1.5 min-w-0 text-xs" data-slot="science-entry-more">
          <summary className="flex w-fit cursor-pointer list-none items-center gap-1 leading-[1.375rem] text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
            <ChevronRightIcon
              aria-hidden
              className="size-3 motion-safe:transition-transform group-open/more:rotate-90"
            />
            {t`Provenance & connections`}
          </summary>
          {more.length ? (
            <FactGrid
              label={t`More about ${ph({ type: ENTRY_TYPE_LABELS[entry.type] })}`}
              rows={more}
            />
          ) : null}
          {sources ? <ObservationSources entry={entry} links={links} /> : null}
        </details>
      ) : null}
    </div>
  );
}

export interface ScienceEntryDetailPanelProps extends Omit<ScienceEntryDetailProps, 'className'> {
  branches?: readonly ScienceBranch[];
  onClose: () => void;
  onShowInLog?: () => void;
  onTraceThread?: (entryId: string) => void;
  onViewInTranscript?: (entry: ScienceEntry) => void;
}

/**
 * Resizable detail drawer used alongside the Lineage graph when an entry is selected,
 * rendering the same shared `ScienceEntryDetail` with a draggable top resize grip.
 */
export function ScienceEntryDetailPanel({
  entry,
  branches,
  byId,
  titles,
  backlinks,
  links,
  onSelectEntry,
  onClose,
  onShowInLog,
  onTraceThread,
  onViewInTranscript,
}: ScienceEntryDetailPanelProps) {
  const state = entryState(entry, branches);
  const stale = isStaleRunningExperiment(entry, branches);
  const [heightPx, setHeightPx] = useState(240);
  const dragRef = useRef<{ y: number; h: number } | null>(null);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = { y: event.clientY, h: heightPx };
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    const next = Math.max(140, Math.min(520, dragRef.current.h + (dragRef.current.y - event.clientY)));
    setHeightPx(next);
  };
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  return (
    <section
      aria-label={t`Details of ${ph({ type: ENTRY_TYPE_LABELS[entry.type] })}`}
      className="flex shrink-0 flex-col border-t bg-background"
      data-slot="science-entry-detail-panel"
      style={{ height: `${heightPx}px`, maxHeight: '70%' }}
    >
      <div
        aria-label={t`Resize detail drawer`}
        aria-orientation="horizontal"
        className="group/drawer-resize flex h-3 shrink-0 cursor-row-resize touch-none items-center justify-center border-b border-border/50 bg-muted/20 hover:bg-primary/10"
        data-slot="science-detail-resize"
        onDoubleClick={() => setHeightPx(240)}
        onPointerCancel={onPointerUp}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        role="separator"
        tabIndex={0}
      >
        <span className="h-1 w-9 rounded-full bg-border transition-colors group-hover/drawer-resize:bg-primary/70" />
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2.5 sm:px-4">
        <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <EntryKindIcon className="text-muted-foreground" type={entry.type} />
            <span className="text-label font-semibold text-foreground">
              {ENTRY_TYPE_LABELS[entry.type]}
            </span>
            <ScienceStatus state={state} />
            {stale ? (
              <span className="text-caption text-muted-foreground">
                {t`(no job currently active)`}
              </span>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-1">
            {onTraceThread ? (
              <button
                className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-caption text-primary hover:bg-primary/10 focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => onTraceThread(entry.id)}
                type="button"
              >
                <GitBranchIcon aria-hidden="true" className="size-3" />
                {t`Trace thread`}
              </button>
            ) : null}
            {onShowInLog ? (
              <button
                className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-caption text-muted-foreground hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                onClick={onShowInLog}
                type="button"
              >
                <ListIcon aria-hidden="true" className="size-3" />
                {t`Show in Explore`}
              </button>
            ) : null}
            {entry.invocation && onViewInTranscript ? (
              <button
                className="inline-flex cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-caption text-muted-foreground hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                onClick={() => onViewInTranscript(entry)}
                type="button"
              >
                <MessageSquareTextIcon aria-hidden="true" className="size-3" />
                {t`Show in conversation`}
              </button>
            ) : null}
            <button
              aria-label={t`Close details`}
              className="inline-flex size-6 cursor-pointer items-center justify-center rounded text-muted-foreground hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              data-hint={t`Close details`}
              onClick={onClose}
              type="button"
            >
              <CloseIcon aria-hidden="true" className="size-3.5" />
            </button>
          </div>
        </div>
        {entry.type === 'observation' && typeof entry.fields.result === 'string' && entry.fields.result.trim() ? null : (
          <p className="mb-2 text-body leading-snug font-medium break-words whitespace-pre-wrap text-foreground">
            {entrySummary(entry)}
          </p>
        )}
        <ScienceEntryDetail
          backlinks={backlinks}
          byId={byId}
          entry={entry}
          links={links}
          onSelectEntry={onSelectEntry}
          titles={titles}
        />
      </div>
    </section>
  );
}

function FactGrid({ label, rows }: { label: string; rows: readonly Row[] }) {
  if (!rows.length) return null;
  return (
    <dl
      aria-label={label}
      className="grid min-w-0 grid-cols-1 gap-x-3 gap-y-1 py-0.5 text-xs leading-[1.375rem] font-normal @[340px]/entry-detail:grid-cols-[minmax(84px,120px)_minmax(0,1fr)]"
    >
      {rows.map(([name, value]) => (
        <Fragment key={name}>
          <dt className="break-words text-muted-foreground">{name}</dt>
          <dd className="min-w-0 text-foreground/90">
            {typeof value === 'string' ? (
              <span className="block break-words whitespace-pre-wrap">{value}</span>
            ) : (
              value
            )}
          </dd>
        </Fragment>
      ))}
    </dl>
  );
}

function edgeList(
  edges: readonly EntryEdge[],
  target: (edge: EntryEdge) => string,
  reference: (id: string) => ReactNode,
) {
  return (
    <ul className="grid min-w-0 gap-0.5">
      {edges.map((edge, index) => (
        <li className="flex min-w-0 flex-wrap items-baseline gap-x-1.5" key={index}>
          <span className="shrink-0 text-muted-foreground">
            {edge.relation.replaceAll('_', ' ')}
          </span>
          {reference(target(edge))}
        </li>
      ))}
    </ul>
  );
}

function field(entry: ScienceEntry, name: string): string {
  const value = entry.fields[name];
  if (value === undefined || value === null || value === '') return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'object' && !Array.isArray(value)) {
    const pairs = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined && v !== null && v !== '')
      .map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : String(v)}`);
    if (pairs.length) return pairs.join(', ');
  }
  return JSON.stringify(value);
}

function facts(entry: ScienceEntry, pairs: [string, string][]): Row[] {
  return pairs.flatMap(([label, name]) => {
    const value = field(entry, name);
    return value ? [[label, value] as Row] : [];
  });
}

/** Every entry's full primary text and typed facts. */
function typeRows(
  entry: ScienceEntry,
  links: ScienceCallLinks,
  reference: (id: string) => ReactNode,
): Row[] {
  switch (entry.type) {
    case 'question': {
      const rows = facts(entry, [
        [t`Statement`, 'statement'],
        [t`Scope`, 'scope'],
      ]);
      const amount = budget(entry.fields['budget']);
      return amount ? [...rows, [t`Budget`, amount]] : rows;
    }
    case 'hypothesis':
      return facts(entry, [
        [t`Claim`, 'claim'],
        [t`Would be disproved if`, 'refuting_prediction'],
        [t`Formula`, 'formula'],
      ]);
    case 'experiment':
      return facts(entry, [
        [t`How it was run`, 'method'],
        [t`Sample size`, 'sample_size'],
      ]);
    case 'observation': {
      const rows: Row[] = [
        ...facts(entry, [[t`Finding`, 'result']]),
        ...measurementRows(entry),
      ];
      const calls = observationCallItems(entry, links);
      if (calls.length) {
        rows.push([
          t`Produced by`,
          <ul className="grid min-w-0 gap-0.5" key="from-calls">
            {calls.map((item) => (
              <li className="min-w-0" key={item.key}>
                {item.node}
              </li>
            ))}
          </ul>,
        ]);
      }
      const derived = derivedFrom(entry);
      if (derived.length) {
        rows.push([
          t`Derived from`,
          <ul className="grid min-w-0 gap-0.5" key="derived-from">
            {derived.map((id) => (
              <li className="min-w-0" key={id}>
                {reference(id)}
              </li>
            ))}
          </ul>,
        ]);
      }
      rows.push(...facts(entry, [[t`Cost`, 'cost']]));
      return rows;
    }
    case 'evidence': {
      const rows = facts(entry, [
        [t`Interpretation`, 'interpretation'],
        [t`Strength`, 'strength'],
        [t`Seed`, 'seed'],
      ]);
      const call = field(entry, 'analysis_call');
      return call
        ? [
            ...rows,
            [
              t`Analysis`,
              <AnalysisCall
                key="analysis"
                links={links}
                reference={call}
                session={entry.session || entry.branch}
              />,
            ],
          ]
        : rows;
    }
    case 'reframe':
      return facts(entry, [[t`Rationale`, 'rationale']]);
    case 'conflict':
      return facts(entry, [[t`Description`, 'description']]);
    case 'conclusion':
      return [
        [
          t`Claims`,
          <ConclusionClaims entry={entry} key="claims" links={links} reference={reference} />,
        ],
        ...facts(entry, [
          [t`Confidence`, 'confidence'],
          [t`Caveats`, 'caveats'],
          [t`Relation`, 'relation'],
        ]),
      ];
    case 'view':
      return facts(entry, [
        [t`Title`, 'title'],
        [t`Purpose`, 'purpose'],
      ]);
    default: {
      const summary = entrySummary(entry);
      return summary ? [[t`Summary`, summary]] : [];
    }
  }
}

/** One measurement as Metric, Value, Conditions and Source rows; several as a scrollable table. */
function measurementRows(entry: ScienceEntry): Row[] {
  const rows = measurements(entry);
  if (!rows.length) return [];
  if (rows.length === 1) {
    const [row] = rows;
    const value = [row!.value, row!.unit].filter(Boolean).join(' ');
    return [
      [t`Metric`, row!.metric],
      [
        t`Value`,
        <span className="tabular-nums" key="value">
          {value}
        </span>,
      ],
      ...(row!.conditions ? [[t`Conditions`, row!.conditions] as Row] : []),
      ...(row!.source ? [[t`Source`, row!.source] as Row] : []),
    ];
  }
  const showConditions = rows.some((row) => row.conditions);
  const showSource = rows.some((row) => row.source);
  return [
    [
      t`Measurements`,
      <div className="min-w-0 overflow-x-auto" key="measurements">
        <table className="w-full min-w-0 border-collapse">
          <thead>
            <tr className="text-left text-muted-foreground">
              <th className="pr-3 font-normal" scope="col">
                {t`Metric`}
              </th>
              <th className="pr-3 text-right font-normal" scope="col">
                {t`Value`}
              </th>
              {showConditions ? (
                <th className="pr-3 font-normal" scope="col">
                  {t`Conditions`}
                </th>
              ) : null}
              {showSource ? (
                <th className="font-normal" scope="col">
                  {t`Source`}
                </th>
              ) : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => (
              <tr key={index}>
                <td className="pr-3 align-top break-words">{row.metric}</td>
                <td className="pr-3 text-right align-top whitespace-nowrap tabular-nums">
                  {[row.value, row.unit].filter(Boolean).join(' ')}
                </td>
                {showConditions ? (
                  <td className="pr-3 align-top break-words text-muted-foreground">
                    {row.conditions}
                  </td>
                ) : null}
                {showSource ? (
                  <td className="align-top break-words text-muted-foreground">{row.source}</td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
      </div>,
    ],
  ];
}

type CallLinkItem = { key: string; label: string; node: ReactNode };

/** Every recorded call behind an observation: `from_calls` merged with `lineage` runs. */
function observationCallItems(entry: ScienceEntry, links: ScienceCallLinks): CallLinkItem[] {
  const scripts = new Map(
    sourceFiles(entry)
      .filter((file) => file.direction === 'script' && file.callId)
      .map((file) => [file.callId, file.path]),
  );
  const lineageById = new Map(
    lineage(entry)
      .filter((row) => row.callId)
      .map((row) => [row.callId, row]),
  );
  const ordered: { callId: string; session: string; label: string }[] = [];
  const seen = new Set<string>();
  const add = (callId: string, session: string) => {
    if (!callId || seen.has(callId)) return;
    seen.add(callId);
    const lin = lineageById.get(callId);
    const script = scripts.get(callId);
    let label: string;
    if (lin) {
      const summary = summarizeCallAction(lin);
      const scriptName = script ? basename(script) : summary.detail;
      label = scriptName ? `${summary.label} (${scriptName})` : summary.label;
    } else if (script) {
      label = `${humanizeToolName('run_python')} (${basename(script)})`;
    } else {
      label = t`Recorded step`;
    }
    ordered.push({ callId, session: lin?.session || session, label });
  };
  for (const call of fromCalls(entry)) add(call.callId, call.session);
  for (const row of lineage(entry)) add(row.callId, row.session);
  return ordered.map((item, index): CallLinkItem => {
    const key = `${item.callId}:${index}`;
    const hint = item.label === item.callId ? item.callId : `${item.label} (${item.callId})`;
    const node =
      links.onViewCall && item.session ? (
        <button
          aria-label={t`${ph({ label: item.label })}: view call ${ph({ callId: item.callId })} in transcript`}
          className="min-w-0 cursor-pointer break-words text-left text-primary underline decoration-primary/40 underline-offset-2 hover:decoration-primary"
          data-hint={hint}
          onClick={() => links.onViewCall!(item.session, item.callId)}
          type="button"
        >
          {item.label}
        </button>
      ) : (
        <span className="min-w-0 break-words font-mono" data-hint={hint}>
          {item.label}
        </span>
      );
    return { key, label: item.label, node };
  });
}

function ConclusionClaims({
  entry,
  links,
  reference,
}: {
  entry: ScienceEntry;
  links: ScienceCallLinks;
  reference: (id: string) => ReactNode;
}) {
  const claims = Array.isArray(entry.fields['claims']) ? entry.fields['claims'] : [];
  return (
    <ol className="grid min-w-0 list-decimal gap-1 pl-4">
      {claims.map((raw, index) => {
        const claim = (raw ?? {}) as Record<string, unknown>;
        const cites = Array.isArray(claim['cites'])
          ? claim['cites'].filter((id): id is string => typeof id === 'string')
          : [];
        return (
          <li className="min-w-0" key={index}>
            <p>{String(claim['text'] ?? '')}</p>
            {cites.length ? (
              <p className="flex min-w-0 flex-wrap gap-x-2">
                <span className="text-muted-foreground">{t`Cites`}</span>
                {cites.map((id) => reference(id))}
              </p>
            ) : null}
            {typeof claim['analysis_call'] === 'string' && claim['analysis_call'] ? (
              <AnalysisCall
                links={links}
                reference={claim['analysis_call']}
                session={entry.session || entry.branch}
              />
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

function basename(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).at(-1) || path;
}

function budget(value: unknown): string {
  if (!value || typeof value !== 'object') return typeof value === 'string' ? value : '';
  const row = value as Record<string, unknown>;
  return [row['amount'], row['unit']].filter((part) => part !== undefined && part !== '').join(' ');
}

function formatTime(timestamp: string): string {
  const time = new Date(timestamp);
  if (Number.isNaN(time.getTime())) return timestamp;
  return new Intl.DateTimeFormat(formatLocale(), {
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(time);
}
