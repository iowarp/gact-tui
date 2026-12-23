import type { Virtualizer } from '@tanstack/react-virtual';

const MIN_VISIBLE_BAND_PX = 48;
const START_PADDING_PX = 12;
const SCROLL_EPSILON_PX = 1;
const DEFAULT_SETTLE_MS = 2200;
const INITIAL_SETTLE_FRAMES = 6;
const USER_SCROLL_KEYS = new Set([
  'ArrowDown',
  'ArrowUp',
  'End',
  'Home',
  'PageDown',
  'PageUp',
  ' ',
]);

export type TranscriptJumpAlign = 'center' | 'start';

/**
 * Scroll `container` so `element` lands inside the unobstructed viewport band
 * `[scrollPaddingTop, clientHeight - scrollPaddingBottom]` above any pinned
 * question/composer dock. Sets `container.scrollTop` directly so outer
 * ancestors are never scrolled and browser `scrollIntoView` padding quirks
 * cannot hide the row behind the dock.
 */
export function scrollElementIntoTranscriptView(
  container: HTMLElement,
  element: HTMLElement,
  align: TranscriptJumpAlign = 'center',
): void {
  const containerRect = container.getBoundingClientRect();
  const elementRect = element.getBoundingClientRect();
  if (containerRect.height <= 0 || elementRect.height <= 0) return;

  const styles = window.getComputedStyle(container);
  const padTop = Number.parseFloat(styles.scrollPaddingTop) || 0;
  const padBottom = Number.parseFloat(styles.scrollPaddingBottom) || 0;
  const rawVisibleHeight = container.clientHeight - padTop - padBottom;
  const hasUsableBand = rawVisibleHeight >= MIN_VISIBLE_BAND_PX;
  const visibleTop = hasUsableBand ? padTop : START_PADDING_PX;
  const visibleHeight = hasUsableBand
    ? rawVisibleHeight
    : Math.max(MIN_VISIBLE_BAND_PX, container.clientHeight - START_PADDING_PX * 2);

  const elementTopInScroll = elementRect.top - containerRect.top + container.scrollTop;
  const effectiveAlign: TranscriptJumpAlign =
    align === 'start' || elementRect.height >= visibleHeight ? 'start' : 'center';
  const desiredTopInContainer =
    effectiveAlign === 'start'
      ? visibleTop + START_PADDING_PX
      : visibleTop + (visibleHeight - elementRect.height) / 2;
  const maxScrollTop = Math.max(0, container.scrollHeight - container.clientHeight);
  const nextScrollTop = Math.min(
    maxScrollTop,
    Math.max(0, elementTopInScroll - desiredTopInContainer),
  );

  if (Math.abs(container.scrollTop - nextScrollTop) > SCROLL_EPSILON_PX) {
    container.scrollTop = nextScrollTop;
  }
}

interface PinJumpTargetOptions {
  container: HTMLElement;
  findElement: () => HTMLElement | null;
  alignFor?: (element: HTMLElement) => TranscriptJumpAlign;
  virtualized: boolean;
  virtualizer: Virtualizer<HTMLDivElement, Element>;
  targetIndex?: number;
  fallbackAlign?: 'start' | 'center' | 'end';
  settleMs?: number;
}

/**
 * Land on a mounted transcript element and keep it anchored inside the
 * unobstructed viewport while virtualizer row measurements, deferred A2UI
 * visuals, tables, charts, and images above it finish laying out.
 *
 * Cancels TanStack Virtual's active `scrollToIndex` reconciliation immediately
 * so row-measurement callbacks cannot overwrite the landed position, and stops
 * on the first real user scroll input.
 */
export function pinJumpTargetThroughLayout({
  container,
  findElement,
  alignFor,
  virtualized,
  virtualizer,
  targetIndex = -1,
  fallbackAlign = 'end',
  settleMs = DEFAULT_SETTLE_MS,
}: PinJumpTargetOptions): () => void {
  let stopped = false;
  let realignFrame = 0;
  let warmupFrames = INITIAL_SETTLE_FRAMES;
  let observedRow: HTMLElement | null = null;
  let observedContent: Element | null = null;
  let observedTarget: HTMLElement | null = null;

  const resizeObserver =
    typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => {
          scheduleRealign();
        })
      : null;

  const mutationObserver =
    typeof MutationObserver !== 'undefined'
      ? new MutationObserver(() => {
          scheduleRealign();
        })
      : null;

  const onMediaLoad = () => {
    scheduleRealign();
  };

  const attachObservers = (element: HTMLElement) => {
    const content = container.firstElementChild;
    const row = element.closest<HTMLElement>('[data-index][id^="message-"]') ?? element;

    if (resizeObserver) {
      if (observedContent !== content) {
        if (observedContent) resizeObserver.unobserve(observedContent);
        if (content) resizeObserver.observe(content);
        observedContent = content;
      }
      if (observedRow !== row) {
        if (observedRow) resizeObserver.unobserve(observedRow);
        resizeObserver.observe(row);
      }
      if (observedTarget !== element) {
        if (observedTarget) resizeObserver.unobserve(observedTarget);
        if (element !== row) resizeObserver.observe(element);
        observedTarget = element;
      }
    }

    if (observedRow !== row) {
      if (observedRow) {
        observedRow.removeEventListener('load', onMediaLoad, true);
        mutationObserver?.disconnect();
      }
      row.addEventListener('load', onMediaLoad, true);
      mutationObserver?.observe(row, { childList: true, subtree: true });
      observedRow = row;
    }
  };

  const alignNow = () => {
    if (stopped) return;
    const element = findElement();
    if (!element) {
      if (virtualized && targetIndex >= 0) {
        virtualizer.scrollToIndex(targetIndex, { align: fallbackAlign });
      }
      return;
    }
    if (virtualized) virtualizer.cancelScroll();
    attachObservers(element);
    scrollElementIntoTranscriptView(container, element, alignFor ? alignFor(element) : 'center');
  };

  const scheduleRealign = () => {
    if (stopped || realignFrame !== 0) return;
    realignFrame = window.requestAnimationFrame(() => {
      realignFrame = 0;
      alignNow();
      if (warmupFrames > 0) {
        warmupFrames -= 1;
        scheduleRealign();
      }
    });
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    window.cancelAnimationFrame(realignFrame);
    realignFrame = 0;
    window.clearTimeout(settleTimer);
    resizeObserver?.disconnect();
    mutationObserver?.disconnect();
    if (observedRow) {
      observedRow.removeEventListener('load', onMediaLoad, true);
      observedRow = null;
    }
    container.removeEventListener('wheel', onUserInput, true);
    container.removeEventListener('pointerdown', onUserInput, true);
    container.removeEventListener('touchstart', onUserInput, true);
    container.removeEventListener('keydown', onUserKeyDown, true);
  };

  const onUserInput = () => {
    stop();
  };
  const onUserKeyDown = (event: KeyboardEvent) => {
    if (USER_SCROLL_KEYS.has(event.key)) stop();
  };

  resizeObserver?.observe(container);
  container.addEventListener('wheel', onUserInput, { capture: true, passive: true });
  container.addEventListener('pointerdown', onUserInput, { capture: true, passive: true });
  container.addEventListener('touchstart', onUserInput, { capture: true, passive: true });
  container.addEventListener('keydown', onUserKeyDown, true);

  const settleTimer = window.setTimeout(stop, settleMs);

  alignNow();
  scheduleRealign();

  return stop;
}
