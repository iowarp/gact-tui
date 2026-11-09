import type { ConnectedSourceState } from '@clio/core/v3';
import { CalendarClockIcon, DatabaseIcon, GlobeIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { artifactDeliverables } from '@/lib/artifact-presentation';
import { openHumanQuestions } from '@/lib/inline-question';
import type { ClioObservabilityDockProps } from './observability-dock-shell';
import { ContextUsage } from './context-usage';
import { sessionEvidenceItems } from './session-evidence-items';
import {
  normalizedFilePath,
  sessionFiles,
  sessionDiffs,
  sessionPlans,
} from './session-evidence-projection';
import { sessionSources } from './observability-evidence-sources';
import { OpenQuestionList } from './open-question-list';
import { useQuestionAnswer } from './question-answer-context';
import { SessionRail } from './session-rail';
import { railSectionIds, type RailKind, type SessionRailItem } from './session-rail-layout';
import { StateView } from './primitives/state-view';
import { SessionSummaryRow } from './session-summary-row';
import { useSessionConnectedSources, useSessionSchedules } from './session-inventory-queries';
import { useSessionWork } from './use-session-work';
import { browserPageLabel, useBrowserPages } from './use-browser-pages';
import { SessionWorkSummary } from './session-work';
import { SessionPlanBody } from './session-plan-section';
import { planStatusLabel } from '@/lib/plan-status';
import { TodoList, TodoStatusIcon } from './todo-list';
import { todoCurrentSummary } from './todo-list-summary';
import type { ReactNode } from 'react';

/** Assemble the rail from the same projections, query keys and navigation as full details. */
export function SessionRailContent({
  evidence,
  onOpenSource,
  actions,
  kind,
  scrollable = true,
}: {
  evidence: ClioObservabilityDockProps;
  onOpenSource: (source: ConnectedSourceState) => void;
  actions?: ReactNode;
  kind?: RailKind;
  scrollable?: boolean;
}) {
  const connected = useSessionConnectedSources(kind === 'work' ? '' : (evidence.workspaceId ?? ''));
  const work = useSessionWork(kind === 'session' ? '' : (evidence.sessionId ?? ''));
  const schedules = useSessionSchedules(kind === 'session' ? '' : (evidence.sessionId ?? ''));
  const browserPages = useBrowserPages(kind === 'session' ? '' : (evidence.sessionId ?? ''));
  const answer = useQuestionAnswer();
  const questions = openHumanQuestions(evidence.interactions ?? answer?.interactions ?? []);
  const todos = work.data?.todos ?? [];
  const scheduled = schedules.data?.schedules ?? [];
  const sources = connected.data?.filter((source) => source.connected) ?? [];
  const dataVisible = kind !== 'work';
  const workVisible = kind !== 'session';
  const items = sessionEvidenceItems({
    ...evidence,
    tools: dataVisible ? evidence.tools : [],
    tasks: workVisible ? evidence.tasks : [],
    runs: workVisible ? evidence.runs : [],
    subagents: workVisible ? evidence.subagents : [],
    outputs: dataVisible
      ? artifactDeliverables(evidence.artifacts).filter(
          (artifact) => artifact.session_relation !== 'used',
        )
      : [],
    files: dataVisible
      ? sessionFiles(evidence.contextFiles, evidence.tools, evidence.executionProvenance)
      : [],
    diffs: dataVisible ? sessionDiffs(evidence.diffs, evidence.tools) : [],
    // The live session plan has its own section; earlier proposals of the same file
    // would repeat it.
    plans: workVisible
      ? sessionPlans(evidence.messages, evidence.interactions ?? [], evidence.artifacts).filter(
          (plan) =>
            !plan.path ||
            !work.data?.plan ||
            normalizedFilePath(plan.path) !== normalizedFilePath(work.data.plan.path),
        )
      : [],
    sources: dataVisible
      ? sessionSources(
          evidence.messages,
          evidence.processes,
          evidence.resources ?? [],
          evidence.executionProvenance,
          evidence.artifacts,
        )
      : [],
    backgroundProcesses: workVisible ? evidence.processes : [],
  });
  const inventory: SessionRailItem[] = [
    {
      id: 'context',
      content: (
        <>
          <ContextUsage compact context={evidence.context} messages={evidence.messages} />
          {evidence.contextError ? <p role="alert">{evidence.contextError}</p> : null}
          {evidence.onOpenCanvas ? (
            <Button
              variant="ghost"
              size="sm"
              className="mt-1 h-6 px-0 text-xs"
              onClick={() => evidence.onOpenCanvas?.('context')}
            >
              Context details
            </Button>
          ) : null}
        </>
      ),
    },
  ];
  if (sources.length || connected.error)
    inventory.push({
      id: 'connected',
      count: sources.length,
      content: connected.error ? (
        <StateView kind="error" size="row" title="Connected sources could not be loaded" />
      ) : (
        sources.map((source) => (
          <SessionSummaryRow
            key={source.id}
            icon={<DatabaseIcon />}
            label={source.label}
            onOpen={() => onOpenSource(source)}
          />
        ))
      ),
    });
  if (
    work.error ||
    (evidence.sessionId && evidence.onOpenWork && (work.data?.goal || work.data?.loop))
  )
    inventory.push({
      id: 'goal',
      content: work.error ? (
        <StateView kind="error" size="row" title="Session work could not be loaded" />
      ) : (
        <SessionWorkSummary
          sessionId={evidence.sessionId!}
          onOpen={evidence.onOpenWork!}
          includeTodos={false}
        />
      ),
    });
  if (questions.length && answer?.openQuestion)
    inventory.push({
      id: 'questions',
      count: questions.length,
      content: <OpenQuestionList questions={questions} />,
    });
  if (work.data?.plan && evidence.sessionId)
    inventory.push({
      id: 'plan',
      summary: planStatusLabel(work.data.plan.status),
      defaultOpen: true,
      content: <SessionPlanBody plan={work.data.plan} sessionId={evidence.sessionId} />,
    });
  if (todos.length)
    inventory.push({
      id: 'todos',
      count: todos.length,
      summary: todoCurrentSummary(todos, (todo) => todo.status),
      content: (
        <TodoList
          items={todos}
          status={(todo) => todo.status}
          scope="showcase"
          renderItem={(todo, index) => (
            <li key={`${index}:${todo.content}`}>
              <SessionSummaryRow
                icon={<TodoStatusIcon state={todo.status} />}
                label={todo.content}
                metadata={
                  todo.status === 'in_progress'
                    ? 'In progress'
                    : todo.status === 'completed'
                      ? 'Completed'
                      : 'Pending'
                }
                onOpen={evidence.onOpenWork}
              />
            </li>
          )}
        />
      ),
    });
  if (scheduled.length || schedules.error)
    inventory.push({
      id: 'schedules',
      count: scheduled.length,
      content: schedules.error ? (
        <StateView kind="error" size="row" title="Schedules could not be loaded" />
      ) : (
        scheduled.map((schedule) => (
          <SessionSummaryRow
            key={schedule.id}
            icon={<CalendarClockIcon />}
            label={schedule.question}
            metadata={schedule.enabled ? 'Scheduled' : 'Paused'}
            onOpen={evidence.onOpenWork}
          />
        ))
      ),
    });
  const pages = browserPages.data ?? [];
  if (pages.length)
    inventory.push({
      id: 'browser',
      count: pages.length,
      defaultOpen: true,
      content: pages.map((page) => (
        <SessionSummaryRow
          key={page.id}
          icon={<GlobeIcon />}
          label={browserPageLabel(page)}
          metadata={page.host || 'Blank page'}
          title={page.url}
          onOpen={
            evidence.onOpenBrowser
              ? () =>
                  evidence.onOpenBrowser?.({
                    kind: 'browser',
                    pageId: page.id,
                    sessionId: page.session_id,
                    label: browserPageLabel(page),
                  })
              : undefined
          }
        />
      )),
    });
  const sections = kind ? railSectionIds(kind) : undefined;
  return (
    <SessionRail
      scrollable={scrollable}
      items={[...inventory, ...items].filter((item) => !sections || sections.includes(item.id))}
      sections={sections}
      title={kind === 'work' ? 'Work' : 'Session'}
      actions={actions}
    />
  );
}
