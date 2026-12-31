import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { focusMayRaiseName } from '@/components/clio/primitives/quiet-focus';
import { TOOLTIP_TRIGGER, hintToShow, hintedElementAt } from '@/lib/hover-hint';
import { fullTextOf, truncatedTextAt, truncatedTextForFocus } from '@/lib/truncation';
import { cn } from '@clio/view-kit/react/cn';
import {
  TOOLTIP_DELAY_MS,
  TOOLTIP_SIDE_OFFSET,
  TOOLTIP_SKIP_DELAY_MS,
  TOOLTIP_SURFACE_CLASS,
} from './tooltip-surface';

const VIEWPORT_MARGIN = 8;
/** Radix announces an opening tooltip with this document event and closes every other. */
const TOOLTIP_OPEN = 'tooltip.open';

interface Hint {
  text: string;
  anchor: DOMRect;
  /** A named control's hint sits centred under it; cut text's sits under its start. */
  align: 'center' | 'start';
  /** The element the hint describes while it shows. */
  describes: Element;
}

/** Every mounted provider renders the layer; only the first one listens. */
const instances: symbol[] = [];
const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

function useIsActiveLayer() {
  const [self] = useState(() => Symbol('hover-hints'));
  useEffect(() => {
    instances.push(self);
    notify();
    return () => {
      instances.splice(instances.indexOf(self), 1);
      notify();
    };
  }, [self]);
  return useSyncExternalStore(
    subscribe,
    () => instances[0] === self,
    () => false,
  );
}

/**
 * The app's one hover hint outside Radix tooltips. Mounted by every
 * `TooltipProvider` and active once, it shows, with the shared tooltip look
 * and delay:
 *
 * - the `data-hint` of the control or text under the pointer, or of the
 *   control keyboard focus lands on;
 * - the whole text of ellipsized or line-clamped text, only while something
 *   is actually cut (see `@/lib/truncation` for the opt-outs).
 *
 * A native `title` reaching the page anyway becomes a `data-hint` before the
 * OS can show it. Opening closes any Radix tooltip, and a Radix tooltip that
 * opens closes it, so two hints never show at once.
 */
export function HoverHints() {
  return useIsActiveLayer() ? <HoverHintLayer /> : null;
}

function HoverHintLayer() {
  const [hint, setHint] = useState<Hint | null>(null);
  const shownRef = useRef(false);
  const id = useId();

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let current: Element | null = null;
    let hiddenAt = 0;
    let announcing = false;

    const hide = () => {
      clearTimeout(timer);
      if (current || shownRef.current) hiddenAt = performance.now();
      current = null;
      shownRef.current = false;
      setHint(null);
    };
    const schedule = (
      anchor: Element,
      read: () => string | null,
      { place = anchor, align = 'start' as Hint['align'], immediate = false } = {},
    ) => {
      clearTimeout(timer);
      current = anchor;
      const warm =
        immediate || shownRef.current || performance.now() - hiddenAt < TOOLTIP_SKIP_DELAY_MS;
      timer = setTimeout(
        () => {
          if (current !== anchor || !anchor.isConnected) return;
          const text = read();
          if (!text) return;
          announcing = true;
          document.dispatchEvent(new CustomEvent(TOOLTIP_OPEN));
          announcing = false;
          shownRef.current = true;
          setHint({ text, anchor: place.getBoundingClientRect(), align, describes: anchor });
        },
        warm ? 0 : TOOLTIP_DELAY_MS,
      );
    };

    const onPointerOver = (event: PointerEvent) => {
      if (event.pointerType === 'touch') return;
      const hinted = hintedElementAt(event.target);
      // A tooltip or hover-card trigger already has its own hover surface.
      const owned = event.target instanceof Element && event.target.closest(TOOLTIP_TRIGGER);
      const anchor = hinted ?? (owned ? null : truncatedTextAt(event.target));
      if (anchor === current) return;
      if (!anchor) {
        if (current) hide();
        return;
      }
      if (shownRef.current) setHint(null);
      if (hinted) {
        schedule(hinted, () => hintToShow(hinted), { align: 'center' });
        return;
      }
      const cut = anchor as HTMLElement;
      // A hint the row sets on its own pointerenter, after this listener ran, still wins.
      schedule(
        cut,
        () => {
          const late = hintedElementAt(cut);
          return late ? hintToShow(late) : fullTextOf(cut);
        },
        { place: cut.closest<HTMLElement>('[data-truncation-place]') ?? cut },
      );
    };
    const onPointerOut = (event: PointerEvent) => {
      if (!current) return;
      const next = event.relatedTarget;
      if (next instanceof Node && current.contains(next)) return;
      hide();
    };
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement) || !target.matches(':focus-visible')) return;
      const hinted = hintedElementAt(target);
      if (hinted === target && focusMayRaiseName()) {
        if (shownRef.current) setHint(null);
        schedule(target, () => hintToShow(target), { align: 'center', immediate: true });
        return;
      }
      const cut = target.closest(TOOLTIP_TRIGGER) ? [] : truncatedTextForFocus(target);
      if (cut.length === 0) {
        if (current) hide();
        return;
      }
      if (shownRef.current) setHint(null);
      const last = cut.at(-1) ?? target;
      schedule(
        target,
        () =>
          Array.from(new Set(cut.filter((element) => element.isConnected).map(fullTextOf)))
            .filter(Boolean)
            .join('\n'),
        // A row's cut text sits beside the control: show the hint under it, clear of the control's name.
        { place: target.contains(last) ? target : last },
      );
    };
    const onFocusOut = (event: FocusEvent) => {
      if (current && event.target === current) hide();
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && shownRef.current) hide();
    };
    const onTooltipOpen = () => {
      if (!announcing && (current || shownRef.current)) hide();
    };

    document.addEventListener('pointerover', onPointerOver, true);
    document.addEventListener('pointerout', onPointerOut, true);
    document.addEventListener('focusin', onFocusIn, true);
    document.addEventListener('focusout', onFocusOut, true);
    document.addEventListener('keydown', onKeyDown, true);
    document.addEventListener('pointerdown', hide, true);
    document.addEventListener(TOOLTIP_OPEN, onTooltipOpen);
    document.addEventListener('scroll', hide, { capture: true, passive: true });
    window.addEventListener('resize', hide);
    window.addEventListener('blur', hide);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('pointerover', onPointerOver, true);
      document.removeEventListener('pointerout', onPointerOut, true);
      document.removeEventListener('focusin', onFocusIn, true);
      document.removeEventListener('focusout', onFocusOut, true);
      document.removeEventListener('keydown', onKeyDown, true);
      document.removeEventListener('pointerdown', hide, true);
      document.removeEventListener(TOOLTIP_OPEN, onTooltipOpen);
      document.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
      window.removeEventListener('blur', hide);
    };
  }, []);

  // The shown hint describes its element, as a Radix tooltip does its trigger.
  useEffect(() => {
    const element = hint?.describes;
    if (!element) return;
    const previous = element.getAttribute('aria-describedby');
    element.setAttribute('aria-describedby', previous ? `${previous} ${id}` : id);
    return () => {
      if (previous === null) element.removeAttribute('aria-describedby');
      else element.setAttribute('aria-describedby', previous);
    };
  }, [hint, id]);

  if (!hint) return null;
  return createPortal(
    <HoverHintBubble hint={hint} id={id} />,
    document.fullscreenElement ?? document.body,
  );
}

/** The hint itself: the shared tooltip look, under what it names or above it. */
function HoverHintBubble({ hint, id }: { hint: Hint; id: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);

  useLayoutEffect(() => {
    const bubble = ref.current;
    if (!bubble) return;
    const { width, height } = bubble.getBoundingClientRect();
    const { anchor } = hint;
    const below = anchor.bottom + TOOLTIP_SIDE_OFFSET;
    const top =
      below + height <= window.innerHeight - VIEWPORT_MARGIN
        ? below
        : Math.max(VIEWPORT_MARGIN, anchor.top - TOOLTIP_SIDE_OFFSET - height);
    const start =
      hint.align === 'center' ? anchor.left + anchor.width / 2 - width / 2 : anchor.left;
    const left = Math.min(
      Math.max(VIEWPORT_MARGIN, start),
      window.innerWidth - VIEWPORT_MARGIN - width,
    );
    setPosition({ top, left: Math.max(VIEWPORT_MARGIN, left) });
  }, [hint]);

  return (
    <div
      className={cn(
        TOOLTIP_SURFACE_CLASS,
        'pointer-events-none fixed w-max max-w-[min(32rem,calc(100vw-16px))] break-words whitespace-pre-wrap',
      )}
      data-slot="hover-hint"
      id={id}
      ref={ref}
      role="tooltip"
      style={
        position
          ? { top: position.top, left: position.left }
          : { top: 0, left: 0, visibility: 'hidden' }
      }
    >
      {hint.text}
    </div>
  );
}
