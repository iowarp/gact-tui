import type { ScienceEntry } from '@clio/core/v3';
import { FileIcon, GitBranchIcon, LayersIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { hintProps } from '@clio/view-kit/react/hover-hint';
import { RemoveIcon } from '@clio/view-kit/react/icon-vocabulary';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { linkEntryText } from './science-entry-text';
import { humanizeToolName } from './science-log-explorer';
import { lineage, sourceFiles } from './science-log-model';
import type { ScienceCallLinks } from './science-log-sources';
import { OutcomeMark, StateTag } from './science-marks';
import {
  checkStateLabel,
  checkTone,
  claimsOf,
  linksOf,
  outcomeLabel,
  type CheckView,
  type ResultView,
  type StudyView,
} from './science-study-view';
import { t } from '@lingui/core/macro';

/** What How we know walks from: a claim of an answer, or a check. */
export type TraceStart =
  | { kind: 'claim'; answer: string; index: number }
  | { kind: 'check'; check: string }
  | { kind: 'run'; run: string };

export interface HowWeKnowProps {
  view: StudyView;
  start: TraceStart;
  links: ScienceCallLinks;
  onClose: () => void;
  onSelectEntry: (entryId: string) => void;
  onShowOnMap: (entryId: string) => void;
}

function runsBehind(view: StudyView, ids: readonly string[]): ResultView[] {
  const found = new Map<string, ResultView>();
  for (const id of ids) {
    const entry = view.byId.get(id);
    if (!entry) continue;
    const observations =
      entry.type === 'evidence'
        ? linksOf(entry, 'observation')
        : entry.type === 'experiment'
          ? view.results.filter((run) => run.experiment === id).map((run) => run.id)
          : [id];
    for (const observation of observations) {
      const run = view.resultById.get(observation);
      if (run) found.set(run.id, run);
    }
  }
  return [...found.values()];
}

function duration(from: string, to: string): string {
  const ms = new Date(to).getTime() - new Date(from).getTime();
  if (!Number.isFinite(ms) || ms < 0) return '';
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return t`${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  return t`${minutes} min ${rest} s`;
}

function Step({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-3 py-1.5" data-trace-step={label}>
      <span className="text-meta text-muted-foreground">{label}</span>
      <div className="min-w-0 text-ui leading-relaxed font-normal whitespace-normal [overflow-wrap:anywhere]">{children}</div>
    </div>
  );
}

function Joint({ children }: { children: string }) {
  return (
    <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-3">
      <span className="ml-10 h-5 border-l border-border" />
      <span className="text-xs text-muted-foreground">{children}</span>
    </div>
  );
}

/**
 * How we know: from a claim or a check to the measurement and its run, the check
 * it decided and that check's basis, the call that ran and the files it wrote; then
 * the other checks on the same result and the earlier runs of the same check.
 */
export function HowWeKnow({ view, start, links, onClose, onSelectEntry, onShowOnMap }: HowWeKnowProps) {
  let claim = '';
  let runs: ResultView[] = [];
  let check: CheckView | undefined;
  if (start.kind === 'claim') {
    const picked = claimsOf(view.byId.get(start.answer))[start.index];
    claim = picked?.text ?? '';
    runs = runsBehind(view, picked?.cites ?? []);
  } else if (start.kind === 'check') {
    check = view.checks.get(start.check);
    const chosen =
      (check?.citedResult && view.resultById.get(check.citedResult)) ||
      check?.outcomes
        .toReversed()
        .map((outcome) => view.resultById.get(outcome.observation))
        .find((run) => run?.outcome === 'pass') ||
      view.resultById.get(check?.outcomes.at(-1)?.observation ?? '');
    runs = chosen ? [chosen] : [];
  } else {
    const run = view.resultById.get(start.run);
    runs = run ? [run] : [];
  }
  const lead = runs.find((run) => run.outcome === 'pass') ?? runs[0];
  const decided = check ?? (lead?.check ? view.checks.get(lead.check) : undefined);
  const sameResult = lead
    ? view.results.filter(
        (run) => run.experiment === lead.experiment && run.check && run.check !== decided?.id,
      )
    : [];
  const earlier = decided
    ? decided.outcomes
        .map((outcome) => view.resultById.get(outcome.observation))
        .filter((run): run is ResultView => Boolean(run) && run?.id !== lead?.id)
    : [];

  return (
    <aside
      aria-label={t`How we know`}
      className="flex h-full min-h-0 min-w-0 flex-col bg-background"
      data-slot="science-how-we-know"
    >
      <header className="flex shrink-0 items-center gap-2 border-b border-border px-4 py-2">
        <GitBranchIcon aria-hidden="true" className="size-4 text-muted-foreground" />
        <h3 className="flex-1 text-sm font-semibold">{t`How we know`}</h3>
        {lead ? (
          <button
            className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium text-foreground hover:bg-hover"
            onClick={() => onShowOnMap(lead.id)}
            type="button"
          >
            <LayersIcon aria-hidden="true" className="size-3.5" />
            {t`Show on the map`}
          </button>
        ) : null}
        <IconButton
          icon={<RemoveIcon aria-hidden="true" />}
          label={t`Close How we know`}
          onClick={onClose}
        />
      </header>
      <div className="clio-scrollbar min-h-0 min-w-0 flex-1 overflow-auto px-4 py-3 [overflow-wrap:anywhere]">
        {claim ? (
          <>
            <Step label={t`Claim`}>{linkEntryText(claim, view, onSelectEntry)}</Step>
            <Joint>{t`rests on`}</Joint>
          </>
        ) : null}
        {decided && !claim && start.kind === 'check' ? (
          <>
            <CheckStep check={decided} onSelectEntry={onSelectEntry} view={view} />
            <Joint>{lead ? t`decided by` : t`no result has decided it yet`}</Joint>
          </>
        ) : null}
        {runs.length ? (
          runs.map((run) => (
            <RunSteps
              check={run.id === lead?.id && start.kind !== 'check' ? decided : undefined}
              key={run.id}
              links={links}
              onSelectEntry={onSelectEntry}
              run={run}
              view={view}
            />
          ))
        ) : claim ? (
          <p className="py-2 text-sm text-muted-foreground">
            {t`This claim cites no result. It cites: ${claimsOf(view.byId.get(start.kind === 'claim' ? start.answer : ''))[start.kind === 'claim' ? start.index : 0]?.cites.map((id) => view.nameOf(id)).join(', ') ?? ''}`}
          </p>
        ) : null}

        {sameResult.length ? (
          <section className="mt-4 border-t border-border pt-3" data-trace-section="also">
            <h4 className="mb-1 text-xs font-semibold text-muted-foreground">
              {t`Also tested this result`}
            </h4>
            {sameResult.map((run) => {
              const other = view.checks.get(run.check);
              return (
                <button
                  className="flex w-full items-center gap-2 rounded px-1 py-1 text-left text-sm hover:bg-hover"
                  key={run.id}
                  onClick={() => onSelectEntry(run.id)}
                  type="button"
                >
                  <OutcomeMark value={run.outcome} />
                  <span className="min-w-0 flex-1 text-ui font-normal whitespace-normal">{view.humanizeText(other?.statement ?? run.text)}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">{t`result ${run.number}`}</span>
                  <StateTag
                    label={outcomeLabel(run.outcome)}
                    tone={run.outcome === 'pass' ? 'good' : run.outcome === 'fail' ? 'bad' : 'warn'}
                  />
                </button>
              );
            })}
          </section>
        ) : null}

        {earlier.length ? (
          <section className="mt-4 border-t border-border pt-3" data-trace-section="earlier">
            <h4 className="mb-1 text-xs font-semibold text-muted-foreground">
              {t`Other results of the same check`}
            </h4>
            {earlier.map((run) => (
              <button
                className="flex w-full items-center gap-2 rounded px-1 py-1 text-left text-sm hover:bg-hover"
                key={run.id}
                onClick={() => onSelectEntry(run.id)}
                type="button"
              >
                <OutcomeMark value={run.outcome} />
                <span className="min-w-0 flex-1 text-ui font-normal whitespace-normal">{view.humanizeText(run.text)}</span>
                <span className="shrink-0 text-xs text-muted-foreground">{t`result ${run.number}`}</span>
                <StateTag
                  label={outcomeLabel(run.outcome)}
                  tone={run.outcome === 'pass' ? 'good' : run.outcome === 'fail' ? 'bad' : 'warn'}
                />
              </button>
            ))}
          </section>
        ) : null}
      </div>
    </aside>
  );
}

function CheckStep({
  check,
  onSelectEntry,
  view,
}: {
  check: CheckView;
  onSelectEntry: (entryId: string) => void;
  view: StudyView;
}) {
  return (
    <Step label={check.role === 'objective' ? t`Target` : t`Evidence`}>
      <div className="flex items-start gap-2">
        <button
          className="min-w-0 flex-1 text-left hover:underline"
          onClick={() => onSelectEntry(check.id)}
          type="button"
        >
          {view.humanizeText(check.statement)}
          <span className="ml-2 text-xs text-muted-foreground">{view.humanizeText(check.basis)}</span>
        </button>
        <StateTag label={checkStateLabel(check)} tone={checkTone(check.state)} />
      </div>
      <p className="mt-0.5 text-xs text-muted-foreground">{linkEntryText(t`Decided by: ${check.method}`, view, onSelectEntry)}</p>
    </Step>
  );
}

function RunSteps({
  run,
  check,
  view,
  links,
  onSelectEntry,
}: {
  run: ResultView;
  check?: CheckView;
  view: StudyView;
  links: ScienceCallLinks;
  onSelectEntry: (entryId: string) => void;
}) {
  const calls = lineage(run.entry);
  const files = sourceFiles(run.entry).filter((file) => file.direction === 'generated');
  const idea = view.ideas.get(run.idea);
  return (
    <div data-trace-run={run.id}>
      <Step label={t`Measured`}>
        <div className="flex items-start gap-2">
          <button
            className="min-w-0 flex-1 text-left hover:underline"
            onClick={() => onSelectEntry(run.id)}
            type="button"
          >
            {view.humanizeText(run.text)}
            <span className="ml-2 text-xs text-muted-foreground">
              {idea ? t`result ${run.number}, idea ${idea.number}` : t`result ${run.number}`}
            </span>
          </button>
          {run.outcome ? (
            <StateTag
              label={outcomeLabel(run.outcome)}
              tone={run.outcome === 'pass' ? 'good' : run.outcome === 'fail' ? 'bad' : 'warn'}
            />
          ) : null}
        </div>
        {run.outcomeField ? (
          <p className="mt-0.5 text-xs text-muted-foreground">
            {linkEntryText(t`Verdict read from the result's field ${run.outcomeField}`, view, onSelectEntry)}
          </p>
        ) : null}
      </Step>
      {check ? (
        <>
          <Joint>{t`which decided`}</Joint>
          <CheckStep check={check} onSelectEntry={onSelectEntry} view={view} />
        </>
      ) : null}
      <Joint>{t`produced by`}</Joint>
      <Step label={t`Call`}>
        {calls.length ? (
          calls.map((call) => <CallLine call={call} entry={run.entry} key={call.callId} links={links} />)
        ) : (
          <span className="text-muted-foreground">{t`No call is recorded for this result`}</span>
        )}
      </Step>
      <Joint>{t`which wrote`}</Joint>
      <Step label={t`Files`}>
        {files.length ? (
          <span className="flex flex-wrap gap-x-3 gap-y-1">
            {files.map((file) => {
              const href = links.fileHref?.({ artifactId: file.artifactId, path: file.path });
              const name = file.path.split('/').at(-1) || file.path;
              return href ? (
                <a
                  className="inline-flex items-center gap-1 text-primary hover:underline"
                  href={href}
                  key={`${file.callId}:${file.path}`}
                  {...hintProps(file.path)}
                >
                  <FileIcon aria-hidden="true" className="size-3.5" />
                  {name}
                </a>
              ) : (
                <span
                  className="inline-flex items-center gap-1"
                  key={`${file.callId}:${file.path}`}
                  {...hintProps(file.path)}
                >
                  <FileIcon aria-hidden="true" className="size-3.5 text-muted-foreground" />
                  {name}
                </span>
              );
            })}
          </span>
        ) : (
          <span className="text-muted-foreground">{t`The calls behind this result wrote no files`}</span>
        )}
      </Step>
    </div>
  );
}

function CallLine({
  call,
  entry,
  links,
}: {
  call: ReturnType<typeof lineage>[number];
  entry: ScienceEntry;
  links: ScienceCallLinks;
}) {
  const took = duration(call.startedAt, call.completedAt);
  const site = ['site', 'host', 'machine', 'cluster']
    .map((key) => call.args[key])
    .find((value): value is string => typeof value === 'string' && value.length > 0);
  const where = links.titles.get(call.session);
  const label = humanizeToolName(call.tool);
  return (
    <div className="flex flex-wrap items-baseline gap-x-2">
      {links.onViewCall ? (
        <button
          className="text-left hover:underline"
          onClick={() => links.onViewCall?.(call.session || entry.session || entry.branch, call.callId)}
          {...hintProps(t`Show this call in the conversation`)}
          type="button"
        >
          {label}
        </button>
      ) : (
        <span>{label}</span>
      )}
      <span className="text-xs text-muted-foreground">
        {[site, took, where].filter(Boolean).join(', ')}
      </span>
    </div>
  );
}
