import type { ToolInvocation } from '@clio/core/v3';
import { createElement, Fragment, useState, type ReactNode } from 'react';
import { CheckIcon, CopyIcon, OctagonMinusIcon, ShieldQuestionIcon } from 'lucide-react';
import { Button } from '@clio/view-kit/react/button';
import { CollapsibleTrigger } from '@clio/view-kit/react/collapsible';
import { copyText } from '@clio/view-kit/react/clipboard';
import { formatDuration } from '@clio/view-kit/react/format';
import { formatToolElapsed, type ToolTiming } from './use-tool-duration';
import { listSeparator } from '@clio/view-kit/react/locale-format';
import { toolKindIcon } from '@/lib/tool-kind-icons';
import { cn } from '@clio/view-kit/react/cn';
import {
  getToolActionLabel,
  getToolFailureDetail,
  getToolStatus,
  getToolInterruptionDetail,
  hasCapturedToolOutput,
} from './tool-presentation';
import { PresentationLink } from './presentation-link';
import { toolDecline } from './tool-declined';
import { toolWorkspaceRefusal } from './sandbox-boundary';
import { toolResultRecord } from './tool-result-shared';
import type { ToolOperation } from './tool-operation';
import { clioStatusLabel } from '@clio/view-kit/react/status';
import { humanFailureText } from './composer-failure';
import { ActivityDisclosure, ActivityRow } from './activity-row';
import { NamedTooltip } from '@clio/view-kit/react/icon-button';
import { StatusIndicator, type StatusTone } from '@clio/view-kit/react/status-indicator';
import { ph, plural, t } from '@lingui/core/macro';

const ARGUMENT_CLASS = 'font-mono text-label text-muted-foreground no-underline hover:underline';
const PROSE_SUBJECT =
  /^operation-(?:instruction|description|purpose|label|title|task|prompt|goal|question)$/u;
const AGENT_LINK_CLASS =
  'max-w-[16rem] truncate text-menu font-medium text-accent-foreground underline decoration-accent-foreground/40 underline-offset-2';

/** One tool call as an activity row: name, argument, outcome, then fixed right columns. */
export function ToolCompactRow({
  tool,
  operation,
  attention,
  badge,
  duration,
  timing,
  expanded,
  surface = 'transcript',
  onOpenFlow,
  onExpandedChange,
  info,
  waiting,
  control,
  recapTitle,
  recapLeads,
  nestedFailedCount = 0,
}: {
  tool: ToolInvocation;
  operation: ToolOperation;
  /** The recap's hover when it says more than its words (why an image did not reach the model). */
  recapTitle?: string;
  /** The recap is the row's result and keeps its room before the argument. */
  recapLeads?: boolean;
  /** Failed nested calls made inside this call (for example a failing tool call inside Run Python). */
  nestedFailedCount?: number;
  attention?: ReactNode;
  /** The call is paused on the user: the "waiting for you" outcome that jumps to the card. */
  waiting?: ReactNode;
  /** A control the person can use on the running call, in its outcome's place. */
  control?: ReactNode;
  /** The 58px badge column: Sandbox or Blocked. */
  badge?: ReactNode;
  duration?: number;
  timing?: ToolTiming;
  expanded: boolean;
  surface?: 'transcript' | 'evidence';
  onOpenFlow?: () => void;
  onExpandedChange?: (open: boolean) => void;
  /** The ⓘ technical-details control. */
  info?: ReactNode;
}) {
  const status = getToolStatus(tool);
  const active = status === 'pending' || status === 'running';
  const nestedFailed = !waiting && !active && status === 'succeeded' && nestedFailedCount > 0;
  const success = status === 'succeeded' && !nestedFailed;
  const interrupted = status === 'interrupted';
  const cancelled = status === 'cancelled';
  // A call the person refused folds into the spec's decision row: "Denied · target · you denied it".
  const denied = !waiting && status === 'denied';
  // A no to what the call asked is the person's answer: muted, never a failure or a stop.
  const declined = !waiting && !denied && Boolean(toolDecline(tool));
  const failure = declined
    ? undefined
    : (interrupted ? getToolInterruptionDetail(tool) : undefined) || getToolFailureDetail(tool);
  // The status mark's name and the outcome's hover read as a sentence; a trace or a
  // validation dump stays in the expanded call and its technical details.
  const failureText = failure
    ? (humanFailureText(failure) ??
      (/validation errors? for /i.test(failure) ? t`Its arguments were not valid.` : undefined))
    : undefined;
  const action = operation.action || getToolActionLabel(tool);
  // A question still waiting on the person is work in progress, even when its
  // call has already returned, so the row never shows a done mark beside it.
  const statusLabel = waiting
    ? t`Waiting for you`
    : tool.writing?.state === 'writing' && active
      ? t({ message: 'Writing', context: 'the agent types what it gives a tool' })
      : denied
        ? t`Denied`
        : declined
          ? t`You declined`
          : interrupted
            ? failure || clioStatusLabel(status)
            : cancelled
              ? t`Stopped`
              : status === 'unknown'
                ? hasCapturedToolOutput(tool)
                  ? t`Interrupted by restart; output was captured`
                  : t`Interrupted by restart; no result`
                : nestedFailed
                  ? plural(nestedFailedCount, {
                      one: '# nested call failed',
                      other: '# nested calls failed',
                    })
                  : failureText
                    ? t`${ph({ status: clioStatusLabel(status) })}: ${failureText}`
                    : clioStatusLabel(status);
  const tone: StatusTone = waiting
    ? 'running'
    : interrupted || cancelled || denied || declined
      ? 'stopped'
      : active
        ? 'running'
        : success
          ? 'success'
          : status === 'unknown' || status === 'degraded'
            ? 'warning'
            : 'error';
  const argument = operation.subjects.length ? (
    <>
      {operation.subjects.map((subject, index) => (
        <Fragment key={`${subject.id}-${index}`}>
          {/* key=value arguments are a list of settings, not a clause: commas, never "and". */}
          {index
            ? listSeparator({
                last:
                  index === operation.subjects.length - 1 && !subject.id.startsWith('argument-'),
              })
            : null}
          {onOpenFlow && index === 0 ? (
            <Button
              variant="link"
              // A block of its own, so a long target ends in … instead of being cut mid-glyph.
              // It opens the run, yet reads as the argument it is, like every other row's.
              className={cn(
                'inline-block h-auto min-w-0 max-w-full truncate p-0 align-bottom font-normal',
                ARGUMENT_CLASS,
              )}
              onClick={onOpenFlow}
            >
              {subject.label || subject.text}
            </Button>
          ) : subject.type === 'link' ? (
            <PresentationLink block={subject} compact className={ARGUMENT_CLASS} />
          ) : PROSE_SUBJECT.test(subject.id) ? (
            // A sentence (a script's description, an instruction) reads in the text face.
            <span className="font-sans">{subject.label || subject.text}</span>
          ) : (
            subject.label || subject.text
          )}
        </Fragment>
      ))}
      {operation.qualifier ? ` ${operation.qualifier}` : null}
    </>
  ) : operation.qualifier ? (
    operation.qualifier
  ) : onOpenFlow ? (
    <Button
      variant="link"
      className="h-auto p-0 text-menu font-medium text-accent-foreground underline decoration-primary/45 underline-offset-[3px]"
      onClick={onOpenFlow}
    >
      {t`Open run`}
    </Button>
  ) : undefined;
  // One assignment reads as the spec's delegate row: Delegate, the agent as a link, the task.
  const delegate =
    operation.kind === 'assignments' && operation.tasks?.length === 1
      ? operation.tasks[0]
      : undefined;
  const delegateLink = delegate ? (
    delegate.subject.type === 'link' ? (
      <PresentationLink block={delegate.subject} compact className={AGENT_LINK_CLASS} />
    ) : (
      <span className={AGENT_LINK_CLASS}>{delegate.subject.label || delegate.subject.text}</span>
    )
  ) : undefined;
  const argumentTitle = operation.subjects
    .map((subject) => subject.text || subject.uri || subject.label)
    .filter(Boolean)
    .join(', ');
  // A failure is named in words, not only by its mark's colour; success stays quiet and a
  // partial outcome is counted in words by the operation's own metadata.
  const failureWord =
    !waiting &&
    !denied &&
    !declined &&
    !active &&
    !success &&
    !(status === 'degraded' && operation.metadata)
      ? nestedFailed
        ? plural(nestedFailedCount, { one: '# call failed', other: '# calls failed' })
        : cancelled
          ? t({ message: 'stopped', context: 'tool outcome' })
          : interrupted
            ? t({ message: 'interrupted', context: 'tool outcome' })
            : (exitCodeOf(tool) ?? outcomeWord(status, tool))
      : undefined;
  // A narrow row drops the metadata, and its mark alone would be left to say it.
  const narrowWord =
    !waiting && status === 'degraded' && operation.metadata ? outcomeWord(status, tool) : undefined;
  const outcome =
    waiting || failureWord || narrowWord || denied || declined || control ? (
      <>
        {waiting}
        {control}
        {declined ? (
          <span data-slot="tool-outcome" className="text-muted-foreground">
            {t({ message: 'you declined', context: 'tool outcome' })}
          </span>
        ) : null}
        {denied ? (
          <span data-slot="tool-outcome" className="text-warning">
            {toolWorkspaceRefusal(tool)?.outcome ||
              tool.presentation?.blocks.find((block) => block.id === 'permission-decision')?.text ||
              t`you denied it`}
          </span>
        ) : null}
        {narrowWord ? (
          <span
            data-slot="tool-outcome"
            className="hidden text-warning @max-[480px]/activity:inline"
          >
            {narrowWord}
          </span>
        ) : null}
        {failureWord ? (
          <span
            data-slot="tool-outcome"
            className={
              cancelled || interrupted
                ? 'text-muted-foreground'
                : status === 'unknown' || status === 'degraded'
                  ? 'text-warning'
                  : 'text-destructive'
            }
          >
            {failureWord}
          </span>
        ) : null}
      </>
    ) : undefined;
  const copyValue = copyTarget(operation);
  const openSubject = operation.subjects.find(
    (subject) => subject.type === 'link' && subject.target && subject.target !== 'url',
  );
  return (
    <ActivityRow
      className={cn('flex-1', surface === 'evidence' && 'h-8')}
      open={expanded}
      onOpenChange={operation.expandable ? onExpandedChange : undefined}
      disclosure={
        operation.expandable ? (
          <ActivityDisclosure
            open={expanded}
            label={
              expanded
                ? denied
                  ? t`Collapse denied ${ph({ action })}`
                  : t`Collapse ${ph({ action })}`
                : denied
                  ? t`Expand denied ${ph({ action })}`
                  : t`Expand ${ph({ action })}`
            }
            asChildTrigger={(button) => <CollapsibleTrigger asChild>{button}</CollapsibleTrigger>}
          />
        ) : null
      }
      icon={
        denied ? <ShieldQuestionIcon aria-hidden="true" /> : createElement(toolKindIcon(tool.name))
      }
      name={
        <CollapsibleTrigger asChild>
          <button
            type="button"
            disabled={!operation.expandable}
            aria-label={
              denied
                ? t`Show result for denied ${ph({ action })}`
                : t`Show result for ${ph({ action })}`
            }
            data-slot="tool-action-text"
            // The chevron is the row's tab stop; the name repeats it for the pointer.
            tabIndex={-1}
            className="cursor-pointer rounded-[3px] text-foreground outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:cursor-default"
          >
            {denied ? t`Denied` : action}
          </button>
        </CollapsibleTrigger>
      }
      link={delegateLink}
      // A denied call with no target still names what was refused: "Denied · <tool> · …".
      argument={delegate ? delegate.assignment : (argument ?? (denied ? action : undefined))}
      argumentTitle={(delegate ? delegate.assignment : argumentTitle) || undefined}
      recap={operation.metadata}
      recapTitle={
        recapTitle ?? (typeof operation.metadata === 'string' ? operation.metadata : undefined)
      }
      recapLeads={recapLeads}
      outcome={outcome}
      outcomeTone="muted"
      outcomeTitle={failureText}
      marks={attention}
      badge={badge}
      actions={
        copyValue || openSubject ? (
          <>
            {copyValue ? (
              <CopyAction value={copyValue.value} label={copyValue.label} />
            ) : (
              <span className="w-[22px]" />
            )}
            {openSubject ? (
              <span data-activity-action="open" className="grid size-[22px] place-items-center">
                <PresentationLink block={openSubject} compact iconOnly />
              </span>
            ) : null}
          </>
        ) : null
      }
      elapsed={(() => {
        const label = timing
          ? formatToolElapsed(timing, active)
          : duration !== undefined
            ? formatDuration(duration, 'elapsed')
            : undefined;
        if (!label) return null;
        return (
          <span
            data-slot="tool-duration"
            data-hint={
              timing?.waitMs || timing?.startupMs
                ? label
                : active
                  ? t`Elapsed time; updates while running`
                  : t`Execution time`
            }
          >
            {label}
          </span>
        );
      })()}
      status={
        <StatusIndicator
          tone={tone}
          label={statusLabel}
          display="column"
          mark="glyph"
          icon={
            denied ? (
              <OctagonMinusIcon aria-hidden="true" className="size-3.5 text-warning" />
            ) : undefined
          }
        />
      }
      info={info}
    />
  );
}

/** The copy hover action: the command, path or output the row names. */
export function CopyAction({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <NamedTooltip label={copied ? t`Copied` : label}>
      <Button
        variant="ghost"
        aria-label={label}
        data-activity-action="copy"
        className="size-[22px] rounded-[5px] p-0 text-muted-foreground hover:bg-hover hover:text-foreground [&_svg]:size-[13px]"
        onClick={() => {
          void copyText(value).then(() => {
            setCopied(true);
            window.setTimeout(() => setCopied(false), 1200);
          });
        }}
      >
        {copied ? (
          <CheckIcon aria-hidden="true" className="size-[13px]" />
        ) : (
          <CopyIcon aria-hidden="true" className="size-[13px]" />
        )}
      </Button>
    </NamedTooltip>
  );
}

function copyTarget(operation: ToolOperation): { value: string; label: string } | undefined {
  const command = operation.subjects.find((subject) => subject.id === 'operation-command');
  if (command?.text) return { value: command.text, label: t`Copy command` };
  const file = operation.subjects.find((subject) => subject.target === 'file');
  if (file?.uri || file?.text) return { value: file.uri || file.text || '', label: t`Copy path` };
  const first = operation.subjects[0];
  const text = first?.text || first?.uri || first?.label;
  return text ? { value: text, label: t`Copy` } : undefined;
}

function exitCodeOf(tool: ToolInvocation): string | undefined {
  const output = tool.output as Record<string, unknown> | undefined;
  const nested =
    output && typeof output === 'object'
      ? ((output.structuredContent as Record<string, unknown> | undefined) ??
        ((output.result as Record<string, unknown> | undefined)?.structuredContent as
          | Record<string, unknown>
          | undefined) ??
        output)
      : undefined;
  const code = nested?.exit_code;
  return typeof code === 'number' && code !== 0 ? t`exit ${code}` : undefined;
}

/** A failed call's status as plain words; never expose raw protocol state tokens. */
function outcomeWord(status: string, tool: ToolInvocation): string {
  if (status === 'unknown') {
    return hasCapturedToolOutput(tool)
      ? t({ message: 'interrupted; output captured', context: 'tool outcome' })
      : t({ message: 'interrupted; no result', context: 'tool outcome' });
  }
  // A function of the script that runs the agent, called after that script ended.
  if (status === 'failed' && toolResultRecord(tool.output)?.error === 'script_tools_offline')
    return t({ message: 'script not running', context: 'tool outcome' });
  if (status === 'failed') return t({ message: 'failed', context: 'tool outcome' });
  if (status === 'degraded') return t({ message: 'degraded', context: 'tool outcome' });
  if (status === 'denied') return t({ message: 'denied', context: 'tool outcome' });
  return status;
}
