import { ArrowDownIcon, ArrowUpIcon } from 'lucide-react';
import { memo, type PointerEvent, useCallback, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { TooltipProvider } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import type { EarlierMessagesControl } from './conversation-types';
import { DialogReturnChip } from './dialog-return-chip';
import { IconButton } from './primitives/icon-button';
import { StateView } from './primitives/state-view';
import { TechnicalDetails } from './technical-details';
import { t } from '@lingui/core/macro';

/**
 * One quiet 28px line above the oldest loaded message: older messages exist
 * (and load on click), are loading, or did not load (with Retry).
 */
export const EarlierMessagesRow = memo(function EarlierMessagesRow({
  earlier,
  className,
}: {
  earlier: EarlierMessagesControl;
  className?: string;
}) {
  return (
    <div
      className={cn('mx-auto w-full px-(--conversation-gutter) pt-2', className)}
      data-slot="earlier-messages"
    >
      {earlier.loading ? (
        <StateView kind="loading" size="row" title={t`Loading earlier messages…`} />
      ) : earlier.error ? (
        <StateView
          action={{ label: t`Retry`, onClick: earlier.load }}
          className="w-fit max-w-full"
          kind="error"
          size="row"
          title={t`Earlier messages didn’t load`}
        />
      ) : (
        <Button
          className="h-7 gap-2 px-1.5 text-menu font-normal text-muted-foreground hover:bg-hover hover:text-foreground"
          onClick={earlier.load}
          type="button"
          variant="ghost"
        >
          <ArrowUpIcon aria-hidden="true" className="size-3.5" />
          {t`Load earlier messages`}
        </Button>
      )}
    </div>
  );
});

/**
 * The empty transcript while its first page is on the way, centred where the
 * messages (or their load error) will appear.
 */
export function TranscriptLoading() {
  return <StateView className="h-full" kind="loading" size="panel" title={t`Loading messages…`} />;
}

/**
 * The transcript could not be read. It names what failed in product words and
 * offers Retry; the service's own message stays in Technical details.
 */
export function TranscriptLoadError({ error, onRetry }: { error: string; onRetry?: () => void }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-1 px-4">
      <StateView
        action={onRetry ? { label: t`Retry`, onClick: onRetry } : undefined}
        className="min-h-0"
        kind="error"
        size="panel"
        title={t`This conversation could not be loaded`}
      />
      <TechnicalDetails
        className="flex max-w-md flex-col items-center"
        contentClassName="pt-1.5 font-mono text-label break-words whitespace-pre-wrap text-muted-foreground"
        summaryClassName="text-meta"
        title={t`Technical details`}
      >
        {error}
      </TechnicalDetails>
    </div>
  );
}

/** A background refresh, as a small pill that never takes layout space. */
export function TranscriptSyncing() {
  return (
    <StateView
      className="w-fit rounded-full bg-popover text-popover-foreground shadow-md ring-1 ring-foreground/15 motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-100"
      kind="loading"
      size="row"
      title={t`Syncing history…`}
    />
  );
}

/** A refresh shorter than this shows nothing, so routine syncs stay invisible. */
export const TRANSCRIPT_SYNC_REVEAL_MS = 1000;

/**
 * A long background refresh while no control lane is shown. The slot is a
 * zero-height sticky box at the start of the scroller, and the pill hangs down
 * from the top edge of the view, away from the newest row. Showing or hiding it
 * never changes the transcript's height, so the history never jumps while syncs
 * come and go.
 */
export const TranscriptSyncOverlay = memo(function TranscriptSyncOverlay() {
  return (
    <div className="pointer-events-none sticky top-0 z-20 h-0" data-slot="transcript-sync-overlay">
      <div className="absolute inset-x-0 top-2 flex justify-center">
        <TranscriptSyncing />
      </div>
    </div>
  );
});

/** Height of the lane above the composer that holds the transcript's floating controls. */
export const TRANSCRIPT_CONTROL_LANE_PX = 40;

/**
 * The lane above the composer for "Jump to latest" and the way back to a
 * dialog waiting aside. It is a sticky, opaque
 * band at the end of the scroller, resting at its foot when the transcript is
 * shorter than the view: scrolled up, transcript text passes behind
 * it like behind the composer instead of under a floating button; at the end,
 * its own height keeps the last line clear of it. Being inside the scroller, a
 * wheel over it still scrolls the transcript and reaches the intent handlers.
 * Sticky offsets are measured inside the scroller's padding, which already
 * holds the composer inset. A two-line way back grows it rather than being cut.
 */
export const TranscriptControlLane = memo(function TranscriptControlLane({
  onJump,
  syncing,
  returnTo,
}: {
  /** Present while the reader is away from the latest message. */
  onJump?: () => void;
  /** A long background refresh of the history is in flight. */
  syncing?: boolean;
  /** The title of a dialog waiting aside for a page it opened. */
  returnTo?: string;
}) {
  return (
    <div
      className="sticky bottom-0 z-20 mt-auto flex items-center justify-center gap-3 bg-background px-3 py-1"
      data-slot="transcript-control-lane"
      style={{ minHeight: TRANSCRIPT_CONTROL_LANE_PX }}
    >
      {syncing ? <TranscriptSyncing /> : null}
      {returnTo ? <DialogReturnChip className="min-w-0" title={returnTo} /> : null}
      {onJump ? <JumpToLatestButton onJump={onJump} /> : null}
    </div>
  );
});

/** Finger travel that still counts as a tap rather than a drag. */
const TAP_SLOP_PX = 10;
/** How long a tap's own trailing click is ignored after the tap already jumped. */
const TAP_CLICK_GRACE_MS = 600;

/**
 * "Jump to latest" acts on the finger lifting, not only on `click`. A tap that
 * lands while the transcript is still gliding from a flick only stops the
 * glide: the browser delivers the tap's pointerup but never its click, so the
 * reader would need a second tap. The jump waits one task so the tap's own
 * touchend, which the scroller reads as reader input, is already handled.
 */
function JumpToLatestButton({ onJump }: { onJump: () => void }) {
  const tapRef = useRef<{ id: number; x: number; y: number } | null>(null);
  const tappedAtRef = useRef(Number.NEGATIVE_INFINITY);

  const onPointerDown = useCallback((event: PointerEvent<HTMLButtonElement>) => {
    tapRef.current =
      event.pointerType === 'mouse'
        ? null
        : { id: event.pointerId, x: event.clientX, y: event.clientY };
  }, []);
  const onPointerUp = useCallback(
    (event: PointerEvent<HTMLButtonElement>) => {
      const tap = tapRef.current;
      tapRef.current = null;
      if (!tap || tap.id !== event.pointerId) return;
      if (Math.hypot(event.clientX - tap.x, event.clientY - tap.y) > TAP_SLOP_PX) return;
      tappedAtRef.current = performance.now();
      window.setTimeout(onJump, 0);
    },
    [onJump],
  );
  const onPointerCancel = useCallback(() => {
    tapRef.current = null;
  }, []);
  const onClick = useCallback(() => {
    if (performance.now() - tappedAtRef.current <= TAP_CLICK_GRACE_MS) {
      tappedAtRef.current = Number.NEGATIVE_INFINITY;
      return;
    }
    onJump();
  }, [onJump]);

  return (
    <TooltipProvider>
      <IconButton
        className="rounded-full border border-border bg-background shadow-sm"
        icon={<ArrowDownIcon aria-hidden="true" />}
        label={t`Jump to latest`}
        onClick={onClick}
        onPointerCancel={onPointerCancel}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        tooltipSide="top"
        type="button"
      />
    </TooltipProvider>
  );
}
