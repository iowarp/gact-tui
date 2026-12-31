import { PLUGIN_CHANGE_INJECTION_SOURCE, type MessageBlock } from '@clio/core/v3';
import {
  AlertCircleIcon,
  EyeIcon,
  MessageSquareIcon,
  SyringeIcon,
  TerminalIcon,
} from 'lucide-react';
import { useContext, useMemo, useState } from 'react';
import { Dialog } from '@clio/view-kit/react/dialog';
import { ActivityBody, ActivityDisclosure, ActivityInfoButton, ActivityRow } from './activity-row';
import { CopyAction } from './tool-compact-row';
import { humanizeProtocolValue } from './presentation-labels';
import { useTranscriptDisclosure } from './transcript-disclosure-context';
import {
  injectionPresentation,
  summonServerLabel,
  taskNoticeLabel,
} from './injection-presentation';
import { callerName } from './tool-presentation';
import { jobsFromToolOutput } from '@/lib/job-snapshot';
import { BoundedResult } from './bounded-result';
import { GroundedMessageResponse } from './grounded-message-response';
import { ToolTerminalResult } from './tool-terminal-result';
import { ToolDetailsContent } from './tool-details-content';
import { PluginChangeInjection } from './conversation-plugin-change';
import { SummarizationInjection } from './conversation-summarization';
import { useQuestionAnswer } from './question-answer-context';
import { PresentationNavigation } from './presentation-navigation';
import { PresentationLink } from './presentation-link';
import { agentMessageName } from './agent-message-presentation';
import { usePluginNames } from '@/hooks/use-plugin-names';
import { behaviorSource } from '@/lib/plugin-card-text';
import { useLiveStore } from '@/store/live-store';
import { formatList } from '@clio/view-kit/react/locale-format';
import { useTranscriptPreviewLines } from '@/providers/appearance-provider';
import { t, ph } from '@lingui/core/macro';

type InjectionBlock = Extract<MessageBlock, { type: 'injection' }>;

// Context the harness writes as markdown reads as prose; its exact text stays in ⓘ.
const MARKDOWN_SOURCES = new Set(['memory', 'session_facts']);
// The row body's text size, headings included, so a "## Memory" title doesn't outsize its row.
const ROW_MARKDOWN =
  'text-ui leading-[1.55] [&_h1]:text-ui [&_h2]:text-ui [&_h3]:text-ui [&_h4]:text-ui [&_h1]:my-1.5 [&_h2]:my-1.5 [&_h3]:my-1.5 [&_h4]:my-1.5 [&_p]:my-1.5 [&_li]:my-0.5';

/**
 * Backslashes are literal (Windows paths), not markdown escapes. Session facts are
 * one fact per line, so each line stays its own paragraph.
 */
function rowMarkdown(source: string, text: string): string {
  const literal = text.replace(/\\/gu, '\\\\');
  return source === 'session_facts'
    ? literal.replace(/\n(?!\n|\s*[-*+] |\s*\d+\. )/gu, '\n\n')
    : literal;
}

const INJECTION_LABELS: Record<string, string> = {
  control: t`Assignment control`,
  goal_judgment: t`Goal judgment`,
  loop_wake: t`Loop wake`,
  schedule: t`Automation`,
  scheduled_wake: t`Scheduled wake`,
  task_completion: t`Background task completion`,
  earlier_turns: t`Recovered conversation context`,
  todos: t`Todo list reminder`,
  plan_mode: t`Plan mode`,
  plan: t`Session plan`,
  plan_stale: t`Plan not updated lately`,
  plan_person_edit: t`Plan edited by you`,
  view_save: t`File you saved from a view`,
  explore_nudge: t`Explore suggestion`,
  view_nudge: t`Visual view suggestion`,
  relay_run_view: t`Run view`,
  session_facts: t`Facts about this conversation`,
  child_report: t`Report instructions`,
  compaction_failed: t`Compaction failed`,
  compaction_skipped: t`Compaction skipped`,
  question_answer: t`Answer to a question`,
  plan_mode_short: t`Plan mode`,
  plan_truncated: t`Session plan (shortened)`,
  hook_defer: t`You chose to continue`,
  answer_hook: t`Answer of a plugin’s behavior`,
  mcp_elicitation: t`Question from a tool server`,
  mcp_app_context: t`Context from a tool's view`,
  replan: t`Replanning suggestion`,
  memory: t`Memory`,
  task_results: t`Results from background tasks`,
  task_result: t`Task result`,
  attention: t`Notice from a background task`,
  peer: t`Received message from an agent`,
  plugin_change: t`Plugins changed`,
  summon_server: t`Loaded tools you pointed this message at`,
  path_hint: t`Path suggestion`,
  circuit_breaker: t`Repeated-failure warning`,
  result_spilled: t`Large result saved to a file`,
  hook: t`Added by a plugin’s behavior`,
  summarization: t`Summarization`,
  variant_drafting: t`Drafting alternatives`,
  variant_advice: t`Advice for this draft`,
};

/**
 * A control notice by what it did, with the assignment it acted on as its argument:
 * "Continue after restart  Load the use-relay skill…". The text is the agent's own.
 */
function controlNotice(text: string): {
  label: string;
  argument?: string;
  note?: string;
  assignment?: string;
} {
  // The recorded notice leads with its control envelope line(s); the match ignores case.
  let body = text.replace(/^(?:\[clio:[^\]\n]*\]\s*|\[clio;[^\]]*\]\s*)+/iu, '').trim();
  let assignment: string | undefined;
  try {
    const parsed: unknown = body.startsWith('{') ? JSON.parse(body) : undefined;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const fields = parsed as Record<string, unknown>;
      body = typeof fields.text === 'string' ? fields.text.trim() : '';
      if (typeof fields.assignment === 'string' && fields.assignment.trim())
        assignment = fields.assignment.trim();
    }
  } catch {
    // Not a recorded payload: the notice is its own text.
  }
  const [label, note] = /^The service restarted\b/u.test(body)
    ? [
        t`Continue after restart`,
        t`The service restarted during this assignment. The agent continues from its saved context and checks what earlier operations did before retrying anything. No operation was repeated.`,
      ]
    : /^Resume this assignment\b/u.test(body)
      ? [
          t`Resume assignment`,
          t`The assignment was resumed. The agent checks the operations still running before retrying anything.`,
        ]
      : /^This is a linked restart\b/u.test(body)
        ? [
            t`Restart assignment`,
            t`The assignment was restarted with its saved context. The agent checks the last confirmed operations before repeating any.`,
          ]
        : [t`Assignment control`, body.startsWith('{') ? undefined : body || undefined];
  return { label, argument: assignment?.split('\n')[0], note, assignment };
}

type RunViewNotice = {
  state: 'waiting_for_frame' | 'failed';
  label: string;
  argument?: string;
  note?: string;
  path?: string;
  appError?: string;
  stderr?: string;
  logPath?: string;
};

/**
 * A run-view notice: either waiting for a declared output's first frame, or an
 * open failure with the app's own error text first, then bounded stderr and log path.
 */
function runViewNotice(text: string): RunViewNotice {
  const body = text.replace(/^(?:\[clio:[^\]\n]*\]\s*)+/iu, '').trim();
  try {
    const parsed: unknown = body.startsWith('{') ? JSON.parse(body) : undefined;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const fields = parsed as Record<string, unknown>;
      const output = typeof fields.output === 'string' ? fields.output.trim() : '';
      const path = typeof fields.path === 'string' ? fields.path.trim() : undefined;
      if (fields.state === 'waiting_for_frame') {
        const waitingStatus = t`no frames yet`;
        return {
          state: 'waiting_for_frame',
          label: t`Run view`,
          argument: output ? `${output} (${waitingStatus})` : waitingStatus,
          note: output
            ? t`Waiting for the first frame from ${ph({ output })}. The view will open once data is written.`
            : t`Waiting for the first frame. The view will open once data is written.`,
          path,
        };
      }
      const appError =
        typeof fields.app_error === 'string' && fields.app_error.trim()
          ? fields.app_error.trim()
          : undefined;
      const stderr =
        typeof fields.stderr === 'string' && fields.stderr.trim()
          ? fields.stderr.trim()
          : undefined;
      const logPath =
        typeof fields.log_path === 'string' && fields.log_path.trim()
          ? fields.log_path.trim()
          : undefined;
      const preview = appError?.split('\n')[0];
      return {
        state: 'failed',
        label: t`Run view could not open`,
        argument: output && preview ? `${output}: ${preview}` : output || preview,
        appError,
        stderr,
        logPath,
      };
    }
  } catch {
    // Legacy plain-text notice recorded before structured payloads.
  }
  const stderrMatch = /\n?Server stderr \(([^)]+)\):\n/u.exec(body);
  const appError = stderrMatch ? body.slice(0, stderrMatch.index).trim() : body;
  const logPath = stderrMatch?.[1]?.trim();
  const stderr = stderrMatch
    ? body.slice(stderrMatch.index + stderrMatch[0].length).trim()
    : undefined;
  return {
    state: 'failed',
    label: t`Run view could not open`,
    argument: appError.split('\n')[0],
    appError,
    stderr: stderr || undefined,
    logPath,
  };
}

/**
 * Show a recorded harness addition, retaining the exact text the agent
 * received. Every source reads as one quiet line, so `compact` (Activity)
 * needs no separate treatment.
 */
export function HarnessInjection({ block }: { block: InjectionBlock; compact?: boolean }) {
  return block.source === PLUGIN_CHANGE_INJECTION_SOURCE ? (
    <PluginChangeInjection block={block} />
  ) : block.source === 'summarization' ? (
    <SummarizationInjection block={block} />
  ) : (
    <RecordedInjection block={block} />
  );
}

/** Who gave a text of a plugin's behavior: "Ask first (Lab Safety)", one or several. */
function useBehaviorsOf(block: InjectionBlock): string {
  const { nameOf } = usePluginNames();
  const behaviors = block.source === 'hook' ? (block.metadata?.behaviors ?? []) : [];
  return formatList(
    behaviors.map(({ id, title, plugin }) => behaviorSource({ hook: id, title, plugin }, nameOf)),
    { and: true },
  );
}

function RecordedInjection({ block }: { block: InjectionBlock }) {
  const behaviors = useBehaviorsOf(block);
  const questionContext = useQuestionAnswer();
  const navigation = useContext(PresentationNavigation);
  const previewLines = useTranscriptPreviewLines();
  const [expanded, setExpanded] = useTranscriptDisclosure(`injection:${block.id}`);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const presentation = useMemo(
    () => injectionPresentation(block.source, block.text, questionContext?.interactions),
    [block.source, block.text, questionContext?.interactions],
  );
  const sessionTitle = useLiveStore((state) =>
    presentation?.senderSessionId
      ? state.entities.sessions[presentation.senderSessionId]?.title
      : undefined,
  );
  const sender = agentMessageName(
    presentation?.senderSessionId,
    navigation?.subagents,
    sessionTitle,
  );
  // A result notice is named by the call that started its task: "Run job: wing-bp4 finished".
  const notice = presentation?.task;
  const startedBy =
    notice && navigation?.tools
      ? Object.values(navigation.tools).find(
          (tool) => tool.execution_task?.handle === notice.handle,
        )
      : undefined;
  // When the originating tool call already renders a JobCard in this conversation,
  // repeating its terminal outcome as a separate "Run job failed/stopped" notice duplicates it.
  if (
    block.source === 'task_result' &&
    notice &&
    startedBy &&
    jobsFromToolOutput(startedBy.output).length > 0
  ) {
    return null;
  }
  // An open app's context names its server as the argument: "View context  paraview".
  const views =
    block.source === 'mcp_app_context'
      ? [...block.text.matchAll(/The person has the (.+?) view open \(opened by (.+?)\)/gu)]
      : [];
  const control = block.source === 'control' ? controlNotice(block.text) : undefined;
  const runView = block.source === 'relay_run_view' ? runViewNotice(block.text) : undefined;
  const label =
    (views.length ? t`View context` : undefined) ??
    (behaviors ? t`Added by ${behaviors}` : undefined) ??
    control?.label ??
    runView?.label ??
    (notice && startedBy
      ? taskNoticeLabel(notice.kind, notice.status, callerName(startedBy))
      : undefined) ??
    summonServerLabel(block) ??
    (presentation?.senderSessionId
      ? sender
        ? t`Received message from ${sender}`
        : t`Received message from an agent`
      : (presentation?.label ??
        INJECTION_LABELS[block.source] ??
        humanizeProtocolValue(block.source)));
  const Icon = runView
    ? EyeIcon
    : presentation
      ? presentation.terminal
        ? TerminalIcon
        : MessageSquareIcon
      : SyringeIcon;

  // The same row as a tool call or a thought: chevron, icon, name, then the fixed
  // right columns. An update has no duration or outcome; those columns stay empty.
  return (
    <Dialog open={detailsOpen} onOpenChange={setDetailsOpen}>
      <section
        className="min-w-0 max-w-full"
        data-slot="harness-injection"
        data-source={block.source}
      >
        <ActivityRow
          open={expanded}
          onOpenChange={setExpanded}
          disclosure={
            <ActivityDisclosure
              open={expanded}
              label={label}
              onClick={() => setExpanded(!expanded)}
            />
          }
          icon={<Icon aria-hidden="true" />}
          name={<span className="block truncate">{label}</span>}
          argument={
            views.length
              ? formatList(views.map((view) => view[1]!))
              : (control?.argument ?? runView?.argument)
          }
          argumentTitle={
            views.length
              ? formatList(
                  views.map(
                    (view) =>
                      t`${ph({ server: view[1]! })} view, opened by ${ph({ tool: view[2]! })}`,
                  ),
                )
              : runView?.argument
          }
          actions={
            <CopyAction
              value={
                control
                  ? [control.note, control.assignment].filter(Boolean).join('\n\n') || block.text
                  : runView
                    ? [
                        runView.note,
                        runView.appError,
                        runView.stderr ? `Server stderr:\n${runView.stderr}` : undefined,
                        runView.logPath ? `Full log: ${runView.logPath}` : undefined,
                      ]
                        .filter(Boolean)
                        .join('\n\n') || block.text
                    : (presentation?.text ?? block.text)
              }
              label={t`Copy ${label}`}
            />
          }
          elapsed={null}
          status={
            runView?.state === 'failed' ? (
              <AlertCircleIcon className="size-3.5 text-destructive" aria-label={t`Failed`} />
            ) : null
          }
          info={
            <ActivityInfoButton
              label={t`Technical details for ${label}`}
              hint={t`View the exact text added to the agent's context`}
              onClick={() => setDetailsOpen(true)}
            />
          }
        />
        {expanded ? (
          <ActivityBody label={label} framed={false} className="space-y-2">
            {presentation?.attribution ? (
              <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
                {presentation.attribution}
              </p>
            ) : null}
            {presentation?.terminal ? (
              <ToolTerminalResult
                block={presentation.terminal}
                saved={[]}
                lines={8}
                running={false}
              />
            ) : (
              <BoundedResult lines={block.source === 'peer' ? previewLines : 8} title={label}>
                {control ? (
                  // The notice in words and the assignment it acted on; the envelope and
                  // payload stay in Technical details.
                  <div className="space-y-2 text-ui leading-[1.55] [overflow-wrap:anywhere]">
                    {control.note ? <p>{control.note}</p> : null}
                    {control.assignment ? (
                      <div>
                        <p className="text-meta text-muted-foreground">{t`Assignment`}</p>
                        <p className="whitespace-pre-wrap">{control.assignment}</p>
                      </div>
                    ) : null}
                  </div>
                ) : runView ? (
                  <div className="space-y-2 text-ui leading-[1.55] [overflow-wrap:anywhere]">
                    {runView.note ? <p>{runView.note}</p> : null}
                    {runView.path ? (
                      <p className="font-mono text-meta text-muted-foreground">{runView.path}</p>
                    ) : null}
                    {runView.appError ? (
                      <p className="whitespace-pre-wrap">{runView.appError}</p>
                    ) : null}
                    {runView.stderr ? (
                      <div>
                        <p className="text-meta text-muted-foreground">{t`Server stderr`}</p>
                        <pre className="min-w-0 max-w-full whitespace-pre-wrap font-mono !text-label !leading-[1.55] [overflow-wrap:anywhere]">
                          {runView.stderr}
                        </pre>
                      </div>
                    ) : null}
                    {runView.logPath ? (
                      <p className="text-meta text-muted-foreground">
                        {t`Full log:`} <span className="font-mono">{runView.logPath}</span>
                      </p>
                    ) : null}
                  </div>
                ) : presentation?.format === 'markdown' ? (
                  <GroundedMessageResponse mode="static" className={ROW_MARKDOWN}>
                    {presentation.text}
                  </GroundedMessageResponse>
                ) : !presentation && MARKDOWN_SOURCES.has(block.source) ? (
                  <GroundedMessageResponse mode="static" className={ROW_MARKDOWN}>
                    {rowMarkdown(block.source, block.text)}
                  </GroundedMessageResponse>
                ) : presentation?.format === 'text' ? (
                  <div className="whitespace-pre-wrap text-ui leading-[1.55] [overflow-wrap:anywhere]">
                    {presentation.text}
                  </div>
                ) : (
                  <pre className="min-w-0 max-w-full whitespace-pre-wrap font-mono !text-label !leading-[1.55] [overflow-wrap:anywhere]">
                    {presentation?.text ??
                      (['task_result', 'peer', 'attention', 'question_answer'].includes(
                        block.source,
                      )
                        ? t`Recorded content is available in the information panel.`
                        : block.text)}
                  </pre>
                )}
              </BoundedResult>
            )}
            {presentation?.notice ? (
              <p className="text-sm text-muted-foreground">{presentation.notice}</p>
            ) : null}
            {presentation?.tasks?.map((task) => (
              <PresentationLink
                key={task.handle}
                block={{
                  id: `task-${task.handle}`,
                  type: 'link',
                  target: 'task',
                  uri: task.handle,
                  label:
                    presentation.tasks!.length > 1
                      ? t`Show ${ph({ label: task.label })} in Work`
                      : t`Show the script in Work`,
                }}
              />
            ))}
          </ActivityBody>
        ) : null}
        <ToolDetailsContent
          description={t`The exact text added to the agent's context.`}
          inline={false}
          title={t`${label}: Technical details`}
        >
          <pre className="min-h-0 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-4 font-mono text-label leading-[1.55] [overflow-wrap:anywhere]">
            {block.text}
          </pre>
        </ToolDetailsContent>
      </section>
    </Dialog>
  );
}
