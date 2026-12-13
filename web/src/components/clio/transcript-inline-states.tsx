import { ArrowDownIcon, ArrowUpIcon } from 'lucide-react';
import { memo, type PointerEvent, useCallback, useRef } from 'react';
import { Button } from '@/components/ui/button';
import { TooltipProvider } from '@/components/ui/tooltip';
import { cn } from '@/lib/utils';
import type { EarlierMessagesControl, LaterMessagesControl } from './conversation-types';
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
 * One quiet 28px line below the newest loaded message when newer pages were
 * evicted from the sliding window: reloads on scroll-down or click.
 */
export const LaterMessagesRow = memo(function LaterMessagesRow({
  later,
  className,
}: {
  later: LaterMessagesControl;
  className?: string;
}) {
  return (
    <div
      className={cn('mx-auto w-full px-(--conversation-gutter) pb-2', className)}
      data-slot="later-messages"
    >
      {later.loading ? (
        <StateView kind="loading" size="row" title={t`Loading newer messages…`} />
      ) : later.error ? (
        <StateView
          action={{ label: t`Retry`, onClick: later.load }}
          className="w-fit max-w-full"
          kind="error"
          size="row"
          title={t`Newer messages didn’t load`}
        />
      ) : (
        <Button
          className="h-7 gap-2 px-1.5 text-menu font-normal text-muted-foreground hover:bg-hover hover:text-foreground"
          onClick={later.load}
          type="button"
          variant="ghost"
        >
          <ArrowDownIcon aria-hidden="true" className="size-3.5" />
          {t`Load newer messages`}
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

/** A quiet, side-aligned history catch-up status that never crowds the scroll button. */
export function TranscriptSyncing({ className }: { className?: string }) {
  return (
    <StateView
      className={cn(
        'pointer-events-auto w-fit rounded-full border border-border/80 bg-surface/95 px-2.5 py-0.5 text-muted-foreground shadow-sm backdrop-blur-xs motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-150',
        className,
      )}
      kind="loading"
      size="row"
      title={t`Syncing history…`}
    />
  );
}

/** A refresh shorter than this shows nothing, so routine syncs stay invisible. */
export const TRANSCRIPT_SYNC_REVEAL_MS = 1000;

/**
 * A long history catch-up while no control lane is shown. The slot is a
 * zero-height sticky box at the start of the scroller, aligned quietly to the
 * trailing edge rather than centred over the transcript.
 */
export const TranscriptSyncOverlay = memo(function TranscriptSyncOverlay() {
  return (
    <div className="pointer-events-none sticky top-0 z-20 h-0" data-slot="transcript-sync-overlay">
      <div className="absolute inset-x-0 top-2 flex justify-end px-4">
        <TranscriptSyncing />
      </div>
    </div>
  );
});

/** Height of the lane above the composer that holds the transcript's floating controls. */
export const TRANSCRIPT_CONTROL_LANE_PX = 40;

/**
 * The lane above the composer for "Jump to latest" and the way back to a
 * dialog waiting aside. Any history catch-up status sits quietly on the
 * leading side so it never crowds the centred scroll-to-latest control.
 */
export const TranscriptControlLane = memo(function TranscriptControlLane({
  onJump,
  syncing,
  returnTo,
}: {
  /** Present while the reader is away from the latest message. */
  onJump?: () => void;
  /** A real history catch-up (first load, reconnect, or jump) is in flight. */
  syncing?: boolean;
  /** The title of a dialog waiting aside for a page it opened. */
  returnTo?: string;
}) {
  return (
    <div
      className="pointer-events-none sticky bottom-0 z-20 mt-auto grid grid-cols-[1fr_auto_1fr] items-center gap-2 bg-gradient-to-t from-background/65 via-background/15 to-transparent px-3 py-1"
      data-slot="transcript-control-lane"
      style={{ minHeight: TRANSCRIPT_CONTROL_LANE_PX }}
    >
      <div className="min-w-0 justify-self-start">
        {syncing ? <TranscriptSyncing /> : null}
      </div>
      <div className="col-start-2 flex items-center justify-center gap-3">
        {returnTo ? <DialogReturnChip className="pointer-events-auto min-w-0" title={returnTo} /> : null}
        {onJump ? <JumpToLatestButton onJump={onJump} /> : null}
      </div>
      <div aria-hidden="true" />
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
        className="pointer-events-auto rounded-full border border-border/80 bg-surface/95 shadow-md backdrop-blur-xs hover:bg-hover"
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
