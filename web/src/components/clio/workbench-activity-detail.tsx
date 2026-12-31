import type { AsyncProcess, PendingInteraction, SubagentRun, ToolInvocation } from '@clio/core/v3';
import { BookOpenIcon, CheckIcon, CircleStopIcon, CircleXIcon, CopyIcon } from 'lucide-react';
import { memo, useState, type ReactNode } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@clio/view-kit/react/button';
import { ExternalLink } from '@clio/view-kit/a2ui/external-link';
import { useNow } from '@/hooks/use-now';
import { asyncProcessCancelKey } from '@/hooks/use-task-cancellation';
import { formatTaskCancellationError } from '@/lib/friendly-error';
import { vocab } from '@/lib/brand-vocabulary';
import { formatDuration } from '@clio/view-kit/react/format';
import { AsyncTaskList } from './async-task-list';
import { EvidenceRecord } from './observability-evidence-record';
import { OpenQuestionList } from './open-question-list';
import { FrameBar, FrameCrumbs } from '@clio/view-kit/react/frame-bar';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { KeyValueGrid, type KeyValueItem } from './primitives/key-value-grid';
import { ListRow } from './primitives/list-row';
import { StateView } from '@clio/view-kit/react/state-view';
import { StatusIndicator } from '@clio/view-kit/react/status-indicator';
import { MetaValue } from './primitives/tag';
import type { SubagentOpenTarget } from './subagent-card';
import { copyTextToClipboard } from '@clio/view-kit/a2ui/surface-export';
import { taskProgressLabel } from './task-progress-label';
import { ActivityKindIcon } from './workbench-activity-icon';
import { activityTab } from './workbench-activity-tab';
import {
  compactDuration,
  stateWord,
  toolActivityItem,
  type ActivityItem,
} from './workbench-activity-model';
import {
  useActivityItems,
  useWorkbenchActivitySource,
  type WorkbenchActivitySource,
} from './workbench-activity-source';
import { tabForOpenRequest } from './workbench-open-request';
import { callerName, getToolActionLabel, getToolSubject } from './tool-presentation';
import {
  formatApprovalGrant,
  formatApprovalTarget,
  formatStartupLabel,
  formatTimingSpan,
  formatToolElapsed,
  startupOverlappedWait,
  toolTiming,
} from './use-tool-duration';
import { ScriptRunBody } from './script-run-body';
import { isScriptBody, scriptLabel } from './script-run';
import { TechnicalDetails } from '@clio/view-kit/react/technical-details';
import { useLiveStore } from '@/store/live-store';
import type { WorkbenchTab } from './workbench-shared';
import { t, ph } from '@lingui/core/macro';
import { formatDateTime, formatNumber } from '@clio/view-kit/react/locale-format';

type ActivityTab = Extract<WorkbenchTab, { kind: 'activity' }>;

interface DetailProps {
  tab: ActivityTab;
  onOpenTab: (tab: WorkbenchTab) => void;
  onOpenSubagent: (subagent: SubagentRun, target: SubagentOpenTarget) => void;
}

/** Long outputs stay readable; Copy takes the whole text. */
const SHOWN_CHARACTERS = 20_000;
const BROWSER_PANEL = 'mx-auto grid w-full max-w-4xl content-start gap-4 p-4';

/** One Activity row opened as a tab: what ran, with what, what came back and who ran it. */
export function WorkbenchActivityDetail(props: DetailProps) {
  const source = useWorkbenchActivitySource();
  if (!source || source.sessionId !== props.tab.sessionId)
    return (
      <DetailFrame name={props.tab.label}>
        <StateView
          className="p-6"
          detail={t`Open the conversation it belongs to.`}
          kind="unavailable"
          size="panel"
          title={t`This activity is not loaded`}
        />
      </DetailFrame>
    );
  return <LoadedDetail {...props} source={source} />;
}

function LoadedDetail({ source, ...props }: DetailProps & { source: WorkbenchActivitySource }) {
  const { itemId } = props.tab;
  const items = useActivityItems(source, { sources: itemId.startsWith('source:') });
  // A tool of an earlier turn folds into that turn's row; its tab still shows it.
  const tool = itemId.startsWith('tool:')
    ? source.tools.find((entry) => `tool:${entry.id}` === itemId)
    : undefined;
  const item = items.find((entry) => entry.id === itemId) ?? (tool && toolActivityItem(tool));
  if (!item)
    return (
      <DetailFrame name={props.tab.label}>
        <StateView
          className="p-6"
          detail={t`It finished in an earlier conversation load or was removed.`}
          kind="empty"
          size="panel"
          title={t`This activity is no longer available`}
        />
      </DetailFrame>
    );
  return <ActivityDetailView {...props} item={item} source={source} />;
}

function DetailFrame({
  name,
  what,
  actions,
  children,
}: {
  name: string;
  what?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <FrameBar
        actions={actions}
        label={t`Activity actions`}
        what={what}
        where={<FrameCrumbs parts={[{ label: t`Activity` }, { label: name }]} />}
      />
      <div className="min-h-0 flex-1 overflow-y-auto">{children}</div>
    </div>
  );
}

function startedAt(item: ActivityItem): string | undefined {
  return item.tool?.started_at ?? item.process?.created_at ?? item.run?.started_at ?? item.at;
}

/** How long it has run, or ran: "2 min 14 s", or "Ran 44s (4.3s starting Browser), waited 8m 7s for you". */
function elapsed(item: ActivityItem, now: number): string | undefined {
  if (item.tool) {
    const timing = toolTiming(item.tool, now);
    if (timing.waitMs > 0 || timing.startupMs > 0) return formatToolElapsed(timing, item.running);
    if (timing.runMs !== undefined && !item.running) return formatDuration(timing.runMs);
  }
  const known = item.tool?.duration_ms ?? item.subagent?.duration_ms ?? item.run?.elapsed_ms;
  if (known !== undefined && !item.running) return formatDuration(known);
  const start = startedAt(item);
  if (!start) return undefined;
  const end = item.running
    ? now
    : Date.parse(
        item.tool?.completed_at ?? item.run?.completed_at ?? item.process?.updated_at ?? '',
      );
  const span = end - Date.parse(start);
  return Number.isFinite(span) && span >= 0 ? formatDuration(span) : undefined;
}

function json(value: unknown): string {
  if (typeof value === 'string') return value;
  try {
    return JSON.stringify(value, null, 2) ?? '';
  } catch {
    return String(value);
  }
}

function copyText(item: ActivityItem): string {
  if (item.tool)
    return json({
      name: item.tool.name,
      input: item.tool.input,
      output: item.tool.output_stream ?? item.tool.output,
      error: item.tool.error,
    });
  if (item.steps)
    return item.steps.map((step) => `${step.name} ${step.duration_ms ?? ''}`.trim()).join('\n');
  const result = item.process?.result?.answer ?? item.subagent?.result;
  return [item.name, item.status, result].filter(Boolean).join('\n');
}

const ActivityDetailView = memo(function ActivityDetailView({
  item,
  source,
  tab,
  onOpenTab,
  onOpenSubagent,
}: DetailProps & { item: ActivityItem; source: WorkbenchActivitySource }) {
  const now = useNow(item.running);
  const time = elapsed(item, now);
  const [copied, setCopied] = useState(false);
  const [stoppingTarget, setStoppingTarget] = useState<AsyncProcess | null>(null);
  const process = item.process;
  const stoppable = Boolean(
    process &&
      item.running &&
      source.onCancelTask &&
      process.supported_actions?.includes('cancel') &&
      !process.cancel_requested,
  );
  const stoppingValid = Boolean(
    stoppingTarget &&
      stoppable &&
      process &&
      asyncProcessCancelKey(process) === asyncProcessCancelKey(stoppingTarget),
  );
  // The process under confirmation settled or changed turn: close the question.
  if (stoppingTarget && !stoppingValid) setStoppingTarget(null);
  const fact = item.running
    ? `running${time ? ` ${time}` : ''}`
    : time && !item.status.includes(time)
      ? `${item.status}, ${time}`
      : item.status;
  return (
    <DetailFrame
      actions={
        <>
          {stoppable && process ? (
            <IconButton
              icon={<CircleStopIcon />}
              label={t`Stop`}
              onClick={() => setStoppingTarget(process)}
              size="sm"
            />
          ) : null}
          <IconButton
            icon={copied ? <CheckIcon /> : <CopyIcon />}
            label={copied ? t`Copied` : t`Copy`}
            onClick={() => void copyTextToClipboard(copyText(item)).then(setCopied)}
            size="sm"
          />
        </>
      }
      name={tab.label}
      what={<span>{fact}</span>}
    >
      <div className={BROWSER_PANEL}>
        <div className="flex min-w-0 items-center gap-2">
          {item.running ? (
            <StatusIndicator display="column" label={t`Running`} tone="running" />
          ) : (
            <ActivityKindIcon
              className="size-4 shrink-0 text-muted-foreground"
              kind={item.kind}
              toolName={item.tool?.name}
            />
          )}
          <h2 className="min-w-0 truncate text-h3 font-semibold">{item.name}</h2>
          <span className="shrink-0 text-meta text-muted-foreground">{fact}</span>
        </div>
        <DetailBody
          item={item}
          onOpenSubagent={onOpenSubagent}
          onOpenTab={onOpenTab}
          source={source}
          tab={tab}
        />
      </div>
      {process ? (
        <StopDialog
          onConfirm={() => {
            if (!stoppingValid) {
              setStoppingTarget(null);
              return undefined;
            }
            return source.onCancelTask?.(process);
          }}
          onOpenChange={(open) => {
            if (!open) setStoppingTarget(null);
          }}
          open={stoppingValid}
          process={process}
        />
      ) : null}
    </DetailFrame>
  );
});

function StopDialog({
  process,
  open,
  onOpenChange,
  onConfirm,
}: {
  process: AsyncProcess;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => Promise<void> | undefined;
}) {
  const [error, setError] = useState('');
  return (
    <AlertDialog onOpenChange={onOpenChange} open={open}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t`Stop ${ph({ title: process.title })}?`}</AlertDialogTitle>
          <AlertDialogDescription>
            {process.kind === 'agent'
              ? t`This also stops all descendant agents, downloads and shell processes.`
              : t`Cancellation is requested from its owner and may take time to finish.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {error ? (
          <p className="text-sm text-destructive" role="alert">
            {error}
          </p>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel>{t`Keep running`}</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              setError('');
              void onConfirm()?.catch((reason: unknown) =>
                setError(formatTaskCancellationError(reason)),
              );
            }}
          >
            {t`Stop`}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function Section({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="grid min-w-0 gap-1.5">
      <div className="flex h-6 min-w-0 items-center gap-2">
        <h3 className="text-meta font-semibold text-muted-foreground">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Mono({ text, label }: { text: string; label: string }) {
  const shown = text.length > SHOWN_CHARACTERS ? text.slice(0, SHOWN_CHARACTERS) : text;
  return (
    <>
      <pre
        aria-label={label}
        className="max-h-[50vh] min-w-0 overflow-auto rounded-md border border-border bg-muted/40 p-2.5 font-mono text-meta leading-5 whitespace-pre"
        tabIndex={0}
      >
        {shown}
      </pre>
      {shown !== text ? (
        <p className="text-meta text-muted-foreground">
          {t`Showing the first ${ph({ shown: formatNumber(SHOWN_CHARACTERS) })} of ${ph({ total: formatNumber(text.length) })} characters. Copy takes all of it.`}
        </p>
      ) : null}
    </>
  );
}

/** How a source fed the session; a relation this build does not know reads as recorded. */
function relationWord(relation: string): string {
  if (relation === 'used') return t({ message: 'used', context: 'evidence relation' });
  if (relation === 'generated') return t({ message: 'generated', context: 'evidence relation' });
  return relation.replaceAll('_', ' ');
}

function DetailBody({
  item,
  source,
  tab,
  onOpenTab,
  onOpenSubagent,
}: DetailProps & { item: ActivityItem; source: WorkbenchActivitySource }) {
  if (item.tool)
    return (
      <ToolDetail interactions={source.interactions} tool={item.tool} running={item.running} />
    );
  if (item.steps && item.run)
    return (
      <TurnDetail item={item} onOpenTab={onOpenTab} source={source} workspaceId={tab.workspaceId} />
    );
  if (item.process || item.subagent)
    return <TaskDetail item={item} onOpenSubagent={onOpenSubagent} source={source} />;
  if (item.interaction)
    return <InteractionDetail interaction={item.interaction} pending={item.group === 'now'} />;
  if (item.source) {
    const { resource, artifact } = item.source;
    return (
      <div className="grid gap-3">
        <EvidenceRecord
          detail={item.source.detailParts?.map((part) => part.text).join(', ') ?? item.source.value}
          icon={BookOpenIcon}
          label={item.source.label}
          state="completed"
        />
        <KeyValueGrid
          items={[
            ...(item.source.relation
              ? [{ label: t`Used as`, value: relationWord(item.source.relation) }]
              : []),
            ...(item.source.ownerLabel
              ? [{ label: t`Used by`, value: item.source.ownerLabel }]
              : []),
            ...(item.source.link && item.source.value
              ? [
                  {
                    label: t`Link`,
                    value: (
                      <ExternalLink className="underline" href={item.source.value}>
                        {item.source.value}
                      </ExternalLink>
                    ),
                  },
                ]
              : []),
          ]}
        />
        {resource || artifact ? (
          <div>
            <Button
              onClick={() =>
                onOpenTab(
                  tabForOpenRequest(
                    resource
                      ? { kind: 'resource', resource }
                      : { kind: 'artifact', artifact: artifact! },
                    source.sessionId,
                    resource?.workspace_id ?? artifact?.workspace_id ?? '',
                  ),
                )
              }
              size="sm"
              variant="outline"
            >
              {resource ? t`Open ${ph({ name: resource.name })}` : t`Open artifact`}
            </Button>
          </div>
        ) : null}
      </div>
    );
  }
  if (item.task)
    return (
      <KeyValueGrid
        items={[
          { label: t`State`, value: item.status },
          ...(item.task.detail ? [{ label: t`Detail`, value: item.task.detail }] : []),
        ]}
      />
    );
  return <KeyValueGrid items={[{ label: t`State`, value: item.status }]} />;
}

function ToolDetail({
  tool,
  running,
  interactions,
}: {
  tool: ToolInvocation;
  running: boolean;
  interactions: readonly PendingInteraction[];
}) {
  const output = tool.output_stream ?? (tool.output === undefined ? '' : json(tool.output));
  const parent = useLiveStore((state) =>
    tool.parent_call_id ? state.entities.tools[tool.parent_call_id] : undefined,
  );
  const approval = interactions.find(
    (interaction) =>
      interaction.kind === 'permission' && interaction.source.invocation_id === tool.id,
  );
  const ranBy: KeyValueItem[] = [
    {
      label: t`Who`,
      value: tool.parent_call_id
        ? parent
          ? t`A script, ${ph({ caller: callerName(parent) })}`
          : t`A script`
        : tool.page
          ? t`You, on the page ${ph({ title: tool.page.title })} of the plugin ${ph({ plugin: tool.page.plugin_title })}`
          : vocab.agent,
    },
    {
      label: t`Policy`,
      value: approval
        ? t`Asked for approval, ${ph({ status: stateWord(approval.status) })}`
        : t`Ran without asking`,
    },
    { label: t`Tool`, value: tool.name, mono: true },
  ];
  const isPythonScript = tool.name === 'run_python' || tool.name === 'run_code';
  const subjectId = isPythonScript ? getToolSubject(tool)?.id : undefined;
  const scriptBlocks = isPythonScript
    ? (tool.presentation?.blocks ?? []).filter((block) => block.id !== subjectId)
    : [];
  const script = scriptBlocks.length > 0 && isScriptBody(scriptBlocks);
  const raw = (
    <>
      <Section title={t`Input`}>
        {tool.input === undefined ? (
          <StateView className="px-0" kind="empty" size="row" title={t`It took no input`} />
        ) : (
          <Mono label={t`Input`} text={json(tool.input)} />
        )}
      </Section>
      <Section
        aside={running ? <StatusIndicator label={t`streaming`} tone="running" /> : undefined}
        title={t`Output`}
      >
        {tool.progress_message && running ? (
          <p className="text-menu text-muted-foreground">{tool.progress_message}</p>
        ) : null}
        {output ? (
          <Mono label={t`Output`} text={output} />
        ) : (
          <StateView
            className="px-0"
            kind={running ? 'loading' : 'empty'}
            size="row"
            title={running ? t`Waiting for output` : t`It returned no output`}
          />
        )}
        {tool.error ? (
          <p className="text-menu text-destructive" role="alert">
            {t`Failed: ${ph({ error: tool.error })}`}
          </p>
        ) : null}
      </Section>
    </>
  );
  const now = useNow(running);
  const timing = toolTiming(tool, now);
  const actionTitle = getToolActionLabel(tool);
  return (
    <>
      {script ? (
        <>
          {/* A script reads as its source and what it printed, in full; the call's JSON is technical. */}
          <ScriptRunBody
            blocks={scriptBlocks}
            failure={tool.error}
            stopped={tool.state === 'cancelled'}
            taskName={scriptLabel(tool.input)}
            full
          />
          <TechnicalDetails title={t`Technical details`} contentClassName="mt-2 grid gap-3">
            {raw}
          </TechnicalDetails>
        </>
      ) : (
        raw
      )}
      {timing.startups.length > 0 ? (
        <Section title={t`Startup`}>
          <ul className="divide-y divide-border/50 text-menu" data-slot="activity-startups-list">
            {timing.startups.map((startup, index) => {
              const overlapped = startupOverlappedWait(startup, timing.waits);
              return (
                <li
                  key={`${startup.component}-${startup.started_at ?? index}`}
                  className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-1.5 first:pt-0 last:pb-0"
                >
                  <span className="font-medium text-foreground">{formatStartupLabel(startup)}</span>
                  {overlapped ? (
                    <span className="text-muted-foreground">{t`started while you decided`}</span>
                  ) : null}
                  <span className="ml-auto font-mono text-caption text-muted-foreground tabular-nums">
                    {formatTimingSpan(startup.duration_ms)}
                  </span>
                </li>
              );
            })}
          </ul>
        </Section>
      ) : null}
      {timing.waits.length > 0 ? (
        <Section title={t`Approval waits`}>
          <ul className="divide-y divide-border/50 text-menu" data-slot="activity-waits-list">
            {timing.waits.map((wait, index) => (
              <li
                key={wait.permission_id || `${wait.opened_at}-${index}`}
                className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-1.5 first:pt-0 last:pb-0"
              >
                <span className="font-medium text-foreground">
                  {formatApprovalTarget(wait, actionTitle)}
                </span>
                <span className="text-muted-foreground">{formatApprovalGrant(wait.grant)}</span>
                <span className="ml-auto font-mono text-caption text-muted-foreground tabular-nums">
                  {formatTimingSpan(wait.wait_ms)}
                </span>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      <Section title={t`Ran by`}>
        <KeyValueGrid items={ranBy} />
      </Section>
    </>
  );
}

function TurnDetail({
  item,
  source,
  workspaceId,
  onOpenTab,
}: {
  item: ActivityItem;
  source: WorkbenchActivitySource;
  workspaceId: string;
  onOpenTab: (tab: WorkbenchTab) => void;
}) {
  const steps = item.steps ?? [];
  return (
    <>
      {item.run?.summary ? <p className="text-ui">{item.run.summary}</p> : null}
      <Section title={t`Steps (${ph({ count: steps.length })})`}>
        <div aria-label={t`Steps`} className="grid" role="list">
          {steps.map((step) => {
            const row = toolActivityItem(step);
            const open = () => onOpenTab(activityTab(row, source.sessionId, workspaceId));
            return (
              <div key={step.id} role="listitem">
                <ListRow
                  aria-label={`${row.name}, ${row.status}`}
                  className="cursor-pointer text-menu"
                  columns={<MetaValue width={64}>{row.trailing}</MetaValue>}
                  onClick={open}
                  onKeyDown={(event) => {
                    if (event.key !== 'Enter' && event.key !== ' ') return;
                    event.preventDefault();
                    open();
                  }}
                  role="button"
                  status={
                    row.running ? (
                      <StatusIndicator display="column" label={t`Running`} tone="running" />
                    ) : row.failed ? (
                      <CircleXIcon
                        aria-label={t`Failed`}
                        className="size-3.5 text-destructive"
                        role="img"
                      />
                    ) : (
                      <CheckIcon
                        aria-label={t`Done`}
                        className="size-3.5 text-success"
                        role="img"
                      />
                    )
                  }
                  tabIndex={0}
                  title={row.name}
                />
              </div>
            );
          })}
        </div>
      </Section>
    </>
  );
}

function TaskDetail({
  item,
  source,
  onOpenSubagent,
}: {
  item: ActivityItem;
  source: WorkbenchActivitySource;
  onOpenSubagent: DetailProps['onOpenSubagent'];
}) {
  const { process, subagent } = item;
  const now = useNow(item.running);
  const facts: KeyValueItem[] = [
    { label: t`State`, value: item.status },
    ...(process?.task_kind ? [{ label: t`Kind`, value: process.task_kind }] : []),
    ...(process?.host ? [{ label: t`Host`, value: process.host, mono: true }] : []),
    ...(process?.progress
      ? [
          {
            label: t`Progress`,
            value:
              taskProgressLabel(process.progress, process.task_kind, process.error_reason) || '',
          },
        ]
      : []),
    ...(() => {
      if (!item.tool) return [];
      const timing = toolTiming(item.tool, now);
      if (timing.waitMs > 0) {
        return [
          ...(timing.runMs !== undefined
            ? [{ label: t`Run time`, value: formatTimingSpan(timing.runMs) }]
            : []),
          { label: t`Waiting for you`, value: formatTimingSpan(timing.waitMs) },
          ...(timing.totalMs !== undefined
            ? [{ label: t`Total time`, value: formatTimingSpan(timing.totalMs) }]
            : []),
          ...timing.waits.map((wait) => ({
            label: formatApprovalTarget(wait, item.name),
            value: `${formatApprovalGrant(wait.grant)}, ${formatTimingSpan(wait.wait_ms)}`,
          })),
        ];
      }
      return timing.runMs !== undefined
        ? [{ label: t`Took`, value: compactDuration(timing.runMs) }]
        : [];
    })(),
  ].filter((fact) => fact.value !== '');
  const log = [process?.activity, process?.error_reason].filter(Boolean).join('\n');
  const result = process?.result?.answer ?? process?.result?.answer_excerpt ?? subagent?.result;
  return (
    <>
      {process?.description || subagent?.task ? (
        <p className="text-ui whitespace-pre-wrap">{process?.description ?? subagent?.task}</p>
      ) : null}
      <KeyValueGrid items={facts} />
      {log ? (
        <Section title={t`Log`}>
          <Mono label={t`Log`} text={log} />
        </Section>
      ) : null}
      {result ? (
        <Section title={t`Result`}>
          <Mono label={t`Result`} text={result} />
        </Section>
      ) : null}
      <Section title={t`Controls`}>
        <AsyncTaskList
          compact
          onControlTask={source.onControlTask}
          onOpenFlow={source.onOpenFlow}
          onOpenRun={source.onOpenRun}
          onOpenSubagent={onOpenSubagent}
          processes={process ? [process] : []}
          subagents={subagent ? [subagent] : []}
        />
      </Section>
    </>
  );
}

function InteractionDetail({
  interaction,
  pending,
}: {
  interaction: PendingInteraction;
  pending: boolean;
}) {
  const question = interaction.kind === 'question';
  return (
    <>
      {interaction.prompt ? (
        <p className="text-ui whitespace-pre-wrap">{interaction.prompt}</p>
      ) : null}
      <KeyValueGrid
        items={[
          { label: t`State`, value: stateWord(interaction.status) },
          ...(interaction.source.tool_name
            ? [{ label: t`Asked by`, value: interaction.source.tool_name, mono: true }]
            : []),
          { label: t`Asked`, value: formatDateTime(interaction.created_at) },
        ]}
      />
      {question && pending ? <OpenQuestionList questions={[interaction]} /> : null}
    </>
  );
}
