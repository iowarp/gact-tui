import { createContext, type RefObject } from 'react';

/** Wait after the last scroll event before treating the transcript as settled. */
export const TRANSCRIPT_SCROLL_SETTLE_MS = 150;

export interface TranscriptScrollState {
  scrollContainerRef: RefObject<HTMLDivElement | null>;
  isScrolling: () => boolean;
  subscribe: (listener: () => void) => () => void;
}

export interface TranscriptScrollController extends TranscriptScrollState {
  markScrolling: () => void;
  dispose: () => void;
}

export const TranscriptScrollContext = createContext<TranscriptScrollState | null>(null);

/**
 * Tracks active scroll state on the transcript container without triggering
 * React re-renders on every scroll frame. Subscribers are notified only on
 * idle <-> scrolling edge transitions.
 */
export function createTranscriptScrollController(
  scrollContainerRef: RefObject<HTMLDivElement | null>,
  settleMs = TRANSCRIPT_SCROLL_SETTLE_MS,
): TranscriptScrollController {
  let scrolling = false;
  let timer = 0;
  const listeners = new Set<() => void>();

  const notify = () => {
    for (const listener of listeners) listener();
  };

  return {
    scrollContainerRef,
    isScrolling: () => scrolling,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    markScrolling: () => {
      window.clearTimeout(timer);
      if (!scrolling) {
        scrolling = true;
        notify();
      }
      timer = window.setTimeout(() => {
        timer = 0;
        if (!scrolling) return;
        scrolling = false;
        notify();
      }, settleMs);
    },
    dispose: () => {
      window.clearTimeout(timer);
      timer = 0;
      scrolling = false;
      listeners.clear();
    },
  };
}

/**
 * Isolates active-message-index updates from `ConversationBody` so scrolling
 * past rows never re-renders the transcript container; the minimap subscribes
 * at display-frame cadence instead.
 */
export class ActiveMessageIndexStore {
  private value = 0;
  private frame = 0;
  private readonly listeners = new Set<() => void>();

  readonly get = (): number => this.value;

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  readonly set = (next: number): void => {
    if (next === this.value) return;
    this.value = next;
    if (this.frame) return;
    this.frame = window.requestAnimationFrame(() => {
      this.frame = 0;
      for (const listener of this.listeners) listener();
    });
  };

  readonly dispose = (): void => {
    window.cancelAnimationFrame(this.frame);
    this.frame = 0;
    this.listeners.clear();
  };
}
