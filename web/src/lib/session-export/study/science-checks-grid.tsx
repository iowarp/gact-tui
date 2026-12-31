import type { ScienceStop } from '@clio/core/v3';
import {
  ExternalLinkIcon,
  GitBranchIcon,
  MessageSquareIcon,
  OctagonIcon,
  UserCheckIcon,
} from 'lucide-react';
import { Fragment, useLayoutEffect, useRef, useState } from 'react';
import { formatLocale } from '@clio/view-kit/react/locale-format';
import { RemoveIcon } from '@clio/view-kit/react/icon-vocabulary';
import { hintProps } from '@clio/view-kit/react/hover-hint';
import { cn } from '@clio/view-kit/react/cn';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { linkEntryText } from './science-entry-text';
import { lineage } from './science-log-model';
import type { ScienceVerticalSpace } from './science-map-layout';
import { OutcomeMark, PaneResizeHandle, StateTag } from './science-marks';
import {
  answeredByText,
  checkStateLabel,
  checkTone,
  outcomeLabel,
  plainProse,
  stopReasonText,
  stopTitle,
  type CheckView,
  type ResultView,
  type StudyView,
} from './science-study-view';
import { t } from '@lingui/core/macro';

const NAMES_DEFAULT = 420;
const NAMES_MIN = 160;
const NAMES_MAX = 720;
const COLUMN = 40;

export interface ScienceChecksGridProps {
  view: StudyView;
  stops: readonly ScienceStop[];
  /** The selected cell's run. */
  selectedRun?: string;
  onSelectRun: (runId: string | undefined) => void;
  onSelectCheck: (checkId: string) => void;
  verticalSpace?: ScienceVerticalSpace;
}

interface Group {
  key: string;
  title: string;
  note: string;
  checks: CheckView[];
}

function groupsOf(view: StudyView): Group[] {
  const groups: Group[] = [];
  const nest = (standing: CheckView[], aside: CheckView[]) => [
    ...standing.flatMap((check) => [
      check,
      ...aside.filter((old) => old.supersededBy === check.id),
    ]),
    ...aside.filter((old) => !standing.some((check) => check.id === old.supersededBy)),
  ];
  for (const [index, question] of view.questions.toReversed().entries()) {
    const targets = nest(
      question.targets,
      question.setAside.filter((check) => check.role === 'objective'),
    );
    const evidence = nest(
      question.evidence,
      question.setAside.filter((check) => check.role === 'evidence'),
    );
    const met = question.targets.filter((check) => check.state === 'met').length;
    const total = question.targets.length;
    const passed = question.evidence.filter((check) => check.state === 'passed').length;
    const failed = question.evidence.filter((check) => check.state === 'failed').length;
    const name = view.humanizeText(question.statement);
    if (targets.length)
      groups.push({
        key: `t:${question.id}`,
        title: index === 0 ? t`Targets` : t`Targets of an earlier question: ${name}`,
        note: t`${met} of ${total} met`,
        checks: targets,
      });
    if (evidence.length)
      groups.push({
        key: `e:${question.id}`,
        title: index === 0 ? t`Evidence` : t`Evidence of an earlier question: ${name}`,
        note: t`${passed} passed, ${failed} failed`,
        checks: evidence,
      });
  }
  return groups;
}

/** Checks by runs: the names stay in place while the runs scroll sideways. */
export function ScienceChecksGrid({
  view,
  stops,
  selectedRun,
  onSelectRun,
  onSelectCheck,
  verticalSpace = 'normal',
}: ScienceChecksGridProps) {
  const [customNamesWidth, setCustomNamesWidth] = useState<number | undefined>(undefined);
  const [containerWidth, setContainerWidth] = useState(0);
  const scroller = useRef<HTMLDivElement>(null);
  const runs = view.results;
  const groups = groupsOf(view);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const syncWidth = () => setContainerWidth(el.clientWidth);
    syncWidth();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(syncWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const hasContainerWidth = containerWidth > 0;
  const maxNamesWidth = hasContainerWidth
    ? Math.min(NAMES_MAX, Math.max(140, containerWidth - Math.min(runs.length, 3) * COLUMN - 24))
    : NAMES_MAX;
  const autoNamesWidth = hasContainerWidth
    ? Math.min(580, Math.max(240, Math.floor(containerWidth * (runs.length <= 4 ? 0.62 : 0.48))))
    : NAMES_DEFAULT;
  const width = Math.min(customNamesWidth ?? autoNamesWidth, maxNamesWidth);

  // Open at the newest run once the container width has been measured.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [runs.length, hasContainerWidth]);
  const stopAt = (stop: ScienceStop): number => {
    let column = 0;
    for (const [index, run] of runs.entries()) if (run.entry.created_at <= stop.at) column = index;
    return column;
  };
  const stopsByColumn = new Map<number, ScienceStop[]>();
  for (const stop of stops) {
    const column = stopAt(stop);
    stopsByColumn.set(column, [...(stopsByColumn.get(column) ?? []), stop]);
  }
  const sticky = 'sticky left-0 z-10 flex shrink-0 items-center bg-background';
  const head = 'sticky top-0 z-20 bg-background';

  if (!groups.length)
    return (
      <p className="p-4 text-sm text-muted-foreground" data-slot="science-checks-empty">
        {t`This study has declared no checks yet.`}
      </p>
    );

  const namesCell = (children: React.ReactNode, className?: string) => (
    <div className={cn(sticky, className)} style={{ width: width + 8 }}>
      <div className="flex min-w-0 flex-1 items-center gap-2 px-4" style={{ width }}>
        {children}
      </div>
      <span className="h-full w-2 shrink-0 border-l border-border" />
    </div>
  );

  return (
    <div
      className="clio-scrollbar relative h-full min-h-0 overflow-auto"
      data-slot="science-checks-grid"
      ref={scroller}
    >
      <div className="relative" style={{ width: width + 8 + runs.length * COLUMN + 16 }}>
        <div className={cn('flex h-8', head)}>
          <div className={cn(sticky, 'z-30 h-8')} style={{ width: width + 8 }}>
            <span className="flex-1 px-4 text-xs text-muted-foreground">{t`Result`}</span>
            <PaneResizeHandle
              className="h-8"
              grows="right"
              label={t`Resize the check names`}
              max={maxNamesWidth}
              min={Math.min(NAMES_MIN, maxNamesWidth)}
              onReset={() => setCustomNamesWidth(undefined)}
              onResize={setCustomNamesWidth}
              orientation="vertical"
              size={width}
              slot="science-checks-resize"
            />
          </div>
          {runs.map((run) => (
            <button
              className="flex h-8 shrink-0 items-center justify-center font-mono text-xs text-muted-foreground tabular-nums hover:text-foreground"
              data-run-column={run.number}
              key={run.id}
              onClick={() => onSelectRun(run.id)}
              style={{ width: COLUMN }}
              {...hintProps(view.humanizeText(t`Result ${run.number}: ${run.text}`))}
              type="button"
            >
              {run.number}
            </button>
          ))}
        </div>
        <div className={cn('flex h-7', head, 'top-8')}>
          {namesCell(<span className="text-xs text-muted-foreground">{t`Idea`}</span>, 'h-7 z-30')}
          {runs.map((run) => (
            <span
              className="flex h-7 shrink-0 items-center justify-center font-mono text-xs text-muted-foreground tabular-nums"
              key={run.id}
              style={{ width: COLUMN }}
            >
              {view.ideas.get(run.idea)?.number ?? ''}
            </span>
          ))}
        </div>
        {stops.length ? (
          <div className="flex h-8" data-checks-stops>
            {namesCell(
              <span className="text-xs text-muted-foreground">{t`Stops and decisions`}</span>,
              'h-8',
            )}
            {runs.length
              ? runs.map((run, index) => (
                  <span
                    className="flex h-8 shrink-0 items-center justify-center"
                    key={run.id}
                    style={{ width: COLUMN }}
                  >
                    {(stopsByColumn.get(index) ?? []).map((stop) => (
                      <StopMark key={stop.id} stop={stop} />
                    ))}
                  </span>
                ))
              : stops.map((stop) => <StopMark key={stop.id} stop={stop} />)}
          </div>
        ) : null}
        {groups.map((group) => {
          const wrapRows = verticalSpace !== 'normal';
          const rowHeightCls =
            verticalSpace === 'full'
              ? 'min-h-11 py-2'
              : verticalSpace === 'tall'
                ? 'min-h-11 py-1.5'
                : 'min-h-9 py-1';
          return (
            <Fragment key={group.key}>
              <div className="flex min-h-9 py-1" data-checks-group={group.key}>
                {namesCell(
                  <>
                    <span
                      className={cn(
                        'text-xs font-semibold text-muted-foreground',
                        wrapRows ? 'break-words whitespace-normal' : 'line-clamp-2 leading-tight break-words whitespace-normal',
                      )}
                    >
                      {group.title}
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                      {group.note}
                    </span>
                  </>,
                  'min-h-9 items-end pb-1',
                )}
              </div>
              {group.checks.map((check) => (
                <div className="flex items-stretch" data-checks-row={check.id} key={check.id}>
                  {namesCell(
                    <>
                      <button
                        className={cn(
                          'min-w-0 flex-1 text-left text-ui leading-snug font-normal hover:underline',
                          verticalSpace === 'normal' && 'line-clamp-2 break-words whitespace-normal',
                          verticalSpace === 'tall' && 'line-clamp-3 break-words whitespace-normal',
                          verticalSpace === 'full' && 'break-words whitespace-normal',
                          check.state === 'replaced' && 'pl-5 text-muted-foreground',
                        )}
                        onClick={() => onSelectCheck(check.id)}
                        {...hintProps(view.humanizeText(plainProse(check.statement)))}
                        type="button"
                      >
                        {check.state === 'replaced'
                          ? t`Replaced: ${view.humanizeText(plainProse(check.statement))}`
                          : view.humanizeText(plainProse(check.statement))}
                      </button>
                      <StateTag label={checkStateLabel(check)} tone={checkTone(check.state)} />
                    </>,
                    rowHeightCls,
                  )}
                  {runs.map((run) => {
                    const hit = run.check === check.id;
                    const selected = hit && selectedRun === run.id;
                    return hit ? (
                      <button
                        aria-label={t`Result ${run.number}, ${outcomeLabel(run.outcome)}`}
                        aria-pressed={selected}
                        className={cn(
                          'flex min-h-9 shrink-0 self-stretch items-center justify-center rounded hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                          selected && 'bg-primary/15 ring-1 ring-primary',
                        )}
                        data-checks-cell={run.outcome}
                        data-run={run.id}
                        key={run.id}
                        onClick={() => onSelectRun(selected ? undefined : run.id)}
                        style={{ width: COLUMN }}
                        type="button"
                      >
                        <OutcomeMark value={run.outcome} />
                      </button>
                    ) : (
                      <span
                        aria-hidden="true"
                        className="flex min-h-9 shrink-0 self-stretch items-center justify-center"
                        key={run.id}
                        style={{ width: COLUMN }}
                      >
                        <span className="size-1 rounded-full bg-muted-foreground/30" />
                      </span>
                    );
                  })}
                </div>
              ))}
            </Fragment>
          );
        })}
      </div>
    </div>
  );
}

function StopMark({ stop }: { stop: ScienceStop }) {
  const decided = stop.kind === 'decision';
  const who = decided ? answeredByText(stop.answered_by) : '';
  const label = decided
    ? t`${stopTitle(stop)}, answered by ${who}`
    : t`${stopTitle(stop)}: ${stopReasonText(stop)}`;
  const Icon = decided ? UserCheckIcon : OctagonIcon;
  return (
    <span aria-label={label} className="text-warning" data-checks-stop={stop.reason} role="img" {...hintProps(label)}>
      <Icon aria-hidden="true" className="size-4" />
    </span>
  );
}

const DRAWER_DEFAULT = 260;

function when(timestamp: string): string {
  const time = new Date(timestamp);
  if (!timestamp || Number.isNaN(time.getTime())) return timestamp;
  return new Intl.DateTimeFormat(formatLocale(), { dateStyle: 'medium', timeStyle: 'short' }).format(time);
}

function took(from: string, to: string): string {
  const ms = new Date(to).getTime() - new Date(from).getTime();
  if (!Number.isFinite(ms) || ms < 0) return '';
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return t`${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return t`${minutes} min ${rest} s`;
}

export interface RunDrawerProps {
  run: ResultView;
  view: StudyView;
  titles: ReadonlyMap<string, string>;
  onClose: () => void;
  onOpenRun: (runId: string) => void;
  onSelectEntry?: (id: string) => void;
  onHowWeKnow: (runId: string) => void;
  onShowInConversation?: (runId: string) => void;
  onShowOnMap: (runId: string) => void;
}

/** The run behind a cell: the check, what decided it and where its verdict was read. */
export function RunDrawer({
  run,
  view,
  titles,
  onClose,
  onOpenRun,
  onSelectEntry = onOpenRun,
  onHowWeKnow,
  onShowInConversation,
  onShowOnMap,
}: RunDrawerProps) {
  const [height, setHeight] = useState(DRAWER_DEFAULT);
  const check = view.checks.get(run.check);
  const idea = view.ideas.get(run.idea);
  const experiment = view.byId.get(run.experiment);
  const calls = lineage(run.entry);
  const first = calls[0];
  const last = calls.at(-1);
  const duration = first && last ? took(first.startedAt, last.completedAt) : '';
  const before = check ? check.entry.created_at <= (first?.startedAt || run.entry.created_at) : false;
  const others = check
    ? check.outcomes
        .map((outcome) => view.resultById.get(outcome.observation))
        .filter((other): other is ResultView => Boolean(other) && other?.id !== run.id)
    : [];
  const rows: [string, React.ReactNode][] = [];
  if (check)
    rows.push([check.role === 'objective' ? t`Target` : t`Evidence`, check.statement]);
  rows.push([t`Measured`, run.text]);
  if (check) rows.push([t`Decided by`, check.method]);
  if (run.outcomeField) rows.push([t`Verdict read from`, t`the result's field ${run.outcomeField}`]);
  if (check)
    rows.push([
      t`Check written`,
      [
        before ? t`before the calls behind this result began` : t`after the calls behind this result had begun`,
        check.approvedInPlan ? t`in the approved plan` : t`not in the approved plan`,
      ].join(', '),
    ]);
  if (idea) rows.push([t`Idea`, `${idea.number}, ${idea.claim}`]);
  if (experiment)
    rows.push([
      t`Method`,
      typeof experiment.fields['method'] === 'string' ? experiment.fields['method'] : '',
    ]);
  if (others.length)
    rows.push([
      t`Other results`,
      others
        .map((other) => t`Result ${other.number}, ${outcomeLabel(other.outcome).toLowerCase()}`)
        .join('; '),
    ]);
  const branch = titles.get(run.entry.branch) ?? '';
  rows.push([
    t`Written`,
    [when(run.entry.created_at), branch ? t`by ${branch}` : '', duration ? t`its calls took ${duration}` : '']
      .filter(Boolean)
      .join(', '),
  ]);
  const action =
    'inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-sm font-medium hover:bg-hover';
  return (
    <section
      aria-label={t`Result ${run.number}`}
      className="flex shrink-0 flex-col bg-background"
      data-slot="science-run-drawer"
      style={{ height, maxHeight: '75%' }}
    >
      <PaneResizeHandle
        grows="up"
        label={t`Resize the result details`}
        max={640}
        min={140}
        onReset={() => setHeight(DRAWER_DEFAULT)}
        onResize={setHeight}
        orientation="horizontal"
        size={height}
        slot="science-detail-resize"
      />
      <div className="clio-scrollbar min-h-0 min-w-0 flex-1 overflow-auto px-4 py-3" key={run.id}>
        <div className="flex items-center gap-3">
          <h3 className="min-w-0 flex-1 text-h3 font-semibold">
            {t`Result ${run.number}`}
          </h3>
          {run.outcome ? (
            <StateTag
              label={outcomeLabel(run.outcome)}
              tone={run.outcome === 'pass' ? 'good' : run.outcome === 'fail' ? 'bad' : 'warn'}
            />
          ) : null}
          <IconButton icon={<RemoveIcon aria-hidden="true" />} label={t`Close`} onClick={onClose} />
        </div>
        <dl className="mt-2 grid grid-cols-[min(30%,120px)_minmax(0,1fr)] gap-x-3 gap-y-1.5 text-ui leading-relaxed font-normal">
          {rows.map(([label, value]) => (
            <Fragment key={label}>
              <dt className="text-meta text-muted-foreground">{label}</dt>
              <dd className="min-w-0 whitespace-normal [overflow-wrap:anywhere]" data-run-fact={label}>
                {typeof value === 'string' ? linkEntryText(value, view, onSelectEntry) : value}
              </dd>
            </Fragment>
          ))}
        </dl>
        <div className="mt-3 flex flex-wrap items-center gap-1">
          <button className={cn(action, 'border border-border')} onClick={() => onOpenRun(run.id)} type="button">
            <ExternalLinkIcon aria-hidden="true" className="size-4" />
            {t`Open result`}
          </button>
          <button className={action} onClick={() => onHowWeKnow(run.id)} type="button">
            <GitBranchIcon aria-hidden="true" className="size-4" />
            {t`How we know`}
          </button>
          {onShowInConversation ? (
            <button className={action} onClick={() => onShowInConversation(run.id)} type="button">
              <MessageSquareIcon aria-hidden="true" className="size-4" />
              {t`Show in conversation`}
            </button>
          ) : null}
          <button className={action} onClick={() => onShowOnMap(run.id)} type="button">
            {t`Show on the map`}
          </button>
        </div>
      </div>
    </section>
  );
}
