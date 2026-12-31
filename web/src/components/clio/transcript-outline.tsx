import type { AttentionAvailable, Message } from '@clio/core/v3';
import { useVirtualizer } from '@tanstack/react-virtual';
import { BookmarkIcon, ListTreeIcon } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card';
import { Popover, PopoverContent, PopoverTrigger } from '@clio/view-kit/react/popover';
import { type AttentionMinimapMark, attentionMinimapMarks } from '@/lib/attention-minimap-marks';
import { formatSharePercent } from '@/lib/attention-text';
import {
  transcriptMessagePreviews,
  type TranscriptMessagePreview as Preview,
} from '@/lib/transcript-message-preview';
import { cn } from '@clio/view-kit/react/cn';
import { ListRow } from './primitives/list-row';
import { TranscriptMessagePreview } from './transcript-message-preview';
import { t } from '@lingui/core/macro';

interface ClioTranscriptOutlineProps {
  activeIndex: number;
  /** While attention mode is shown, every row states its share of the attention. */
  attention?: AttentionAvailable;
  messages: readonly Message[];
  onJump: (index: number) => void;
  markedMessageIds?: ReadonlySet<string>;
  markingMessageId?: string;
  onMarkMessage?: (messageId: string, marked: boolean) => Promise<void>;
  /** Open filtered to marked messages only (used by the bookmark button at the top of the minimap rail). */
  markedOnly?: boolean;
  /** Render the trigger inline inside the minimap rail rather than floating at top-left. */
  inRail?: boolean;
}

type NavigationProps = Omit<ClioTranscriptOutlineProps, 'attention' | 'markedOnly' | 'inRail'> & {
  heat: ReadonlyMap<number, AttentionMinimapMark> | undefined;
  previews: ReadonlyMap<string, Preview>;
};

/**
 * The transcript outline popover: a button opening a virtualized list of
 * messages, filterable to marked ones. Used at narrow widths when there is no
 * left gutter for the minimap rail, and as the Marked bookmark button at the
 * top of the rail when messages are bookmarked.
 */
export function ClioTranscriptOutline({
  activeIndex,
  attention,
  messages,
  onJump,
  markedOnly = false,
  inRail = false,
  ...marks
}: ClioTranscriptOutlineProps) {
  const previews = useMemo(() => transcriptMessagePreviews(messages), [messages]);
  const heat = useMemo(
    () =>
      attention
        ? new Map(
            attentionMinimapMarks(attention, messages).map((mark) => [mark.messageIndex, mark]),
          )
        : undefined,
    [attention, messages],
  );
  const [outlineOpen, setOutlineOpen] = useState(false);
  const [onlyMarked, setOnlyMarked] = useState(markedOnly);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!outlineOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOutlineOpen(false);
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target) || triggerRef.current?.contains(target)) return;
      setOutlineOpen(false);
    };
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('pointerdown', onPointerDown, true);
    };
  }, [outlineOpen]);
  const count = messages.filter((message) => marks.markedMessageIds?.has(message.id)).length;
  const label = markedOnly ? t`Marked messages` : t`Transcript outline`;
  const triggerName = markedOnly
    ? t`Open marked messages (${count})`
    : heat
      ? t`Transcript outline with attention`
      : label;
  return (
    <Popover open={outlineOpen} onOpenChange={setOutlineOpen}>
      <PopoverTrigger asChild>
        <Button
          ref={triggerRef}
          aria-label={
            markedOnly
              ? t`Open marked messages (${count})`
              : heat
                ? t`Open transcript outline with attention`
                : t`Open transcript outline`
          }
          className={cn(
            'z-10 rounded-full',
            inRail ? 'mb-1 size-6 shrink-0' : 'absolute top-2 left-1',
          )}
          data-attention={heat ? '' : undefined}
          size="icon-xs"
          data-hint={triggerName}
          variant="outline"
        >
          {markedOnly ? (
            <BookmarkIcon aria-hidden="true" className="size-3" fill="currentColor" />
          ) : (
            <ListTreeIcon aria-hidden="true" />
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        ref={popoverRef}
        align="start"
        aria-label={label}
        className="flex w-80 min-w-64 max-h-[calc(100vh-2rem)] max-w-[calc(100vw-2rem)] flex-col gap-1 overflow-hidden p-2"
        onEscapeKeyDown={() => setOutlineOpen(false)}
        onInteractOutside={() => setOutlineOpen(false)}
        style={(() => {
          const visibleCount = onlyMarked ? count : messages.length;
          return visibleCount > 0
            ? { height: Math.min(320, 62 + OUTLINE_ROW_HEIGHT * visibleCount) }
            : undefined;
        })()}
        side="right"
      >
        <div className="mb-1 flex shrink-0 items-center justify-between px-2">
          <p className="text-xs font-medium text-muted-foreground">{label}</p>
          {!markedOnly ? (
            <Button
              aria-pressed={onlyMarked}
              onClick={() => setOnlyMarked(!onlyMarked)}
              size="sm"
              variant="ghost"
              className="h-7 text-xs"
            >
              {t`Marked (${count})`}
            </Button>
          ) : null}
        </div>
        <TranscriptOutlineList
          activeIndex={activeIndex}
          heat={heat}
          messages={messages}
          previews={previews}
          onlyMarked={onlyMarked}
          {...marks}
          onJump={(index) => {
            setOutlineOpen(false);
            onJump(index);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

function TranscriptOutlineList({
  activeIndex,
  heat,
  messages,
  onJump,
  previews,
  onlyMarked,
  ...marks
}: NavigationProps & { onlyMarked: boolean }) {
  const listRef = useRef<HTMLDivElement>(null);
  const indices = useMemo(
    () =>
      messages.flatMap((message, index) =>
        onlyMarked && !marks.markedMessageIds?.has(message.id) ? [] : [index],
      ),
    [messages, onlyMarked, marks.markedMessageIds],
  );
  const anyMarked = indices.some((index) => marks.markedMessageIds?.has(messages[index]?.id ?? ''));
  // TanStack Virtual intentionally returns non-memoizable functions; this component owns them.
  // oxlint-disable-next-line react/incompatible-library
  const virtualizer = useVirtualizer({
    count: indices.length,
    estimateSize: () => OUTLINE_ROW_HEIGHT,
    getItemKey: (index) => messages[indices[index] ?? -1]?.id ?? index,
    getScrollElement: () => listRef.current,
    overscan: 6,
  });
  useLayoutEffect(() => {
    const position = indices.indexOf(activeIndex);
    if (position >= 0) virtualizer.scrollToIndex(position, { align: 'center' });
  }, [activeIndex, indices, virtualizer]);
  return (
    <div
      className="clio-scrollbar min-h-0 flex-1 overflow-y-auto"
      data-slot="transcript-outline-list"
      ref={listRef}
    >
      {indices.length === 0 ? (
        <p className="px-2 py-4 text-sm text-muted-foreground">
          {t`No marked messages yet. Use the bookmark beside a message or in its rail preview.`}
        </p>
      ) : null}
      <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
        {virtualizer.getVirtualItems().map((row) => {
          const index = indices[row.index] ?? -1;
          const message = messages[index];
          if (!message) return null;
          return (
            <TranscriptOutlineItem
              active={index === activeIndex}
              heat={heat ? (heat.get(index) ?? null) : undefined}
              iconColumn={anyMarked}
              index={index}
              key={row.key}
              message={message}
              onJump={onJump}
              position={row.index}
              previews={previews}
              start={row.start}
              {...marks}
            />
          );
        })}
      </div>
    </div>
  );
}

const OUTLINE_ROW_HEIGHT = 28;

/**
 * One 28px outline line: the message's name, then its muted context cut with
 * an ellipsis; the full text is the hover preview. A bookmark glyph names a
 * marked message and the current message says "Here" as well as highlighting.
 * In attention mode the meta column states the message's share of the
 * attention on the conversation; shares that count as heat are also red.
 */
function TranscriptOutlineItem({
  active,
  heat,
  iconColumn,
  index,
  message,
  onJump,
  position,
  previews,
  start,
  markedMessageIds,
  markingMessageId,
  onMarkMessage,
}: Pick<NavigationProps, 'previews' | 'markedMessageIds' | 'markingMessageId' | 'onMarkMessage'> & {
  active: boolean;
  /** Attention mode only: this message's mark, or null when no attention traced back to it. */
  heat?: AttentionMinimapMark | null;
  /** Reserve the bookmark column on every row once any listed message is marked. */
  iconColumn: boolean;
  index: number;
  message: Message;
  onJump: (index: number) => void;
  /** Virtual row index and offset. */
  position: number;
  start: number;
}) {
  const preview = previews.get(message.id)!;
  const marked = markedMessageIds?.has(message.id) ?? false;
  const percent = heat ? formatSharePercent(heat.conversationShare) : undefined;
  const share = percent ? t`${percent} of attention` : undefined;
  const role = message.role;
  const number = index + 1;
  const target = t`Jump to ${role} message ${number}`;
  const jumpLabel =
    marked && share
      ? t`${target}, marked, ${share}`
      : marked
        ? t`${target}, marked`
        : share
          ? `${target}, ${share}`
          : target;
  const previewDismissedRef = useRef(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const jump = () => {
    previewDismissedRef.current = true;
    setPreviewOpen(false);
    onJump(index);
  };
  return (
    <HoverCard
      onOpenChange={(open) => {
        if (open && previewDismissedRef.current) return;
        setPreviewOpen(open);
      }}
      open={previewOpen}
      openDelay={120}
    >
      <HoverCardTrigger asChild>
        <ListRow
          aria-current={active ? 'location' : undefined}
          aria-label={jumpLabel}
          className="absolute top-0 right-1 left-0 cursor-pointer text-menu text-foreground"
          data-heat={heat?.heated ? heat.bucket : undefined}
          data-index={position}
          data-slot="transcript-outline-row"
          description={preview.body ? preview.body.replaceAll(/\s+/gu, ' ') : undefined}
          icon={
            iconColumn ? (
              marked ? (
                <BookmarkIcon className="size-3.5" fill="currentColor" />
              ) : (
                <span />
              )
            ) : undefined
          }
          meta={
            <span className="flex items-center gap-2 text-caption text-muted-foreground tabular-nums">
              {active ? <span>{t`Here`}</span> : null}
              {heat ? (
                <span
                  className={cn(heat.heated && 'text-chart-5')}
                  data-slot="transcript-outline-attention"
                  data-hint={
                    percent ? t`${percent} of the attention on the conversation` : undefined
                  }
                >
                  {formatSharePercent(heat.conversationShare)}
                </span>
              ) : null}
            </span>
          }
          onClick={jump}
          onKeyDown={(event) => {
            if (event.target !== event.currentTarget) return;
            if (event.key !== 'Enter' && event.key !== ' ') return;
            event.preventDefault();
            jump();
          }}
          onPointerLeave={() => {
            previewDismissedRef.current = false;
          }}
          role="button"
          selected={active}
          // i18n-ignore: CSS transform, not copy
          style={{ transform: `translateY(${start}px)` }}
          tabIndex={0}
          title={preview.title}
        />
      </HoverCardTrigger>
      <HoverCardContent
        align="start"
        aria-label={t`${role} message ${number} preview`}
        className="w-72 max-w-[calc(100vw-2rem)] p-3"
        role="region"
        side="right"
      >
        <TranscriptMessagePreview
          preview={preview}
          marked={marked}
          pending={markingMessageId !== undefined}
          onMark={onMarkMessage ? (value) => onMarkMessage(message.id, value) : undefined}
        />
      </HoverCardContent>
    </HoverCard>
  );
}
