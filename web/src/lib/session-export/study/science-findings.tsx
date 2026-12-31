import type { ScienceBuildsOn, ScienceStop, ScienceStudy, ScienceWaitingQuestion } from '@clio/core/v3';
import {
  AlertTriangleIcon,
  BanIcon,
  CheckIcon,
  ChevronDownIcon,
  ChevronRightIcon,
  CircleDashedIcon,
  ClockIcon,
  GitBranchIcon,
  MessageCircleQuestionIcon,
  OctagonIcon,
  Replace as ReplaceIcon,
  ShieldCheckIcon,
  UserCheckIcon,
} from 'lucide-react';
import { RemoveIcon as FailedIcon } from '@clio/view-kit/react/icon-vocabulary';
import { useState, type ReactNode } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@clio/view-kit/react/tooltip';
import { hintProps } from '@clio/view-kit/react/hover-hint';
import { formatList } from '@clio/view-kit/react/locale-format';
import { cn } from '@clio/view-kit/react/cn';
import { linkEntryText } from './science-entry-text';
import type { TraceStart } from './science-how-we-know';
import type { ScienceVerticalSpace } from './science-map-layout';
import { StateTag } from './science-marks';
import {
  answerFacts,
  answeredByText,
  answerText,
  checkStateLabel,
  checkTone,
  claimsOf,
  explicitAnswerText,
  linksOf,
  notCheckedLines,
  originText,
  plainProse,
  stopReasonText,
  stopTitle,
  supportingClaimsOf,
  toneText,
  verdictLabel,
  verdictTone,
  type CheckView,
  type QuestionView,
  type StudyView,
} from './science-study-view';
import { ph, plural, t } from '@lingui/core/macro';

export interface ScienceFindingsProps {
  study: ScienceStudy;
  view: StudyView;
  titles: ReadonlyMap<string, string>;
  trace?: TraceStart;
  onTrace: (start: TraceStart) => void;
  onSelectEntry: (entryId: string) => void;
  /** Answer a question that waits on the person; absent where it cannot be answered. */
  onAnswer?: (question: ScienceWaitingQuestion, value: string) => void;
  answering?: boolean;
  onOpenStudy?: (row: ScienceBuildsOn) => void;
  /** Show the runs a waiting question names. */
  onSeeRuns?: (checkId: string) => void;
  verticalSpace?: ScienceVerticalSpace;
}

const short = (value: string, limit: number) =>
  !Number.isFinite(limit) || value.length <= limit ? value : `${value.slice(0, limit - 1).trimEnd()}…`;

/** Findings: one list that scrolls, the current question first, then each earlier one. */
export function ScienceFindings({
  study,
  view,
  titles,
  trace,
  onTrace,
  onSelectEntry,
  onAnswer,
  answering,
  onOpenStudy,
  onSeeRuns,
  verticalSpace = 'normal',
}: ScienceFindingsProps) {
  const ordered = view.questions.toReversed();
  const questionLimit =
    verticalSpace === 'full' ? Number.POSITIVE_INFINITY : verticalSpace === 'tall' ? 160 : 60;
  return (
    <div className="clio-scrollbar h-full min-h-0 overflow-auto" data-slot="science-findings">
      {study.questions.map((question) => (
        <WaitingQuestion
          answering={answering}
          key={question.handle}
          onAnswer={onAnswer}
          onSelectEntry={onSelectEntry}
          onSeeRuns={onSeeRuns}
          question={question}
          view={view}
        />
      ))}
      {study.builds_on.length ? (
        <section className="border-b border-border px-4 py-3" data-findings-group="builds-on">
          <GroupTitle title={t`Builds on`} />
          {study.builds_on.map((row) => (
            <button
              className="flex w-full items-start gap-2 rounded px-1 py-1.5 text-left text-sm hover:bg-hover"
              disabled={!onOpenStudy}
              key={`${row.from}:${row.entry}`}
              onClick={() => onOpenStudy?.(row)}
              type="button"
            >
              <GitBranchIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                <span className="block">{view.humanizeText(row.summary || row.question)}</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">
                  {row.type === 'conclusion'
                    ? t`the answer of an earlier study: ${short(view.humanizeText(row.question), questionLimit)}`
                    : t`the question of an earlier study`}
                </span>
              </span>
            </button>
          ))}
        </section>
      ) : null}
      {ordered.map((question, index) => (
        <QuestionFindings
          earlier={index > 0}
          key={question.id}
          onSelectEntry={onSelectEntry}
          onTrace={onTrace}
          question={question}
          titles={titles}
          trace={trace}
          verticalSpace={verticalSpace}
          view={view}
        />
      ))}
    </div>
  );
}

function GroupTitle({ title, note }: { title: string; note?: string }) {
  return (
    <h3 className="mb-1 flex items-baseline gap-3 text-xs font-semibold text-muted-foreground">
      {title}
      {note ? <span className="font-normal tabular-nums">{note}</span> : null}
    </h3>
  );
}

function WaitingQuestion({
  question,
  view,
  onSelectEntry,
  onAnswer,
  answering,
  onSeeRuns,
}: {
  question: ScienceWaitingQuestion;
  view: StudyView;
  onSelectEntry: (id: string) => void;
  onAnswer?: (question: ScienceWaitingQuestion, value: string) => void;
  answering?: boolean;
  onSeeRuns?: (checkId: string) => void;
}) {
  const check = view.checks.get(question.check);
  return (
    <section className="border-b border-border px-4 py-2" data-findings-group="waiting">
      <p className="flex items-center gap-1.5 text-xs font-medium text-warning">
        <MessageCircleQuestionIcon aria-hidden="true" className="size-3.5" />
        {t`The agent asks`}
      </p>
      <p className="mt-0.5 text-sm font-medium leading-snug text-foreground">{linkEntryText(question.prompt, view, onSelectEntry)}</p>
      {check?.results ? (
        <p className="mt-0.5 text-xs text-muted-foreground">
          {plural(check.results, {
            one: 'This check already has # result on record.',
            other: 'This check already has # results on record.',
          })}
        </p>
      ) : null}
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        {question.options.map((option, index) => (
          <button
            className={cn(
              'h-7 rounded-md border px-2.5 text-xs font-medium transition-colors disabled:opacity-60',
              index === 0
                ? 'border-primary bg-primary text-primary-foreground hover:bg-primary/90'
                : 'border-border hover:bg-hover',
            )}
            data-question-option={option.value}
            disabled={!onAnswer || answering}
            key={option.value}
            onClick={() => onAnswer?.(question, option.value)}
            {...hintProps(onAnswer ? undefined : t`Answer in the conversation`)}
            type="button"
          >
            {view.humanizeText(option.label)}
          </button>
        ))}
        <span className="flex-1" />
        {check && onSeeRuns ? (
          <button
            className="inline-flex h-7 items-center gap-1 rounded px-2 text-xs font-medium hover:bg-hover"
            onClick={() => onSeeRuns(check.id)}
            type="button"
          >
            <GitBranchIcon aria-hidden="true" className="size-3.5" />
            {plural(check.results, { one: 'See the result', other: 'See the # results' })}
          </button>
        ) : null}
      </div>
    </section>
  );
}

function StateMark({ check }: { check: CheckView }) {
  const tone = checkTone(check.state);
  const Icon =
    tone === 'good'
      ? CheckIcon
      : tone === 'bad'
        ? FailedIcon
        : check.state === 'replaced'
          ? ReplaceIcon
          : check.state === 'waived'
            ? UserCheckIcon
            : CircleDashedIcon;
  return <Icon aria-hidden="true" className={cn('size-4 shrink-0', toneText(tone))} />;
}

function FactIcon({ label, children, warn }: { label: string; children: ReactNode; warn?: boolean }) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          aria-label={label}
          className={cn('inline-flex shrink-0', warn ? 'text-warning' : 'text-muted-foreground')}
          data-fact-icon
          role="img"
          tabIndex={0}
        >
          {children}
        </span>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

function CheckRow({
  check,
  view,
  onSelectEntry,
  nested,
  active,
  onTrace,
  verticalSpace = 'normal',
}: {
  check: CheckView;
  view: StudyView;
  onSelectEntry: (id: string) => void;
  nested?: boolean;
  active: boolean;
  onTrace: (start: TraceStart) => void;
  verticalSpace?: ScienceVerticalSpace;
}) {
  const basisLimit =
    verticalSpace === 'full' ? Number.POSITIVE_INFINITY : verticalSpace === 'tall' ? 160 : 48;
  const rowPad =
    verticalSpace === 'full' ? 'py-2' : verticalSpace === 'tall' ? 'py-1.5' : 'py-1';
  const cleanStatement = view.humanizeText(plainProse(check.statement));
  const cleanBasis = view.humanizeText(plainProse(check.basis));
  const bears = check.serves
    .filter((id) => view.byId.get(id)?.type !== 'question')
    .map((id) => view.nameOf(id))
    .join(', ');
  const cited = check.citedResult ? view.resultById.get(check.citedResult) : undefined;
  const citedIdea = cited ? view.ideas.get(cited.idea) : undefined;
  const stoodOn = cited
    ? citedIdea
      ? t`result ${cited.number}, idea ${citedIdea.number}`
      : t`result ${cited.number}`
    : '';
  const by = check.state === 'waived' ? answeredByText(check.entry.status_by) : '';
  const waiveReason = check.entry.status_reason ?? '';
  const row = (
    <button
      aria-pressed={active}
      className={cn(
        'flex w-full items-center gap-2 rounded px-1 text-left text-ui font-normal hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        rowPad,
        nested && 'pl-8 text-muted-foreground',
        active && 'bg-accent/60',
      )}
      data-check-row={check.id}
      data-check-role={check.role}
      onClick={() => onTrace({ kind: 'check', check: check.id })}
      {...hintProps(cleanStatement)}
      type="button"
    >
      <StateMark check={check} />
      <span className="min-w-0 flex-1">
        <span
          className={cn(
            '[overflow-wrap:anywhere]',
            verticalSpace === 'normal' && 'line-clamp-2',
            verticalSpace === 'tall' && 'line-clamp-4',
          )}
        >
          {check.state === 'replaced' ? t`Replaced: ${view.humanizeText(plainProse(check.statement))}` : cleanStatement}
        </span>
        {cleanBasis ? (
          <span
            className={cn(
              'text-xs text-muted-foreground',
              verticalSpace === 'normal' ? 'block truncate' : 'mt-0.5 block [overflow-wrap:anywhere]',
            )}
            data-check-basis
            {...hintProps(cleanBasis)}
          >
            {short(cleanBasis, basisLimit)}
          </span>
        ) : null}
        {bears ? (
          <span className="ml-2 text-xs text-muted-foreground" data-check-bears>
            {t`bears on ${bears}`}
          </span>
        ) : null}
        {stoodOn ? (
          <span className="ml-2 text-xs text-muted-foreground" data-check-cited>
            {t`the answer stands on ${stoodOn}`}
          </span>
        ) : null}
      </span>
      {check.changedAfterOutcome ? (
        <FactIcon label={t`Changed after a result: it replaced a check that already had a result`} warn>
          <AlertTriangleIcon aria-hidden="true" className="size-4" />
        </FactIcon>
      ) : null}
      {check.declaredAfterRun ? (
        <FactIcon label={t`Written after the calls behind a result it cites had begun`} warn>
          <ClockIcon aria-hidden="true" className="size-4" />
        </FactIcon>
      ) : null}
      {check.approvedInPlan ? (
        <FactIcon label={t`An item of the approved plan's acceptance checklist`}>
          <ShieldCheckIcon aria-hidden="true" className="size-4" />
        </FactIcon>
      ) : null}
      <span className="w-14 shrink-0 text-right font-mono text-xs text-muted-foreground tabular-nums" data-check-runs>
        {plural(check.results, { one: '# result', other: '# results' })}
      </span>
      <StateTag label={checkStateLabel(check)} tone={checkTone(check.state)} />
    </button>
  );
  return (
    <>
      {row}
      {check.state === 'waived' ? (
        <p className="ml-7 text-xs text-muted-foreground" data-check-waived>
          {linkEntryText(t`allowed by ${by}: ${waiveReason}`, view, onSelectEntry)}
        </p>
      ) : null}
    </>
  );
}

function CheckGroup({
  title,
  note,
  checks,
  setAside,
  view,
  trace,
  onTrace,
  onSelectEntry,
  group,
  verticalSpace = 'normal',
}: {
  title: string;
  note: string;
  checks: CheckView[];
  setAside: CheckView[];
  view: StudyView;
  trace?: TraceStart;
  onTrace: (start: TraceStart) => void;
  onSelectEntry: (id: string) => void;
  group: string;
  verticalSpace?: ScienceVerticalSpace;
}) {
  if (!checks.length && !setAside.length) return null;
  const nestedUnder = (id: string) => setAside.filter((check) => check.supersededBy === id);
  const loose = setAside.filter(
    (check) => !checks.some((standing) => standing.id === check.supersededBy),
  );
  const isActive = (id: string) => trace?.kind === 'check' && trace.check === id;
  return (
    <section className="px-4 py-2" data-findings-group={group}>
      <GroupTitle note={note} title={title} />
      {checks.map((check) => (
        <div key={check.id}>
          <CheckRow
            active={isActive(check.id)}
            check={check}
            onSelectEntry={onSelectEntry}
            onTrace={onTrace}
            verticalSpace={verticalSpace}
            view={view}
          />
          {nestedUnder(check.id).map((old) => (
            <CheckRow
              active={isActive(old.id)}
              check={old}
              key={old.id}
              nested
              onSelectEntry={onSelectEntry}
              onTrace={onTrace}
              verticalSpace={verticalSpace}
              view={view}
            />
          ))}
        </div>
      ))}
      {loose.map((check) => (
        <CheckRow
          active={isActive(check.id)}
          check={check}
          key={check.id}
          nested
          onSelectEntry={onSelectEntry}
          onTrace={onTrace}
          verticalSpace={verticalSpace}
          view={view}
        />
      ))}
    </section>
  );
}

function StopLine({ stop, view }: { stop: ScienceStop; view: StudyView }) {
  const decided = stop.kind === 'decision';
  const named = stop.checks.map((id) => view.nameOf(id)).join(', ');
  const who = decided ? answeredByText(stop.answered_by) : '';
  return (
    <p className="flex items-baseline gap-2 py-1 text-sm" data-stop={stop.reason} data-stop-kind={stop.kind}>
      {decided ? (
        <UserCheckIcon aria-hidden="true" className="size-4 shrink-0 self-center text-warning" />
      ) : (
        <OctagonIcon aria-hidden="true" className="size-4 shrink-0 self-center text-warning" />
      )}
      <span>{stopTitle(stop)}</span>
      <span className="text-xs text-muted-foreground">
        {decided ? t`answered by ${who}` : stopReasonText(stop)}
        {named ? `: ${named}` : ''}
      </span>
    </p>
  );
}

function QuestionFindings({
  question,
  earlier,
  view,
  titles,
  trace,
  onTrace,
  onSelectEntry,
  verticalSpace = 'normal',
}: {
  question: QuestionView;
  earlier: boolean;
  view: StudyView;
  titles: ReadonlyMap<string, string>;
  trace?: TraceStart;
  onTrace: (start: TraceStart) => void;
  onSelectEntry: (entryId: string) => void;
  verticalSpace?: ScienceVerticalSpace;
}) {
  const [answerExpanded, setAnswerExpanded] = useState(false);
  const claims = claimsOf(question.answer);
  const facts = answerFacts(view, question.answer);
  const unchecked = notCheckedLines(question.answer);
  const open = question.conflicts.filter((conflict) => conflict.status === 'open');
  const met = question.targets.filter((check) => check.state === 'met').length;
  const passed = question.evidence.filter((check) => check.state === 'passed').length;
  const failed = question.evidence.filter((check) => check.state === 'failed').length;
  const targetsAside = question.setAside.filter((check) => check.role === 'objective');
  const evidenceAside = question.setAside.filter((check) => check.role === 'evidence');
  const showFullAnswer = verticalSpace === 'full' || answerExpanded;
  return (
    <div className={cn('pb-3', earlier && 'border-t border-border')} data-findings-question={question.id}>
      {earlier ? (
        <div className="px-4 pt-2.5">
          <p className="text-xs font-medium text-muted-foreground">
            {question.state === 'replaced' ? t`Earlier question, replaced` : t`Earlier question`}
          </p>
          <button
            className="text-left text-sm font-semibold hover:underline"
            onClick={() => onSelectEntry(question.id)}
            type="button"
          >
            {view.humanizeText(plainProse(question.statement))}
          </button>
        </div>
      ) : null}
      <section className="px-4 pt-2.5 pb-1" data-findings-group="answer">
        <GroupTitle title={t({ message: 'Answer', context: 'noun' })} />
        {question.answer ? (
          (() => {
            const leadFromClaim = !explicitAnswerText(question.answer) && Boolean(claims[0]);
            const leadClaim = leadFromClaim ? claims[0] : undefined;
            const leadResults = leadClaim
              ? leadClaim.cites.filter((id) => view.resultById.has(id)).length
              : 0;
            const leadCites = leadClaim ? leadClaim.cites.length : 0;
            const leadActive =
              leadFromClaim &&
              trace?.kind === 'claim' &&
              trace.answer === question.answer.id &&
              trace.index === 0;
            const supporting = supportingClaimsOf(question.answer);
            const leadText = view.humanizeText(plainProse(answerText(question.answer)));
            const canToggleAnswer =
              verticalSpace !== 'full' &&
              (leadText.length > 150 ||
                supporting.length > 3 ||
                supporting.some(({ claim }) => claim.text.length > 110));
            const visibleClaims =
              !showFullAnswer && verticalSpace === 'normal'
                ? supporting.slice(0, 3)
                : supporting;
            return (
              <>
                <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1">
                  <button
                    className={cn(
                      'block text-left text-h3 leading-snug font-medium text-foreground hover:underline',
                      !showFullAnswer && verticalSpace === 'normal' && 'line-clamp-2',
                      !showFullAnswer && verticalSpace === 'tall' && 'line-clamp-4',
                    )}
                    onClick={() => question.answer && onSelectEntry(question.answer.id)}
                    {...hintProps(leadText)}
                    type="button"
                  >
                    {leadText}
                  </button>
                  {leadClaim && (leadResults > 0 || leadCites > 0) ? (
                    <button
                      aria-pressed={leadActive}
                      className={cn(
                        'inline-flex shrink-0 cursor-pointer items-center gap-1 rounded px-1.5 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                        leadActive && 'bg-accent/60 text-foreground',
                      )}
                      data-claim-row={0}
                      onClick={() =>
                        question.answer &&
                        onTrace({ kind: 'claim', answer: question.answer.id, index: 0 })
                      }
                      type="button"
                    >
                      <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0" />
                      {leadResults
                        ? plural(leadResults, { one: 'cites # result', other: 'cites # results' })
                        : plural(leadCites, { one: 'cites # entry', other: 'cites # entries' })}
                    </button>
                  ) : null}
                </div>
                {facts.line ? (
                  <p className="mt-0.5 text-xs text-muted-foreground" data-answer-facts>
                    {facts.line}.
                  </p>
                ) : null}
                {visibleClaims.length ? (
                  <div className="mt-1">
                    {visibleClaims.map(({ claim, index }) => {
                      const active =
                        trace?.kind === 'claim' &&
                        trace.answer === question.answer?.id &&
                        trace.index === index;
                      const results = claim.cites.filter((id) => view.resultById.has(id)).length;
                      const cites = claim.cites.length;
                      const cleanClaim = view.humanizeText(plainProse(claim.text));
                      return (
                        <div
                          className={cn(
                            'relative flex w-full items-baseline gap-2 rounded px-1 py-1 text-left text-sm hover:bg-hover',
                            active && 'bg-accent/60',
                          )}
                          key={index}
                          {...hintProps(cleanClaim)}
                        >
                          <button
                            aria-label={cleanClaim}
                            aria-pressed={active}
                            className="absolute inset-0 cursor-pointer rounded focus-visible:ring-2 focus-visible:ring-ring"
                            data-claim-row={index}
                            onClick={() => question.answer && onTrace({ kind: 'claim', answer: question.answer.id, index })}
                            type="button"
                          />
                          <ChevronRightIcon
                            aria-hidden="true"
                            className="size-3.5 shrink-0 self-center text-muted-foreground"
                          />
                          <span
                            className={cn(
                              'min-w-0 flex-1 [overflow-wrap:anywhere]',
                              !showFullAnswer && verticalSpace === 'normal' && 'line-clamp-1',
                              !showFullAnswer && verticalSpace === 'tall' && 'line-clamp-2',
                            )}
                          >
                            {linkEntryText(plainProse(claim.text), view, onSelectEntry)}
                          </span>
                          <span className="shrink-0 text-xs text-muted-foreground">
                            {results
                              ? plural(results, { one: 'cites # result', other: 'cites # results' })
                              : plural(cites, { one: 'cites # entry', other: 'cites # entries' })}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                ) : null}
                {canToggleAnswer ? (
                  <button
                    aria-expanded={answerExpanded}
                    className="mt-1 inline-flex cursor-pointer items-center gap-1 rounded px-1 py-0.5 -ml-1 text-xs font-medium text-muted-foreground hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                    data-slot="findings-answer-toggle"
                    onClick={() => setAnswerExpanded((prev) => !prev)}
                    type="button"
                  >
                    {answerExpanded ? (
                      <>
                        <ChevronDownIcon aria-hidden="true" className="size-3.5 shrink-0" />
                        <span>{t`Compact answer`}</span>
                      </>
                    ) : (
                      <>
                        <ChevronRightIcon aria-hidden="true" className="size-3.5 shrink-0" />
                        <span>
                          {supporting.length > visibleClaims.length
                            ? t`Show full answer (${ph({ count: supporting.length })} claims)`
                            : t`Show full answer`}
                        </span>
                      </>
                    )}
                  </button>
                ) : null}
              </>
            );
          })()
        ) : (
          <p className="text-sm text-muted-foreground" data-no-answer>
            {question.state === 'replaced'
              ? t`This question was replaced before it was answered.`
              : t`No answer yet.`}
          </p>
        )}
        {question.stops.map((stop) => (
          <StopLine key={stop.id} stop={stop} view={view} />
        ))}
      </section>
      <CheckGroup
        checks={question.targets}
        group="targets"
        onSelectEntry={onSelectEntry}
        note={question.targets.length ? t`${met} of ${question.targets.length} met` : ''}
        onTrace={onTrace}
        setAside={targetsAside}
        title={t`Targets`}
        trace={trace}
        verticalSpace={verticalSpace}
        view={view}
      />
      <CheckGroup
        checks={question.evidence}
        group="evidence"
        onSelectEntry={onSelectEntry}
        note={question.evidence.length ? t`${passed} passed, ${failed} failed` : ''}
        onTrace={onTrace}
        setAside={evidenceAside}
        title={t`Evidence`}
        trace={trace}
        verticalSpace={verticalSpace}
        view={view}
      />
      {open.length ? (
        <section className="px-4 py-2" data-findings-group="open">
          <GroupTitle title={t`Open`} />
          {open.map((conflict) => (
            <button
              className="flex w-full items-center gap-2 rounded px-1 py-1.5 text-left text-sm hover:bg-hover"
              key={conflict.id}
              onClick={() => onSelectEntry(conflict.id)}
              type="button"
            >
              <AlertTriangleIcon aria-hidden="true" className="size-4 shrink-0 text-warning" />
              <span className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                {typeof conflict.fields['description'] === 'string' ? view.humanizeText(conflict.fields['description']) : ''}
                <span className="ml-2 text-xs text-muted-foreground">
                  {t`between ${ph({ entries: formatList(linksOf(conflict, 'between').map((id) => view.nameOf(id)), { and: true }) })}`}
                </span>
              </span>
              <StateTag label={t`Open`} tone="warn" />
            </button>
          ))}
        </section>
      ) : null}
      {unchecked.length ? (
        <section className="px-4 py-2" data-findings-group="not-checked">
          <GroupTitle title={t`Not checked`} />
          {unchecked.map((line, index) => (
            <p className="flex items-baseline gap-2 px-1 py-1.5 text-sm" key={index}>
              <BanIcon aria-hidden="true" className="size-4 shrink-0 self-center text-muted-foreground" />
              <span className="[overflow-wrap:anywhere]">{linkEntryText(line, view, onSelectEntry)}</span>
            </p>
          ))}
        </section>
      ) : null}
      {question.ideas.length ? (
        <section className="px-4 py-2" data-findings-group="ideas">
          <GroupTitle title={t`Ideas tried`} />
          {question.ideas.map((idea) => {
            const origin = originText(view, idea);
            const cleanClaim = view.humanizeText(plainProse(idea.claim));
            return (
              <div
                className="relative flex w-full items-center gap-2 rounded px-1 py-1 text-left text-sm hover:bg-hover"
                key={idea.id}
                {...hintProps(cleanClaim)}
              >
                <button
                  aria-label={cleanClaim}
                  className="absolute inset-0 cursor-pointer rounded focus-visible:ring-2 focus-visible:ring-ring"
                  data-idea-row={idea.id}
                  onClick={() => onSelectEntry(idea.id)}
                  type="button"
                />
                <GitBranchIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                <span
                  className={cn(
                    'min-w-0 flex-1 [overflow-wrap:anywhere]',
                    verticalSpace === 'normal' && 'line-clamp-2',
                    verticalSpace === 'tall' && 'line-clamp-4',
                  )}
                >
                  <span className="mr-2 text-xs text-muted-foreground">{t`Idea ${idea.number}`}</span>
                  {linkEntryText(plainProse(idea.claim), view, onSelectEntry)}
                  <span className="ml-2 text-xs text-muted-foreground">
                    {titles.get(idea.entry.branch) ?? ''}
                  </span>
                  {origin ? <span className="ml-2 text-xs text-muted-foreground">{origin}</span> : null}
                  {idea.reason ? (
                    <span className="ml-2 text-xs text-muted-foreground">{linkEntryText(plainProse(idea.reason), view, onSelectEntry)}</span>
                  ) : null}
                </span>
                <span className="w-14 shrink-0 text-right font-mono text-xs text-muted-foreground tabular-nums">
                  {plural(idea.results.length, { one: '# result', other: '# results' })}
                </span>
                <StateTag label={verdictLabel(idea.status)} tone={verdictTone(idea.status)} />
              </div>
            );
          })}
        </section>
      ) : null}
    </div>
  );
}
