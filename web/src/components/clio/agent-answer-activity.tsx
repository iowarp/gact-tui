import {
  isAgentNeeds,
  isConnectorOffer,
  isPluginOffer,
  type PendingInteraction,
} from '@clio/core/v3';
import {
  ArrowDownToLineIcon,
  ArrowUpToLineIcon,
  BotIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  FileIcon,
  MessageCircleQuestionIcon,
  RouteIcon,
  UserRoundIcon,
  WorkflowIcon,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode } from 'react';
import { Badge } from '@clio/view-kit/react/badge';
import { Button } from '@clio/view-kit/react/button';
import { formatDuration } from '@clio/view-kit/react/format';
import { ActivityBody, ActivityDisclosure, ActivityRow } from './activity-row';
import { StatusIndicator } from '@clio/view-kit/react/status-indicator';
import { ClioStatus, type ClioStatusValue } from '@clio/view-kit/react/status';
import { revealPendingInteraction } from './interaction-control';
import { humanizeProtocolValue } from './presentation-labels';
import { TechnicalDetails } from '@clio/view-kit/react/technical-details';
import { isAgentMcpInteraction, questionInteractionRequestLabel } from './agent-answer-domain';
import { useTranscriptDisclosure } from './transcript-disclosure-context';
import { ph, t } from '@lingui/core/macro';

/**
 * Scrolls the transcript reader straight to this interaction's card in the
 * pending-response tray and focuses its first control — the "link semantics"
 * alternative to hunting for a small, buried card. Only rendered while the
 * interaction is actually pending; it disappears the moment it is answered.
 * Appears on the full (non-compact) activity row only — the compact row has
 * no room for it and is not where a reader is expected to act from.
 */
function AnswerBelowLink({ interaction }: { interaction: PendingInteraction }) {
  const label = interaction.prompt ?? interaction.title;
  return (
    <Button
      aria-label={t`Answer below: ${label}`}
      className="h-auto gap-1 p-0 text-xs"
      onClick={() => revealPendingInteraction(interaction.id)}
      size="sm"
      type="button"
      variant="link"
    >
      <ArrowDownToLineIcon aria-hidden="true" className="size-3.5" />
      {t`Answer below`}
    </Button>
  );
}

/**
 * The spec's waiting outcome: "waiting for you" on the asking row, which jumps
 * to the answer card below. The word is the row's state, so it never wraps.
 * Before the call's interaction has loaded, the server's `pending` state alone
 * says it; there is no card to jump to yet.
 */
export function WaitingForYou({ interaction }: { interaction?: PendingInteraction }) {
  if (!interaction)
    return (
      <span className="text-warning" data-slot="activity-waiting">
        {t`waiting for you`}
      </span>
    );
  const label = interaction.prompt ?? interaction.title;
  const verb =
    interaction.kind === 'permission'
      ? t`Review below`
      : interaction.kind === 'connector_setup'
        ? isConnectorOffer(interaction.payload) ||
          isPluginOffer(interaction.payload) ||
          isAgentNeeds(interaction.payload)
          ? t`Choose below`
          : t`Set up below`
        : t`Answer below`;
  return (
    <button
      aria-label={`${verb}: ${label}`}
      className="rounded-[4px] text-warning outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring/50"
      data-slot="activity-waiting"
      onClick={() => revealPendingInteraction(interaction.id)}
      data-hint={verb}
      type="button"
    >
      {t`waiting for you`}
    </button>
  );
}

/** Quiet lifecycle attribution for a question routed to an agent. */
export function AgentAnswerActivity({
  interaction,
  compact = false,
}: {
  interaction: PendingInteraction;
  compact?: boolean;
}) {
  // A pending question is answered once, in the ask card above the composer;
  // the log keeps only its activity row.
  if (!isAgentMcpInteraction(interaction)) {
    return <HumanQuestionActivity compact={compact} interaction={interaction} />;
  }
  const answered = interaction.status === 'answered' && interaction.answered_by === 'agent';
  const fallback = interaction.routing_state === 'agent_elicitation_fallback_to_human';
  const fallbackPending = fallback && interaction.status === 'pending';
  const fallbackAnswered = fallback && interaction.status === 'answered';
  const requestLabel = questionInteractionRequestLabel(interaction);
  if (compact) {
    return (
      <span
        className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground"
        data-agent-question-state={
          fallbackPending
            ? 'fallback'
            : fallbackAnswered
              ? 'fallback-answered'
              : answered
                ? 'answered'
                : 'answering'
        }
      >
        <BotIcon aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="font-medium text-foreground/80">{requestLabel}</span>
        <span>
          {fallbackPending
            ? t`Needs your response`
            : fallbackAnswered
              ? t`You responded`
              : answered
                ? t`Agent responded`
                : t`Agent is answering`}
        </span>
        {!fallback ? (
          <span aria-hidden="true" className="sr-only">
            {answered ? t`Agent answered MCP request` : t`Agent is answering MCP request`}
          </span>
        ) : null}
      </span>
    );
  }

  const answers = answerEntries(interaction);
  const answerTask = interaction.payload?.agent_answer_task;
  const taskStatus =
    fallback && !answerTask
      ? 'unavailable'
      : answerTaskStatus(answerTask?.live_state ?? answerTask?.status);
  const taskTiming = answerTaskTiming(answerTask?.created_at, answerTask?.updated_at);
  return (
    <QuestionRow
      elapsed={taskTiming}
      interaction={interaction}
      outcome={
        fallbackPending ? (
          <WaitingForYou interaction={interaction} />
        ) : answered || fallbackAnswered ? undefined : (
          t`agent is answering`
        )
      }
      outcomeTone={fallbackPending ? 'warning' : 'muted'}
      status={
        fallbackPending
          ? { label: t`Waiting for you`, tone: 'running' }
          : answered || fallbackAnswered
            ? {
                label: fallbackAnswered ? t`You responded` : t`Agent responded`,
                tone: 'success',
              }
            : fallback
              ? { label: t`Agent could not complete the answer`, tone: 'warning' }
              : { label: t`Agent is answering`, tone: 'running' }
      }
      data-agent-question-state={
        fallbackPending
          ? 'fallback'
          : fallbackAnswered
            ? 'fallback-answered'
            : answered
              ? 'answered'
              : 'answering'
      }
      data-mcp-interaction-id={interaction.id}
      data-mcp-invocation-id={interaction.source.invocation_id}
      data-mcp-task-id={interaction.task_id}
      data-turn-activity={`interaction:${interaction.id}`}
    >
      <div className="flex flex-col gap-3 border-l-2 border-border pl-3 text-xs">
        <ActivityStep icon={MessageCircleQuestionIcon} title={requestLabel}>
          {interaction.prompt}
        </ActivityStep>
        <ActivityStep icon={WorkflowIcon} title={t`Agent answer turn`}>
          <div className="flex flex-wrap items-center gap-2">
            <ClioStatus className="py-0.5" value={taskStatus} />
            {taskTiming ? <span>{taskTiming}</span> : null}
          </div>
          {answerTask?.child_session_id ? (
            <span className="mt-1 block font-mono text-[0.625rem]">
              {answerTask.child_session_id}
            </span>
          ) : null}
        </ActivityStep>
        <ActivityStep
          icon={BotIcon}
          title={
            answered
              ? t`Agent responded`
              : fallback
                ? t`Agent answer attempt`
                : t`Agent is reading conversation context`
          }
        >
          {answered && answers.length > 0 ? (
            <dl className="mt-1 grid gap-x-2 gap-y-1 sm:grid-cols-[max-content_minmax(0,1fr)]">
              {answers.map((entry) => (
                <div className="contents" key={entry.key}>
                  <dt className="text-muted-foreground">{entry.label}</dt>
                  <dd className="break-words text-foreground/85">{entry.value}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </ActivityStep>
        {answered ? (
          <>
            <ActivityStep icon={CircleCheckIcon} title={t`Validated by MCP schema`} />
            <ActivityStep icon={ArrowUpToLineIcon} title={t`Answer returned to MCP`}>
              {t`The waiting request resumed with the accepted response.`}
            </ActivityStep>
          </>
        ) : null}
        {fallback ? (
          <>
            <ActivityStep
              icon={CircleAlertIcon}
              title={
                interaction.fallback_detail === 'agent_answer_schema_invalid'
                  ? t`Answer rejected by MCP schema`
                  : t`Agent could not complete the answer`
              }
            >
              {fallbackDescription(interaction.fallback_detail)}
              {interaction.fallback_detail ? (
                <TechnicalDetails className="mt-1" title={t`Technical details`}>
                  <code>{interaction.fallback_detail}</code>
                </TechnicalDetails>
              ) : null}
            </ActivityStep>
            {fallbackPending ? (
              <ActivityStep icon={RouteIcon} title={t`Routed to you`}>
                {t`The request remains available in the response stack.`}
                <div className="mt-1">
                  <AnswerBelowLink interaction={interaction} />
                </div>
              </ActivityStep>
            ) : null}
            {fallbackAnswered ? (
              <>
                <ActivityStep icon={CircleCheckIcon} title={t`You responded`}>
                  {answers.length > 0 ? (
                    <dl className="mt-1 grid gap-x-2 gap-y-1 sm:grid-cols-[max-content_minmax(0,1fr)]">
                      {answers.map((entry) => (
                        <div className="contents" key={entry.key}>
                          <dt className="text-muted-foreground">{entry.label}</dt>
                          <dd className="break-words text-foreground/85">{entry.value}</dd>
                        </div>
                      ))}
                    </dl>
                  ) : null}
                </ActivityStep>
                <ActivityStep icon={ArrowUpToLineIcon} title={t`Answer returned to MCP`}>
                  {t`The waiting request resumed with your accepted response.`}
                </ActivityStep>
              </>
            ) : null}
          </>
        ) : null}
      </div>
    </QuestionRow>
  );
}

function HumanQuestionActivity({
  interaction,
  compact,
}: {
  interaction: PendingInteraction;
  compact: boolean;
}) {
  const requestLabel = questionInteractionRequestLabel(interaction);
  const answers = answerEntries(interaction);
  const attachments = answerAttachments(interaction);
  const answered = interaction.status === 'answered';
  const cancelled = interaction.status === 'cancelled';
  const expired = interaction.status === 'expired';
  const declined = interaction.payload?.answer_metadata?.elicitation_action === 'decline';
  const isMcp = interaction.source.protocol === 'mcp';
  const stateLabel = answered
    ? declined
      ? t`Declined by you`
      : t`Answered by you`
    : cancelled
      ? t`Cancelled`
      : expired
        ? t`Expired`
        : t`Needs your response`;

  if (compact) {
    return (
      <span
        className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground"
        data-human-question-state={interaction.status}
      >
        <UserRoundIcon aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="font-medium text-foreground/80">{requestLabel}</span>
        <span>{answered && !declined ? t`You responded` : stateLabel}</span>
      </span>
    );
  }

  const activity = {
    'data-human-question-state': interaction.status,
    'data-interaction-id': interaction.id,
    'data-invocation-id': interaction.source.invocation_id,
    'data-task-id': interaction.task_id,
    'data-turn-activity': `interaction:${interaction.id}`,
  };
  if (interaction.status === 'pending') {
    // The spec's waiting row: one 28px line whose outcome jumps to the card below.
    const prompt = interaction.prompt ?? interaction.title;
    return (
      <ActivityRow
        {...activity}
        argument={prompt}
        argumentTitle={prompt}
        icon={<MessageCircleQuestionIcon aria-hidden="true" />}
        name={isMcp ? requestLabel : t`Question`}
        outcome={<WaitingForYou interaction={interaction} />}
        outcomeTone="warning"
        status={
          <StatusIndicator
            display="column"
            label={t`Waiting for you`}
            mark="glyph"
            tone="running"
          />
        }
      />
    );
  }

  return (
    <QuestionRow
      interaction={interaction}
      outcome={
        declined
          ? t({ message: 'you declined', context: 'tool outcome' })
          : cancelled
            ? t({ message: 'cancelled', context: 'question outcome' })
            : expired
              ? t({ message: 'expired', context: 'question outcome' })
              : undefined
      }
      outcomeTone="muted"
      status={
        answered && !declined
          ? { label: t`You responded`, tone: 'success' }
          : { label: declined ? t`You declined` : stateLabel, tone: 'stopped' }
      }
      {...activity}
    >
      <div className="flex flex-col gap-3 border-l-2 border-border pl-3 text-xs">
        <ActivityStep
          icon={MessageCircleQuestionIcon}
          title={isMcp ? requestLabel : t`Agent asked`}
        >
          {interaction.prompt}
        </ActivityStep>
        {answered ? (
          <>
            <ActivityStep
              icon={UserRoundIcon}
              title={declined ? t`You declined` : t`You responded`}
            >
              {answers.length > 0 ? (
                <dl className="mt-1 grid gap-x-2 gap-y-1 sm:grid-cols-[max-content_minmax(0,1fr)]">
                  {answers.map((entry) => (
                    <div className="contents" key={entry.key}>
                      <dt className="text-muted-foreground">{entry.label}</dt>
                      <dd className="break-words text-foreground/85">{entry.value}</dd>
                    </div>
                  ))}
                </dl>
              ) : null}
              {attachments.length > 0 ? (
                <ul aria-label={t`Attached files`} className="mt-1.5 flex flex-wrap gap-1.5">
                  {attachments.map((attachment, index) => (
                    <li key={`${attachment.name}:${index}`}>
                      <Badge className="max-w-full gap-1 font-normal" variant="outline">
                        <FileIcon aria-hidden="true" className="size-3 shrink-0" />
                        <span className="truncate">{attachment.name}</span>
                      </Badge>
                    </li>
                  ))}
                </ul>
              ) : null}
            </ActivityStep>
            {isMcp && interaction.payload?.mode === 'form' && !declined ? (
              <ActivityStep icon={CircleCheckIcon} title={t`Validated by MCP schema`} />
            ) : null}
            {isMcp ? (
              <ActivityStep icon={ArrowUpToLineIcon} title={t`Response returned to MCP`}>
                {t`The waiting request resumed with your response.`}
              </ActivityStep>
            ) : null}
          </>
        ) : null}
        {cancelled || expired ? (
          <ActivityStep
            icon={CircleAlertIcon}
            title={cancelled ? t`You cancelled the request` : t`The request expired`}
          />
        ) : null}
      </div>
    </QuestionRow>
  );
}

type QuestionStatus = {
  label: string;
  tone: 'success' | 'stopped' | 'running' | 'warning';
};

/**
 * A question the agent asked, once it no longer waits on the person: one row,
 * "Asked a question" and the question, like a call. Opening it shows how the
 * question went (what was asked, the answer, where it was returned).
 */
function QuestionRow({
  interaction,
  outcome,
  outcomeTone,
  elapsed,
  status,
  children,
  ...rest
}: {
  interaction: PendingInteraction;
  outcome?: ReactNode;
  outcomeTone: 'muted' | 'warning';
  elapsed?: string;
  status: QuestionStatus;
  children: ReactNode;
} & Record<`data-${string}`, string | undefined>) {
  const [open, setOpen] = useTranscriptDisclosure(`question:${interaction.id}`, false);
  const name = t`Asked a question`;
  const question = interaction.prompt || interaction.title;
  return (
    <div className="min-w-0" data-slot="question-row" {...rest}>
      <ActivityRow
        argument={question}
        argumentTitle={question}
        disclosure={
          <ActivityDisclosure
            label={open ? t`Collapse ${ph({ label: name })}` : t`Expand ${ph({ label: name })}`}
            open={open}
            onClick={() => setOpen(!open)}
          />
        }
        elapsed={
          elapsed ? <span data-hint={t`Time the agent took to answer`}>{elapsed}</span> : null
        }
        icon={<MessageCircleQuestionIcon aria-hidden="true" />}
        name={name}
        onOpenChange={setOpen}
        open={open}
        outcome={outcome}
        outcomeTone={outcomeTone}
        status={
          <StatusIndicator display="column" label={status.label} mark="glyph" tone={status.tone} />
        }
      />
      {open ? (
        <ActivityBody framed={false} label={question}>
          {children}
        </ActivityBody>
      ) : null}
    </div>
  );
}

function ActivityStep({
  children,
  icon: Icon,
  title,
}: {
  children?: ReactNode;
  icon: LucideIcon;
  title: string;
}) {
  return (
    <div className="grid grid-cols-[1rem_minmax(0,1fr)] gap-2">
      <Icon aria-hidden="true" className="mt-0.5 size-3.5 text-muted-foreground" />
      <div className="min-w-0">
        <div className="font-medium text-foreground/90">{title}</div>
        {children ? (
          <div className="mt-0.5 break-words text-muted-foreground">{children}</div>
        ) : null}
      </div>
    </div>
  );
}

interface AnswerEntry {
  key: string;
  label: string;
  value: string;
}

function answerEntries(interaction: PendingInteraction): AnswerEntry[] {
  const values = interaction.payload?.answer_metadata;
  if (!values) return [];
  const options = interaction.payload?.options ?? [];
  const optionLabels = new Map(options.map((option) => [String(option.value), option.label]));
  const selectedOptions = Array.isArray(values.selected_options) ? values.selected_options : [];
  const entries: AnswerEntry[] = [];

  if (selectedOptions.length > 0) {
    entries.push({
      key: 'selected-options',
      label: selectedOptions.length === 1 ? t`Selected` : t`Selected options`,
      value: selectedOptions
        .map((value) => optionLabels.get(String(value)) ?? formatAnswerValue(value))
        .join(', '),
    });
  }

  const answer = formatAnswerValue(values.answer);
  const repeatsSelection =
    selectedOptions.length > 0 &&
    (answer === entries[0]?.value || answer === selectedOptions.map(formatAnswerValue).join(', '));
  if (
    values.answer !== undefined &&
    values.answer !== null &&
    values.answer !== '' &&
    !repeatsSelection
  ) {
    entries.push({
      key: 'answer',
      label: selectedOptions.length > 0 ? t`Comment` : t`Response`,
      value: formatAnswerValue(values.answer),
    });
  }

  if (isRecord(values.option_comments)) {
    Object.entries(values.option_comments).forEach(([optionValue, comment], index) => {
      if (comment === undefined || comment === null || comment === '') return;
      const optionLabel = optionLabels.get(optionValue) ?? optionValue;
      entries.push({
        key: `option-comment:${optionValue}:${index}`,
        label: t`Comment on ${optionLabel}`,
        value: formatAnswerValue(comment),
      });
    });
  }

  Object.entries(values)
    .filter(
      ([key]) =>
        key !== 'elicitation_action' &&
        key !== 'selected_options' &&
        key !== 'answer' &&
        key !== 'option_comments' &&
        key !== 'attachments' &&
        key !== 'queued_message_id' &&
        key !== 'answer_message_id',
    )
    .forEach(([key, value], index) =>
      entries.push({
        key: `metadata:${key}:${index}`,
        label: humanizeProtocolValue(key),
        value: formatAnswerValue(value),
      }),
    );
  return entries;
}

/** Files the person attached to a composer-message answer, as recorded by the service. */
function answerAttachments(interaction: PendingInteraction): Array<{ name: string }> {
  const rows = interaction.payload?.answer_metadata?.attachments;
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((row) =>
    isRecord(row) ? [{ name: String(row.name || row.media_type || 'Attachment') }] : [],
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function formatAnswerValue(value: unknown): string {
  if (Array.isArray(value)) return value.map(formatAnswerValue).join(', ');
  if (value === null || value === undefined) return t`Not provided`;
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

function answerTaskStatus(value: string | undefined): ClioStatusValue {
  if (value === 'queued' || value === 'running' || value === 'completed') return value;
  if (value === 'failed' || value === 'cancelled') return value;
  return value ? 'unknown' : 'pending';
}

function answerTaskTiming(createdAt: string | undefined, updatedAt: string | undefined): string {
  if (!createdAt || !updatedAt) return '';
  const elapsed = new Date(updatedAt).getTime() - new Date(createdAt).getTime();
  if (!Number.isFinite(elapsed) || elapsed < 0) return '';
  return formatDuration(elapsed, 'tenths');
}

function fallbackDescription(detail: string | undefined): string {
  if (detail === 'agent_answer_schema_invalid') {
    return t`The proposed values did not satisfy the schema supplied by the MCP server.`;
  }
  if (detail === 'agent_answer_timeout') return t`The answer turn did not finish in time.`;
  if (detail === 'agent_declined') return t`The conversation did not establish a confident answer.`;
  if (detail === 'agent_answer_unparseable')
    return t`The answer turn did not return structured values.`;
  return t`The automatic answer path stopped before MCP accepted a response.`;
}
