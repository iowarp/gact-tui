import type { AttentionAvailable, Message } from '@clio/core/v3';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card';
import { handleScrollableRegionKeys } from '@/lib/scrollable-region-keys';
import {
  transcriptMessagePreviews,
  type TranscriptMessagePreview as Preview,
} from '@/lib/transcript-message-preview';
import { type AttentionMinimapMark, attentionMinimapMarks } from '@/lib/attention-minimap-marks';
import { formatSharePercent } from '@/lib/attention-text';
import { magnifyRows } from '@/lib/minimap-magnify';
import { cn } from '@/lib/utils';
import { TranscriptMessagePreview } from './transcript-message-preview';
import { ClioTranscriptOutline } from './transcript-outline';
import { t } from '@lingui/core/macro';

interface ClioTranscriptMinimapProps {
  activeIndex: number;
  /** While attention mode is shown: landmarks turn into heat marks. */
  attention?: AttentionAvailable;
  messages: readonly Message[];
  onJump: (index: number) => void;
  visible: boolean;
  /** Hover length bounded by the conversation's available left margin. */
  maxMarkerWidth?: number;
  markedMessageIds?: ReadonlySet<string>;
  markingMessageId?: string;
  onMarkMessage?: (messageId: string, marked: boolean) => Promise<void>;
}

type RailProps = Omit<ClioTranscriptMinimapProps, 'visible'> & {
  previews: ReadonlyMap<string, Preview>;
};

export function ClioTranscriptMinimap({
  activeIndex,
  attention,
  messages,
  onJump,
  visible,
  maxMarkerWidth = 24,
  ...marks
}: ClioTranscriptMinimapProps) {
  const previews = useMemo(() => transcriptMessagePreviews(messages), [messages]);
  const hasMarkedMessages = messages.some((message) => marks.markedMessageIds?.has(message.id));
  if (!attention && !hasMarkedMessages && messages.length <= 5) {
    return null;
  }
  if (!visible) {
    return (
      <ClioTranscriptOutline
        activeIndex={activeIndex}
        attention={attention}
        messages={messages}
        onJump={onJump}
        {...marks}
      />
    );
  }
  return (
    <MinimapRail
      activeIndex={activeIndex}
      attention={attention}
      messages={messages}
      onJump={onJump}
      maxMarkerWidth={maxMarkerWidth}
      previews={previews}
      {...marks}
    />
  );
}

function MinimapRail({
  activeIndex,
  attention,
  messages,
  onJump,
  maxMarkerWidth = 24,
  previews,
  ...marks
}: RailProps) {
  const railRef = useRef<HTMLDivElement>(null);
  const [pointerY, setPointerY] = useState<number | null>(null);
  const heat = useMemo(
    () =>
      new Map<number, AttentionMinimapMark>(
        attentionMinimapMarks(attention, messages).map((mark) => [mark.messageIndex, mark]),
      ),
    [attention, messages],
  );
  const lastRevealedActiveIndexRef = useRef<number | null>(null);
  // TanStack Virtual intentionally returns non-memoizable functions; this component owns them.
  // oxlint-disable-next-line react/incompatible-library
  const virtualizer = useVirtualizer({
    count: messages.length,
    estimateSize: () => ROW_HEIGHT,
    getScrollElement: () => railRef.current,
    overscan: 10,
  });
  const rows = virtualizer.getVirtualItems();
  const placed = magnifyRows(
    rows.map((row) => row.start),
    ROW_HEIGHT,
    pointerY,
  );
  useLayoutEffect(() => {
    if (activeIndex < 0 || lastRevealedActiveIndexRef.current === activeIndex) return;
    const rail = railRef.current;
    if (!rail || virtualizer.getTotalSize() <= rail.clientHeight) return;
    lastRevealedActiveIndexRef.current = activeIndex;
    const align =
      activeIndex === 0 ? 'start' : activeIndex === messages.length - 1 ? 'end' : 'auto';
    virtualizer.scrollToIndex(activeIndex, { align });
  }, [activeIndex, messages.length, virtualizer]);
  const content = (
    <div className="flex min-h-full w-full items-center" data-slot="transcript-minimap-landmarks">
      <div
        className="relative w-full"
        onPointerLeave={() => setPointerY(null)}
        onPointerMove={(event) =>
          setPointerY(event.clientY - event.currentTarget.getBoundingClientRect().top)
        }
        style={{ height: virtualizer.getTotalSize() }}
      >
        {rows.map((row, position) => {
          const message = messages[row.index];
          if (!message) return null;
          const mark = heat.get(row.index);
          const look = attention ? heatLook(mark) : landmarkLook(message);
          const restingWidth = look.base * Math.min(1.5, maxMarkerWidth / 24);
          const active = row.index === activeIndex;
          const marked = marks.markedMessageIds?.has(message.id) ?? false;
          const lift = placed[position]?.lift ?? 0;
          const activeWidth = Math.min(maxMarkerWidth * 0.5, restingWidth * 1.5);
          const baseWidth = active ? Math.max(restingWidth, activeWidth) : restingWidth;
          const role = message.role;
          const number = row.index + 1;
          const percent = mark ? formatSharePercent(mark.conversationShare) : undefined;
          return (
            <HoverCard key={message.id} openDelay={120}>
              <HoverCardTrigger asChild>
                <button
                  aria-label={t`Jump to ${role} message ${number}`}
                  aria-current={active ? 'location' : undefined}
                  className="group absolute left-0 flex w-full items-center outline-none"
                  onClick={() => onJump(row.index)}
                  data-hint={t`Jump to ${role} message ${number}`}
                  style={{
                    height: placed[position]?.height ?? ROW_HEIGHT,
                    // i18n-ignore: CSS transform, not copy
                    transform: `translateY(${placed[position]?.y ?? row.start}px)`,
                    transition: 'transform 120ms ease-out, height 120ms ease-out',
                  }}
                  type="button"
                >
                  <span
                    className={cn(
                      'rounded-full transition-[width,height,opacity] duration-150 ease-out group-focus-visible:opacity-100',
                      marked && !attention ? 'bg-foreground' : look.color,
                      marked && 'ring-1 ring-foreground/30',
                    )}
                    data-heat={mark?.heated ? mark.bucket : undefined}
                    data-slot="transcript-minimap-landmark"
                    data-marked={marked || undefined}
                    style={{
                      height: (active ? 4 : 3) + 2 * lift,
                      opacity: active || marked ? 1 : look.opacity + (1 - look.opacity) * lift,
                      width: Math.max(
                        marked ? Math.min(maxMarkerWidth, 15) : 0,
                        baseWidth + (maxMarkerWidth - baseWidth) * lift,
                      ),
                    }}
                  />
                </button>
              </HoverCardTrigger>
              <HoverCardContent
                align="start"
                aria-label={t`${role} message ${number} preview`}
                className="w-72 max-w-[calc(100vw-2rem)] p-3"
                role="region"
                side="right"
              >
                <TranscriptMessagePreview
                  preview={previews.get(message.id)!}
                  marked={marked}
                  pending={marks.markingMessageId !== undefined}
                  onMark={
                    marks.onMarkMessage
                      ? (value) => marks.onMarkMessage!(message.id, value)
                      : undefined
                  }
                />
                {percent ? (
                  <p
                    className={cn(
                      'mt-1 text-xs',
                      mark?.heated ? 'text-chart-5' : 'text-muted-foreground',
                    )}
                  >
                    {t`${percent} of the attention on the conversation`}
                  </p>
                ) : null}
              </HoverCardContent>
            </HoverCard>
          );
        })}
      </div>
    </div>
  );
  return (
    <aside
      aria-label={t`Transcript minimap`}
      className="absolute inset-y-3 left-1 z-10 flex flex-col items-start"
      data-slot="transcript-minimap"
      style={{ width: maxMarkerWidth + 4 }}
    >
      {messages.some((message) => marks.markedMessageIds?.has(message.id)) ? (
        <ClioTranscriptOutline
          activeIndex={activeIndex}
          attention={attention}
          messages={messages}
          onJump={onJump}
          markedOnly
          inRail
          {...marks}
        />
      ) : null}
      <div
        aria-label={t`Browse transcript landmarks`}
        className="min-h-0 w-full flex-1 overflow-y-auto overscroll-y-contain px-0.5 outline-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
        data-slot="transcript-minimap-scroll-area"
        onKeyDown={handleScrollableRegionKeys}
        onWheel={(event) => event.stopPropagation()}
        ref={railRef}
        tabIndex={0}
      >
        {content}
      </div>
    </aside>
  );
}

const ROW_HEIGHT = 11;

interface LandmarkLook {
  color: string;
  /** Resting length (px). */
  base: number;
  /** Resting opacity. */
  opacity: number;
}

/**
 * Attention mode: heated messages are red, longer and stronger with their
 * share of the attention; the rest fade back so the heat stands out.
 */
// Resting lengths stay short so heat marks grow on approach like any landmark.
const HEAT_LOOKS: readonly LandmarkLook[] = [
  { color: 'bg-chart-5', base: 6, opacity: 0.55 },
  { color: 'bg-chart-5', base: 9, opacity: 0.7 },
  { color: 'bg-chart-5', base: 12, opacity: 0.85 },
  { color: 'bg-chart-5', base: 15, opacity: 1 },
];

function heatLook(mark: AttentionMinimapMark | undefined): LandmarkLook {
  if (!mark?.heated) return { color: 'bg-muted-foreground', base: 5, opacity: 0.25 };
  return HEAT_LOOKS[mark.bucket] ?? HEAT_LOOKS[0]!;
}

function landmarkLook(message: Message): LandmarkLook {
  const look = (color: string, base: number): LandmarkLook => ({ color, base, opacity: 0.6 });
  if (message.blocks.some((block) => block.type === 'error')) return look('bg-destructive', 12);
  if (message.blocks.some((block) => block.type === 'a2ui')) return look('bg-category-2', 10);
  if (message.blocks.some((block) => block.type === 'artifact')) return look('bg-category-11', 10);
  if (message.blocks.some((block) => block.type === 'action_card')) {
    return look('bg-chart-2', 10);
  }
  if (
    message.blocks.some((block) => ['reasoning', 'task', 'tool', 'subagent'].includes(block.type))
  ) {
    return look('bg-category-5', 8);
  }
  return message.role === 'user' ? look('bg-primary', 12) : look('bg-muted-foreground', 10);
}
