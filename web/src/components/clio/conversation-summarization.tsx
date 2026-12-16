import type { CompactionTrigger, MessageBlock, PendingCompaction } from '@clio/core/v3';
import { MessagesSquareIcon, PackageIcon, ScrollTextIcon, TriangleAlertIcon } from 'lucide-react';
import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { InfoIcon } from '@/lib/icon-vocabulary';
import { transcriptMessagePreviews } from '@/lib/transcript-message-preview';
import { ActivityBody, ActivityDisclosure, ActivityNest, ActivityRow } from './activity-row';
import { BoundedResult } from './bounded-result';
import { GroundedMessageResponse } from './grounded-message-response';
import { humanizeProtocolValue } from './presentation-labels';
import { GoalNotice } from './goal-notice';
import { StateView } from './primitives/state-view';
import { useTranscriptDisclosure } from './transcript-disclosure-context';
import { TranscriptDivider } from './transcript-divider';
import { TranscriptMessagePreview } from './transcript-message-preview';
import { useTranscriptMessages } from './transcript-messages-context';
import { plural, t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';

type SummarizationBlock = Extract<MessageBlock, { type: 'injection' }>;
type NoticeBlock = Extract<MessageBlock, { type: 'notice' }>;

/** Who started a compaction, as the hover name of its line. */
function compactionTriggerHint(trigger: CompactionTrigger | undefined) {
  return trigger === 'auto' ? t`Started automatically` : trigger ? t`Requested` : undefined;
}

/**
 * The record of a compaction, where it happened: a divider across the
 * transcript, "Compacted here, 61 messages summarized", with a chevron that
 * always shows it opens. Open, it reads as what the agent works from now: its
 * system prompt, the summary (open, its first lines, with Show more opening
 * the whole summary in a window) and the turns it kept verbatim. Parts the
 * record does not carry say so instead of opening. Who started it is its hover
 * name.
 */
export function SummarizationInjection({
  block,
}: {
  block: SummarizationBlock;
  /** Retained for callers; the line names the compaction itself. */
  label?: string;
}) {
  const [expanded, setExpanded] = useTranscriptDisclosure(`summary:${block.id}`);
  const sectionRef = useRef<HTMLElement>(null);
  const revealRef = useRef(false);
  useEffect(() => {
    if (!expanded || !revealRef.current) return undefined;
    revealRef.current = false;
    // The virtualizer grows the scroll height and reconciles the pressed
    // disclosure's offset for a few frames after the record lays out; a scroll
    // before that settles is clamped or undone.
    let frame = 0;
    let last = '';
    let stable = 0;
    const attempt = (tries: number) => {
      frame = window.requestAnimationFrame(() => {
        const scroller = sectionRef.current?.closest<HTMLElement>('[role="log"]');
        const state = scroller ? `${scroller.scrollTop}:${scroller.scrollHeight}` : '';
        stable = state === last ? stable + 1 : 0;
        last = state;
        if (stable < 3 && tries < 60) return attempt(tries + 1);
        if (!revealCompactionRecord(sectionRef.current, tries >= 60)) attempt(tries + 1);
      });
    };
    attempt(0);
    return () => window.cancelAnimationFrame(frame);
  }, [expanded]);
  const compacted = stringList(block.metadata?.compacted_message_ids);
  const line = compacted.length
    ? plural(compacted.length, {
        one: 'Compacted here, # message summarized',
        other: 'Compacted here, # messages summarized',
      })
    : t`Compacted here, earlier messages summarized`;
  return (
    <section
      className="my-px min-w-0 max-w-full"
      data-slot="harness-injection"
      data-source="summarization"
      ref={sectionRef}
    >
      <TranscriptDivider
        data-slot="compaction-divider"
        icon={PackageIcon}
        onOpenChange={(next) => {
          revealRef.current = next;
          setExpanded(next);
        }}
        open={expanded}
        title={compactionTriggerHint(block.trigger)}
      >
        {line}
      </TranscriptDivider>
      {expanded ? <CompactionRecord block={block} /> : null}
    </section>
  );
}

/**
 * Bring an opened record above the composer. The divider stays in view when
 * the record is taller than the transcript. Returns false while the scroll
 * height cannot yet reach the record, unless `force`.
 */
function revealCompactionRecord(section: HTMLElement | null, force: boolean) {
  const scroller = section?.closest<HTMLElement>('[role="log"]');
  if (!section || !scroller) return true;
  const view = scroller.getBoundingClientRect();
  const rect = section.getBoundingClientRect();
  const inset = Number.parseFloat(getComputedStyle(scroller).scrollPaddingBottom) || 0;
  const delta = Math.min(rect.bottom - (view.bottom - inset), rect.top - view.top - 8);
  if (delta <= 0) return true;
  const room = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop;
  if (room < delta - 1 && !force) return false;
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  scroller.scrollBy({ top: delta, behavior: reduce ? 'auto' : 'smooth' });
  return true;
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : [];
}

function countLabel(count: number) {
  return plural(count, { one: '# message', other: '# messages' });
}

function CompactionRecord({ block }: { block: SummarizationBlock }) {
  const systemPrompt =
    typeof block.metadata?.system_prompt === 'string' ? block.metadata.system_prompt : '';
  const keptSent = Array.isArray(block.metadata?.kept_message_ids);
  const keptIds = stringList(block.metadata?.kept_message_ids);
  return (
    <ActivityNest label={t`What the agent kept`}>
      <CompactionSection
        id={`${block.id}:system`}
        icon={<ScrollTextIcon aria-hidden="true" />}
        name={t`System prompt`}
        absent={t`Not recorded`}
        absentTitle={t`The agent had not recorded its system prompt when this compaction ran`}
      >
        {systemPrompt ? (
          <pre className="max-h-80 overflow-auto p-3 font-mono text-meta leading-5 whitespace-pre-wrap">
            {systemPrompt}
          </pre>
        ) : null}
      </CompactionSection>
      <CompactionSection
        id={`${block.id}:summary`}
        icon={<PackageIcon aria-hidden="true" />}
        initiallyOpen
        name={t`Summary`}
        framed={false}
      >
        <div className="min-w-0 break-words text-sm" data-slot="compaction-summary">
          {/* Its first lines; Show more opens the whole summary in a window on top. */}
          <BoundedResult lines={8} title={t`Compaction summary`}>
            <GroundedMessageResponse>{block.text}</GroundedMessageResponse>
          </BoundedResult>
        </div>
      </CompactionSection>
      <CompactionSection
        id={`${block.id}:kept`}
        icon={<MessagesSquareIcon aria-hidden="true" />}
        name={t`Recent turns kept verbatim`}
        meta={keptIds.length ? countLabel(keptIds.length) : undefined}
        absent={keptSent ? t({ message: 'None', context: 'nothing kept' }) : t`Not recorded`}
        absentTitle={
          keptSent
            ? t`The summary replaced every earlier message`
            : t`This agent does not record which turns it kept`
        }
      >
        {keptIds.length ? <KeptTurns ids={keptIds} /> : null}
      </CompactionSection>
    </ActivityNest>
  );
}

function CompactionSection({
  id,
  icon,
  name,
  meta,
  absent,
  absentTitle,
  initiallyOpen = false,
  framed = true,
  children,
}: {
  id: string;
  icon: ReactNode;
  name: string;
  meta?: string;
  /** What the row says when the record does not carry this part. */
  absent?: string;
  absentTitle?: string;
  initiallyOpen?: boolean;
  framed?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useTranscriptDisclosure(`compaction:${id}`, initiallyOpen);
  const available = Boolean(children);
  return (
    <>
      <ActivityRow
        data-slot="compaction-section"
        disclosure={
          <ActivityDisclosure
            disabled={!available}
            label={open ? t`Collapse ${name}` : t`Expand ${name}`}
            open={available && open}
            onClick={() => setOpen(!open)}
          />
        }
        icon={icon}
        name={name}
        onOpenChange={available ? setOpen : undefined}
        open={available && open}
        outcome={available ? meta : absent}
        outcomeTitle={available ? undefined : absentTitle}
        outcomeTone="muted"
      />
      {available && open ? (
        <ActivityBody framed={framed} label={name}>
          {children}
        </ActivityBody>
      ) : null}
    </>
  );
}

function KeptTurns({ ids }: { ids: readonly string[] }) {
  const messages = useTranscriptMessages();
  const previews = useMemo(() => transcriptMessagePreviews(messages), [messages]);
  return (
    <ul className="divide-y divide-border">
      {ids.map((id) => {
        const preview = previews.get(id);
        return (
          <li className="px-3 py-2" key={id}>
            {preview ? (
              <TranscriptMessagePreview marked={false} preview={preview} />
            ) : (
              <span className="text-xs text-muted-foreground">{t`Not in this view`}</span>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * A compaction that produced no summary: one error line. Why, its typed code
 * and who started it are the line's hover name and its accessible text.
 */
function CompactionFailure({
  code,
  message,
  trigger,
}: {
  code?: string;
  message: string;
  trigger?: CompactionTrigger;
}) {
  const facts = [
    message || t`The service did not report why.`,
    code ? humanizeProtocolValue(code) : undefined,
    compactionTriggerHint(trigger),
  ].filter(Boolean);
  const factList = facts.join('. ');
  return (
    <div
      className="my-px w-fit min-w-0 max-w-full"
      data-slot="compaction-failed"
      data-hint={facts.join(' ? ')}
    >
      <StateView
        kind="error"
        size="row"
        title={
          <Trans>
            Earlier messages weren’t summarized
            <span className="sr-only">: {factList}</span>
          </Trans>
        }
      />
    </div>
  );
}

/**
 * A service notice from the transcript. A failed compaction's notice is its
 * durable record and looks exactly like the live failure row it replaces.
 */
export function TranscriptNotice({ block }: { block: NoticeBlock }) {
  if (block.source === 'goal') return <GoalNotice block={block} />;
  if (block.source === 'compaction_failed') {
    return <CompactionFailure code={block.code} message={block.text} trigger={block.trigger} />;
  }
  if (block.source === 'engine') {
    const severity = String(block.metadata?.severity ?? 'info');
    const count = typeof block.metadata?.count === 'number' ? block.metadata.count : 0;
    const title = count > 1 ? `${block.text} ×${count}` : block.text;
    return (
      <div className="my-px min-w-0 max-w-full" data-slot="transcript-notice">
        <StateView
          className={severity === 'warning' || severity === 'error' ? 'text-warning' : undefined}
          icon={InfoIcon}
          kind="marker"
          size="row"
          title={<span className="whitespace-pre-wrap">{title}</span>}
        />
      </div>
    );
  }
  const source = humanizeProtocolValue(block.source);
  return (
    <div className="my-px min-w-0 max-w-full" data-slot="transcript-notice" data-hint={block.text}>
      <StateView
        kind="marker"
        size="row"
        icon={TriangleAlertIcon}
        title={block.text ? `${source}: ${block.text}` : source}
        detail={block.code ? humanizeProtocolValue(block.code) : undefined}
      />
    </div>
  );
}

/**
 * A compaction in progress, in the place its summary will appear: a spinner
 * and "Summarizing earlier messages…", with who started it as its hover name.
 * A failure not yet (or never) recorded in the transcript shows its error
 * line here instead.
 */
export function ClioCompactionProgress({ compaction }: { compaction: PendingCompaction }) {
  if (compaction.status === 'failed') {
    return (
      <CompactionFailure
        code={compaction.error?.code}
        message={compaction.error?.message ?? ''}
        trigger={compaction.trigger}
      />
    );
  }
  return (
    <div
      className="my-px w-fit min-w-0 max-w-full"
      data-slot="compaction-progress"
      data-hint={compactionTriggerHint(compaction.trigger)}
    >
      <StateView kind="loading" size="row" title={t`Summarizing earlier messages…`} />
    </div>
  );
}
