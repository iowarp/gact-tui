import {
  useCallback,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react';
import { cn } from '@clio/view-kit/react/cn';
import { ph, t } from '@lingui/core/macro';

export const LATEX_SPLIT_RATIO_KEY = 'clio.latex-split-ratio.v1';
export const DEFAULT_LATEX_SPLIT_RATIO = 0.5;
export const MIN_LATEX_SPLIT_RATIO = 0.2;
export const MAX_LATEX_SPLIT_RATIO = 0.8;

const MIN_PANE_WIDTH_PX = 180;
const KEY_STEP = 0.02;
const KEY_STEP_LARGE = 0.1;

function clampRatio(ratio: number, containerWidth?: number): number {
  let min = MIN_LATEX_SPLIT_RATIO;
  let max = MAX_LATEX_SPLIT_RATIO;
  if (containerWidth && containerWidth > 0) {
    const pxFloor = Math.min(0.45, MIN_PANE_WIDTH_PX / containerWidth);
    min = Math.max(min, pxFloor);
    max = Math.min(max, 1 - pxFloor);
  }
  const bounded = Math.min(max, Math.max(min, ratio));
  return Math.round(bounded * 1000) / 1000;
}

function storedSplitRatio(): number {
  if (typeof window === 'undefined') return DEFAULT_LATEX_SPLIT_RATIO;
  try {
    const raw = window.localStorage.getItem(LATEX_SPLIT_RATIO_KEY);
    if (!raw) return DEFAULT_LATEX_SPLIT_RATIO;
    const parsed = Number(raw);
    if (
      Number.isFinite(parsed) &&
      parsed >= MIN_LATEX_SPLIT_RATIO &&
      parsed <= MAX_LATEX_SPLIT_RATIO
    ) {
      return Math.round(parsed * 1000) / 1000;
    }
    return DEFAULT_LATEX_SPLIT_RATIO;
  } catch {
    return DEFAULT_LATEX_SPLIT_RATIO;
  }
}

function saveSplitRatio(ratio: number): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LATEX_SPLIT_RATIO_KEY, String(ratio));
  } catch {
    // Storage may be unavailable in restricted contexts.
  }
}

/**
 * Resizable side-by-side split for LaTeX source (left) and PDF preview (right).
 * Dragging or arrowing the divider adjusts the split; double-clicking or pressing
 * Enter restores 50/50. The ratio is remembered in localStorage per person.
 */
export function LatexSplitPane({ left, right }: { left: ReactNode; right: ReactNode }) {
  const [ratio, setRatio] = useState(storedSplitRatio);
  const [dragging, setDragging] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const latestRatio = useRef(ratio);
  const changed = useRef(false);
  const drag = useRef<{
    startX: number;
    startRatio: number;
    width: number;
    clientX: number;
    frame: number;
  } | null>(null);

  const updateRatio = useCallback((next: number, width?: number) => {
    const clamped = clampRatio(next, width);
    changed.current = true;
    latestRatio.current = clamped;
    setRatio(clamped);
  }, []);

  const commit = useCallback(() => {
    if (!changed.current) return;
    changed.current = false;
    saveSplitRatio(latestRatio.current);
  }, []);

  const reset = useCallback(() => {
    changed.current = false;
    latestRatio.current = DEFAULT_LATEX_SPLIT_RATIO;
    setRatio(DEFAULT_LATEX_SPLIT_RATIO);
    saveSplitRatio(DEFAULT_LATEX_SPLIT_RATIO);
  }, []);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const width = containerRef.current?.getBoundingClientRect().width ?? 0;
    if (!width) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    event.currentTarget.focus();
    setDragging(true);
    drag.current = {
      startX: event.clientX,
      startRatio: latestRatio.current,
      width,
      clientX: event.clientX,
      frame: 0,
    };
  };

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state) return;
    state.clientX = event.clientX;
    if (state.frame) return;
    state.frame = window.requestAnimationFrame(() => {
      state.frame = 0;
      updateRatio(state.startRatio + (state.clientX - state.startX) / state.width, state.width);
    });
  };

  const endDrag = (event: PointerEvent<HTMLDivElement>) => {
    const state = drag.current;
    if (!state) return;
    drag.current = null;
    if (state.frame) window.cancelAnimationFrame(state.frame);
    if (event.type === 'pointerup') {
      updateRatio(state.startRatio + (event.clientX - state.startX) / state.width, state.width);
    }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
    setDragging(false);
    commit();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const width = containerRef.current?.getBoundingClientRect().width;
    const step = event.shiftKey ? KEY_STEP_LARGE : KEY_STEP;
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      event.stopPropagation();
      updateRatio(latestRatio.current - step, width);
      return;
    }
    if (event.key === 'ArrowRight') {
      event.preventDefault();
      event.stopPropagation();
      updateRatio(latestRatio.current + step, width);
      return;
    }
    if (event.key === 'Home') {
      event.preventDefault();
      event.stopPropagation();
      updateRatio(MIN_LATEX_SPLIT_RATIO, width);
      return;
    }
    if (event.key === 'End') {
      event.preventDefault();
      event.stopPropagation();
      updateRatio(MAX_LATEX_SPLIT_RATIO, width);
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      event.stopPropagation();
      reset();
    }
  };

  const percent = Math.round(ratio * 100);

  return (
    <div
      className={cn('flex h-full min-h-0 min-w-0 flex-1', dragging && 'select-none')}
      data-slot="latex-split-pane"
      ref={containerRef}
    >
      <div
        className={cn('min-h-0 min-w-0 shrink-0', dragging && 'pointer-events-none')}
        style={{ width: `${ratio * 100}%` }}
      >
        {left}
      </div>
      <div
        aria-label={t`Resize source and PDF panes`}
        aria-orientation="vertical"
        aria-valuemax={Math.round(MAX_LATEX_SPLIT_RATIO * 100)}
        aria-valuemin={Math.round(MIN_LATEX_SPLIT_RATIO * 100)}
        aria-valuenow={percent}
        aria-valuetext={t`${ph({ percent })}% source`}
        className={cn(
          'relative z-10 w-px shrink-0 cursor-col-resize touch-none bg-border outline-none',
          // 12 px hit region centered on the 1 px hairline.
          'after:absolute after:inset-y-0 after:left-1/2 after:w-3 after:-translate-x-1/2',
          'before:pointer-events-none before:absolute before:inset-y-0 before:left-1/2 before:w-px before:-translate-x-1/2 before:bg-transparent before:transition-colors motion-reduce:before:transition-none',
          'hover:before:w-0.5 hover:before:bg-primary/50 focus-visible:before:w-0.5 focus-visible:before:bg-primary/70',
          dragging && 'before:w-0.5 before:bg-primary/70',
        )}
        data-dragging={dragging || undefined}
        data-slot="latex-split-resize"
        onDoubleClick={reset}
        onKeyDown={onKeyDown}
        onKeyUp={commit}
        onLostPointerCapture={endDrag}
        onPointerCancel={endDrag}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        role="separator"
        tabIndex={0}
      />
      <div className={cn('min-h-0 min-w-0 flex-1', dragging && 'pointer-events-none')}>{right}</div>
    </div>
  );
}
