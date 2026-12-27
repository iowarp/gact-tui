import type { Virtualizer } from '@tanstack/react-virtual';
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from 'react';
import type { TranscriptScrollState } from './transcript-scroll-context';

export interface TranscriptReadingAnchor {
  id: string;
  index: number;
  offset: number;
  disclosure: boolean;
  viewportWidth: number;
}

interface ReadingPositionOptions {
  messageCount: number;
  setActiveMessageIndex: (index: number) => void;
  scrollRef: RefObject<HTMLDivElement | null>;
  pinnedToBottomRef: RefObject<boolean>;
  readingAnchorRef: RefObject<TranscriptReadingAnchor | null>;
  transcriptScroll: TranscriptScrollState;
  virtualized: boolean;
  virtualizer: Virtualizer<HTMLDivElement, Element>;
  virtualRangeKey: string;
}

/** Preserve explicit reader intent across native scrolling and virtualized measurement. */
export function useTranscriptReadingPosition({
  messageCount,
  setActiveMessageIndex,
  scrollRef,
  pinnedToBottomRef,
  readingAnchorRef,
  transcriptScroll,
  virtualized,
  virtualizer,
  virtualRangeKey,
}: ReadingPositionOptions) {
  useLayoutEffect(() => {
    // In-flow rows use browser layout plus our reading anchor. For virtualized
    // rows, compensate only changes before that row: changing the partially
    // visible anchor's own height must not move its top after width restoration.
    // oxlint-disable-next-line react/immutability -- TanStack exposes this imperative configuration property on its stable instance.
    virtualizer.shouldAdjustScrollPositionOnItemSizeChange = virtualized
      ? (item, _delta, instance) => {
          const anchor = readingAnchorRef.current;
          if (!anchor) return item.start < (instance.scrollOffset ?? 0);
          const row = document.getElementById(anchor.id);
          const index = row ? Number(row.dataset.index) : anchor.index;
          return item.index < index;
        }
      : () => false;
  }, [virtualized, virtualizer, readingAnchorRef]);
  const scrollIntentVersionRef = useRef(0);
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element) return;
    if (pinnedToBottomRef.current) {
      setActiveMessageIndex(messageCount - 1);
      return;
    }
    // The virtualizer measures all mounted rows, including the in-flow layout;
    // the minimap must not infer position from its own incomplete DOM landmarks.
    const firstVisible = virtualizer
      .getVirtualItems()
      .find((item) => item.end >= element.scrollTop);
    if (firstVisible) setActiveMessageIndex(firstVisible.index);
  }, [
    messageCount,
    virtualizer,
    virtualRangeKey,
    scrollRef,
    pinnedToBottomRef,
    setActiveMessageIndex,
  ]);
  const captureReadingAnchor = useCallback(
    (target?: Element | null) => {
      const element = scrollRef.current;
      if (!element) return;
      const current = readingAnchorRef.current;
      // Row observers can scroll before the viewport's resize observer runs.
      // Keep the stable old-width anchor until its restoration completes.
      if (current && current.viewportWidth !== element.clientWidth) return;
      const viewportTop = element.getBoundingClientRect().top;
      const selected = target?.closest<HTMLElement>('[data-index][id^="message-"]');
      const row =
        selected && element.contains(selected)
          ? selected
          : Array.from(element.querySelectorAll<HTMLElement>('[data-index][id^="message-"]')).find(
              (item) => {
                const rect = item.getBoundingClientRect();
                return rect.bottom > viewportTop && rect.top < viewportTop + element.clientHeight;
              },
            );
      readingAnchorRef.current = row
        ? {
            id: row.id,
            index: Number(row.dataset.index),
            offset: row.getBoundingClientRect().top - viewportTop,
            disclosure: row === selected,
            viewportWidth: element.clientWidth,
          }
        : null;
    },
    [scrollRef, readingAnchorRef],
  );

  const captureVirtualReadingAnchor = useCallback(
    (index: number, messageId: string, offset: number) => {
      const element = scrollRef.current;
      if (!element) return;
      const current = readingAnchorRef.current;
      if (current && current.viewportWidth !== element.clientWidth) return;
      readingAnchorRef.current = {
        id: `message-${messageId}`,
        index,
        offset,
        disclosure: false,
        viewportWidth: element.clientWidth,
      };
    },
    [scrollRef, readingAnchorRef],
  );

  useLayoutEffect(() => {
    // Measurement can settle after the last native scroll. Refresh ordinary
    // reading positions at the same width, preserving explicit disclosures,
    // without forcing DOM layout scans mid-scroll in virtualized transcripts.
    if (virtualized && transcriptScroll.isScrolling()) return;
    if (!pinnedToBottomRef.current && !readingAnchorRef.current?.disclosure) captureReadingAnchor();
  }, [
    virtualRangeKey,
    virtualized,
    transcriptScroll,
    captureReadingAnchor,
    pinnedToBottomRef,
    readingAnchorRef,
  ]);

  useEffect(
    () =>
      transcriptScroll.subscribe(() => {
        if (transcriptScroll.isScrolling()) return;
        if (!pinnedToBottomRef.current && !readingAnchorRef.current?.disclosure) {
          captureReadingAnchor();
        }
      }),
    [transcriptScroll, pinnedToBottomRef, readingAnchorRef, captureReadingAnchor],
  );

  /**
   * Record explicit reader navigation. It invalidates a queued resize anchor
   * restore and the virtualizer's pending index target; autoscroll engagement
   * is owned by `useTranscriptAutoscroll`, not by this intent.
   */
  const markUserScrollIntent = useCallback(() => {
    scrollIntentVersionRef.current += 1;
    readingAnchorRef.current = null;
    // TanStack reconciles scrollToIndex while row sizes settle. Replace that
    // old index target with the current offset before the browser applies the
    // user's input, otherwise its later measurements can resurrect the jump.
    if (virtualized && scrollRef.current) {
      virtualizer.scrollToOffset(scrollRef.current.scrollTop, { behavior: 'auto' });
    }
  }, [virtualized, virtualizer, scrollRef, readingAnchorRef]);

  return {
    scrollIntentVersionRef,
    captureReadingAnchor,
    captureVirtualReadingAnchor,
    markUserScrollIntent,
  };
}

interface TranscriptWidthOptions {
  virtualized: boolean;
  scrollRef: RefObject<HTMLDivElement | null>;
  messagesContainerRef: RefObject<HTMLDivElement | null>;
  pinnedToBottomRef: RefObject<boolean>;
  readingAnchorRef: RefObject<TranscriptReadingAnchor | null>;
  scrollIntentVersionRef: RefObject<number>;
  virtualizer: Virtualizer<HTMLDivElement, Element>;
}

// The transcript keeps its width across conversation switches and page
// returns; seeding from the last one spares every remount a re-render.
let lastTranscriptWidth = 0;

/**
 * Re-populate cached heights for every mounted virtualized row.
 * `virtualizer.measure()` clears `itemSizeCache` without re-measuring already
 * mounted DOM nodes, so rows whose ResizeObserver does not fire again (or
 * fired before `measure()`) would otherwise stay at `ESTIMATED_ROW_PX` and
 * overlap their neighbors.
 */
function remeasureMountedRows(
  container: HTMLDivElement | null,
  virtualizer: Virtualizer<HTMLDivElement, Element>,
): void {
  if (!container) return;
  // Flush lazy measurement caches after `virtualizer.measure()` so `resizeItem`
  // compares against the post-measure estimates instead of stale pre-measure
  // `flat` entries (where a row whose height stayed unchanged gets `delta === 0`
  // and is silently skipped, leaving it at ESTIMATED_ROW_PX on the next render).
  virtualizer.getVirtualItems();
  const count = virtualizer.options.count;
  for (const child of Array.from(container.children)) {
    const rawIndex = child.getAttribute('data-index');
    if (rawIndex === null) continue;
    const index = Number(rawIndex);
    if (!Number.isInteger(index) || index < 0 || index >= count) continue;
    const height = child.getBoundingClientRect().height;
    if (height > 0) virtualizer.resizeItem(index, Math.ceil(height));
  }
}

/** Remeasure wrapped rows while preserving the reader's visible anchor. */
export function useTranscriptWidth({
  virtualized,
  scrollRef,
  messagesContainerRef,
  pinnedToBottomRef,
  readingAnchorRef,
  scrollIntentVersionRef,
  virtualizer,
}: TranscriptWidthOptions): number {
  const [conversationViewportWidth, setConversationViewportWidthState] =
    useState(lastTranscriptWidth);
  const widthStateRef = useRef(conversationViewportWidth);
  useLayoutEffect(() => {
    const element = scrollRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const column = messagesContainerRef.current;
    const setConversationViewportWidth = (next: number) => {
      lastTranscriptWidth = next;
      if (next === widthStateRef.current) return;
      widthStateRef.current = next;
      setConversationViewportWidthState(next);
    };
    let width = Math.round(element.getBoundingClientRect().width);
    let columnWidth = column ? Math.round(column.getBoundingClientRect().width) : width;
    setConversationViewportWidth(width);
    let frame = 0;
    let observedScroll = false;
    let observedColumn = false;
    const observer = new ResizeObserver((entries) => {
      let scrollResized = false;
      let columnResized = false;
      for (const entry of entries) {
        const nextWidth = Math.round(entry.contentRect.width);
        if (!nextWidth) continue;
        if (entry.target === element) {
          // The first observation reports the content box, which excludes the
          // scrollbar that the border box above includes. It is not a resize:
          // rows mounted in this commit were measured at this width already.
          const initial = !observedScroll;
          observedScroll = true;
          if (nextWidth !== width) {
            width = nextWidth;
            setConversationViewportWidth(nextWidth);
            if (!initial) scrollResized = true;
          }
        } else if (column && entry.target === column) {
          const initial = !observedColumn;
          observedColumn = true;
          if (nextWidth !== columnWidth) {
            columnWidth = nextWidth;
            if (!initial) columnResized = true;
          }
        }
      }
      // If the transcript column exists (capped at max-w-4xl / max-w-6xl),
      // only invalidate row heights when the column width itself changed.
      // Otherwise fall back to scroll container width changes.
      const rowsWidthChanged = column ? columnResized : scrollResized;
      if (!rowsWidthChanged) return;
      const resizeAnchor = readingAnchorRef.current;
      const intentVersion = scrollIntentVersionRef.current;
      // Only mounted rows carry a live ResizeObserver, so every off-screen row
      // still holds the height it had at the previous width. Clear off-screen
      // estimates with `measure()` and immediately re-measure every mounted row
      // so tall A2UI/artifact rows never fall back to ESTIMATED_ROW_PX.
      if (virtualized) {
        virtualizer.measure();
        remeasureMountedRows(messagesContainerRef.current, virtualizer);
      }
      window.cancelAnimationFrame(frame);
      let settledFrames = 0;
      let remainingFrames = 30;
      let remeasuredAfterReflow = false;
      const restore = () => {
        if (virtualized && !remeasuredAfterReflow) {
          remeasuredAfterReflow = true;
          remeasureMountedRows(messagesContainerRef.current, virtualizer);
        }
        // Re-check intent at execution time; the user may have scrolled since
        // this resize was queued. Geometry alone never enables following. A
        // pinned view needs nothing here: the autoscroll observer already
        // followed the resize before paint, and scrolling again would force
        // another layout.
        if (pinnedToBottomRef.current) return;
        if (intentVersion !== scrollIntentVersionRef.current || !resizeAnchor) return;
        const row = document.getElementById(resizeAnchor.id);
        const delta = row
          ? row.getBoundingClientRect().top -
            element.getBoundingClientRect().top -
            resizeAnchor.offset
          : Number.POSITIVE_INFINITY;
        if (Number.isFinite(delta) && Math.abs(delta) > 0.5) element.scrollTop += delta;
        if (row && Number.isFinite(delta))
          readingAnchorRef.current = { ...resizeAnchor, viewportWidth: element.clientWidth };
        settledFrames = Math.abs(delta) <= 0.5 ? settledFrames + 1 : 0;
        // A batched virtualizer commit may remount or reposition the anchor
        // after the first frame. Stop after three settled frames, with a cap
        // for an anchor the viewport cannot reach.
        if (--remainingFrames > 0 && settledFrames < 3)
          frame = window.requestAnimationFrame(restore);
      };
      frame = window.requestAnimationFrame(restore);
    });
    observer.observe(element);
    if (column) observer.observe(column);
    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(frame);
    };
  }, [
    scrollRef,
    messagesContainerRef,
    pinnedToBottomRef,
    readingAnchorRef,
    scrollIntentVersionRef,
    virtualizer,
    virtualized,
  ]);

  return conversationViewportWidth;
}
