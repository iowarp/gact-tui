import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useReducedMotionConfig } from 'motion/react';
import { toast } from 'sonner';
import { useOverlayContainer } from '@clio/view-kit/react/overlay-container';
import { isAppModalOpen, useAppModalOpen } from '@clio/view-kit/react/modal-focus';
import { findTourAnchor } from '@/lib/school/anchors';
import { LIVE_TUTORIAL_HOST } from '@/lib/school/live-host';
import type { Placement, Tutorial, TutorialStatus } from '@/lib/school/types';
import { SchoolOverlay } from './school-overlay';
import { findStepTarget, openStageLayerElements } from './school-spotlight';

/** How often a step looks for its anchor and checks its wait. */
const POLL_MS = 250;
/** Lets the spotlight arrive before the step opens its menu. */
const OPEN_DELAY_MS = 450;
const OPEN_TIMEOUT_MS = 4000;
/** Pause on a finished action before the next step. */
const ADVANCE_MS = 900;
const ADVANCE_REDUCED_MS = 400;

const TABBABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
  '[contenteditable="true"]',
].join(',');

/** What a step's `change` wait compares: the anchor's name, text and open disclosures. */
function anchorSignature(element: HTMLElement): string {
  return [
    element.getAttribute('aria-label') ?? '',
    element.textContent ?? '',
    element.querySelectorAll('[aria-expanded="true"], [data-state="open"]').length,
  ].join('\u0000');
}

/**
 * Opens the menu or picker a step teaches, the way a press would. Only
 * popup triggers are pressed, so the tutorial can never start an upload or a send.
 */
function openTrigger(element: HTMLElement): boolean {
  if (!element.hasAttribute('aria-haspopup')) return false;
  if (element.getAttribute('aria-expanded') === 'true') return true;
  element.dispatchEvent(
    new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 }),
  );
  requestAnimationFrame(() => {
    if (element.getAttribute('aria-expanded') !== 'true') element.click();
  });
  return true;
}

function collectTabbable(containers: readonly HTMLElement[]): HTMLElement[] {
  const result: HTMLElement[] = [];
  const seen = new Set<HTMLElement>();
  for (const container of containers) {
    for (const node of container.querySelectorAll<HTMLElement>(TABBABLE_SELECTOR)) {
      if (seen.has(node)) continue;
      const rect = node.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      const style = getComputedStyle(node);
      if (style.visibility === 'hidden' || style.display === 'none') continue;
      seen.add(node);
      result.push(node);
    }
  }
  return result;
}

export interface SchoolSessionProps {
  tutorial: Tutorial;
  index: number;
  onIndex: (index: number) => void;
  onFinish: (status: TutorialStatus) => void;
  onPlacementChange?: (placement: Placement) => void;
}

export function SchoolSession({
  tutorial,
  index,
  onIndex,
  onFinish,
  onPlacementChange,
}: SchoolSessionProps) {
  const overlay = useOverlayContainer();
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.clioTour = '';
    return () => {
      delete root.dataset.clioTour;
    };
  }, []);

  const reduceMotion = Boolean(useReducedMotionConfig());
  const stageRef = useRef<HTMLDivElement>(null);
  const step = tutorial.steps[index]!;
  const last = index === tutorial.steps.length - 1;
  const inStage =
    Boolean(tutorial.stage) && (tutorial.placement !== 'conversation' || step.scene !== undefined);
  const [doneStep, setDoneStep] = useState<string>();
  const done = doneStep === step.id;
  const openSettledRef = useRef(!step.open);

  const next = useCallback(
    () => (last ? onFinish('completed') : onIndex(index + 1)),
    [index, last, onFinish, onIndex],
  );

  // The app behind the tutorial is look-only: focus and clicks stay in the tutorial.
  // A live tutorial teaches the real page, so its spotlighted control stays usable.
  const live = Boolean(tutorial.live);
  // A live tutorial in a window (Settings) runs on that window, which hosts it
  // rather than covering it; other dialogs still take the screen.
  const host = live && tutorial.placement === 'window' ? LIVE_TUTORIAL_HOST : undefined;
  useLayoutEffect(() => {
    if (live) return;
    const root = document.getElementById('root');
    if (!root || root.hasAttribute('inert')) return;
    root.setAttribute('inert', '');
    return () => root.removeAttribute('inert');
  }, [live]);

  // The host window traps focus inside itself; the tour card beside it still
  // takes focus, so its buttons answer the keyboard.
  useEffect(() => {
    if (!host) return;
    const inCard = (node: EventTarget | null) =>
      node instanceof Element && Boolean(node.closest('[data-tour-card]'));
    const keep = (event: FocusEvent) => {
      if (inCard(event.type === 'focusin' ? event.target : event.relatedTarget)) {
        event.stopPropagation();
      }
    };
    window.addEventListener('focusin', keep, true);
    window.addEventListener('focusout', keep, true);
    return () => {
      window.removeEventListener('focusin', keep, true);
      window.removeEventListener('focusout', keep, true);
    };
  }, [host]);

  const scope = useCallback(
    (): ParentNode | null => (inStage && stageRef.current ? stageRef.current : document),
    [inStage],
  );

  const allowedFocusContainers = useCallback((): HTMLElement[] => {
    const containers: HTMLElement[] = [];
    const card = document.querySelector<HTMLElement>('[data-tour-card]');
    if (card) containers.push(card);
    if (inStage && stageRef.current) {
      containers.push(stageRef.current);
    } else if (step.anchor) {
      const anchorEl = findTourAnchor(step.anchor, document);
      if (anchorEl) containers.push(anchorEl);
    }
    for (const layer of openStageLayerElements(stageRef.current)) {
      if (!containers.some((c) => c.contains(layer))) containers.push(layer);
    }
    return containers;
  }, [inStage, step.anchor]);

  // Esc hierarchy: close open stage layers first; otherwise dismiss the tutorial.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (isAppModalOpen(host)) return;
      const layers = openStageLayerElements(stageRef.current);
      if (layers.some((layer) => !(host && layer.matches(host)))) return;
      event.preventDefault();
      event.stopPropagation();
      toast.dismiss();
      onFinish('dismissed');
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [host, onFinish]);

  // Focus containment: keep Tab and focusin strictly within card + practice stage + open portals.
  // A live tutorial leaves the real page reachable.
  useEffect(() => {
    if (live) return;
    const PORTAL_SELECTOR =
      '[data-radix-popper-content-wrapper], [role="menu"], [role="listbox"], [role="dialog"], [role="alertdialog"], [data-slot="popover-content"], [data-slot="dropdown-menu-content"], [data-slot="select-content"], [data-slot="dialog-content"]';
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof HTMLElement)) return;
      if (isAppModalOpen()) return;
      if (target.closest(PORTAL_SELECTOR)) return;
      const containers = allowedFocusContainers();
      if (containers.some((container) => container.contains(target))) return;
      const card = document.querySelector<HTMLElement>('[data-tour-card]');
      card?.focus({ preventScroll: true });
    };
    const onTab = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || event.defaultPrevented) return;
      if (isAppModalOpen()) return;
      const containers = allowedFocusContainers();
      const tabbable = collectTabbable(containers);
      if (!tabbable.length) return;
      const active = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      const currentIdx = active ? tabbable.indexOf(active) : -1;
      event.preventDefault();
      const nextIdx =
        currentIdx === -1
          ? event.shiftKey
            ? tabbable.length - 1
            : 0
          : (currentIdx + (event.shiftKey ? -1 : 1) + tabbable.length) % tabbable.length;
      tabbable[nextIdx]?.focus({ preventScroll: true });
    };
    document.addEventListener('focusin', onFocusIn, true);
    window.addEventListener('keydown', onTab, true);
    return () => {
      document.removeEventListener('focusin', onFocusIn, true);
      window.removeEventListener('keydown', onTab, true);
    };
  }, [allowedFocusContainers, live]);

  // Expand the collapsed desktop left rail or mobile overlay sheet on navigation/settings
  // steps so workspaces, conversations, and Settings are actually visible.
  useEffect(() => {
    if (step.anchor !== 'workspace-navigation' && step.anchor !== 'settings') return;
    const isMobile = window.innerWidth < 768;
    if (!isMobile) {
      if (step.anchor !== 'workspace-navigation') return;
      const nav = findTourAnchor('workspace-navigation', document);
      if (!nav || nav.getBoundingClientRect().width > 80) return;
    }
    window.dispatchEvent(new CustomEvent('clio:school-sidebar', { detail: { open: true } }));
    return () => {
      window.dispatchEvent(new CustomEvent('clio:school-sidebar', { detail: { open: false } }));
    };
  }, [step.anchor]);

  // Open what the step teaches once the spotlight has arrived.
  useEffect(() => {
    openSettledRef.current = !step.open;
    if (!step.open || !step.anchor) return;
    const anchor = step.anchor;
    const stageEl = stageRef.current;
    const started = performance.now();
    let settleTimer = 0;
    let timer = window.setTimeout(function tryOpen() {
      const root = scope();
      const element = root ? findTourAnchor(anchor, root) : undefined;
      if (element) {
        openTrigger(element);
        settleTimer = window.setTimeout(() => {
          openSettledRef.current = true;
        }, 120);
      } else if (performance.now() - started < OPEN_TIMEOUT_MS) {
        timer = window.setTimeout(tryOpen, POLL_MS);
      } else {
        openSettledRef.current = true;
      }
    }, OPEN_DELAY_MS);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(settleTimer);
      // Close any popover or menu opened by this step when moving on.
      const root = scope();
      const element = root ? findTourAnchor(anchor, root) : undefined;
      if (element && element.getAttribute('aria-expanded') === 'true') {
        element.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
        );
        if (element.getAttribute('aria-expanded') === 'true') element.click();
      }
      for (const layer of openStageLayerElements(stageEl)) {
        layer.dispatchEvent(
          new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
        );
      }
    };
  }, [step, scope]);

  // `press` completion: clicking the single named control marks the step done.
  useEffect(() => {
    if (!step.press || !step.anchor) return;
    const anchor = step.anchor;
    const pressSelector = step.press;
    const onClick = (event: MouseEvent) => {
      if (!(event.target instanceof Node)) return;
      const root = scope();
      const anchorEl = root ? findTourAnchor(anchor, root) : undefined;
      const target = findStepTarget(pressSelector, anchorEl, stageRef.current);
      if (target && target.contains(event.target)) {
        setDoneStep(step.id);
      }
    };
    window.addEventListener('click', onClick, true);
    return () => window.removeEventListener('click', onClick, true);
  }, [step, scope]);

  // `waitFor: 'press'` completion (without a CSS selector): advance when the next
  // step's anchor appears (e.g. a dialog or panel opened) or when clicking inside
  // the current anchor opens a stage layer or changes the anchor state.
  useEffect(() => {
    if (step.waitFor !== 'press' || step.press || !step.anchor) return;
    const anchor = step.anchor;
    const nextAnchor = tutorial.steps[index + 1]?.anchor;
    const findVisibleAnchor = (
      name: Parameters<typeof findTourAnchor>[0],
    ): HTMLElement | undefined => {
      const root = scope();
      const direct = root ? findTourAnchor(name, root) : undefined;
      if (direct) {
        const r = direct.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) return direct;
      }
      for (const layer of openStageLayerElements(stageRef.current)) {
        const inside = findTourAnchor(name, layer);
        if (inside) {
          const r = inside.getBoundingClientRect();
          if (r.width > 0 && r.height > 0) return inside;
        }
      }
      return undefined;
    };

    const watchNextAnchor = Boolean(
      nextAnchor && nextAnchor !== anchor && !findVisibleAnchor(nextAnchor),
    );
    const initialLayers = openStageLayerElements(stageRef.current).length;
    const initialRoot = scope();
    const initialAnchorEl = initialRoot ? findTourAnchor(anchor, initialRoot) : undefined;
    const initialSig = initialAnchorEl ? anchorSignature(initialAnchorEl) : undefined;

    let checkTimer = 0;
    const checkDone = () => {
      if (watchNextAnchor && nextAnchor && findVisibleAnchor(nextAnchor)) {
        setDoneStep(step.id);
        return true;
      }
      if (!watchNextAnchor) {
        if (openStageLayerElements(stageRef.current).length > initialLayers) {
          setDoneStep(step.id);
          return true;
        }
        const root = scope();
        const el = root ? findTourAnchor(anchor, root) : undefined;
        if (el && initialSig !== undefined && anchorSignature(el) !== initialSig) {
          setDoneStep(step.id);
          return true;
        }
      }
      return false;
    };

    const onClick = (event: MouseEvent) => {
      if (!(event.target instanceof Node)) return;
      const root = scope();
      const anchorEl = root ? findTourAnchor(anchor, root) : undefined;
      const inAnchor = Boolean(anchorEl && anchorEl.contains(event.target));
      const inLayer = openStageLayerElements(stageRef.current).some((l) =>
        l.contains(event.target as Node),
      );
      if (!inAnchor && !inLayer) return;
      window.clearTimeout(checkTimer);
      checkTimer = window.setTimeout(() => {
        checkDone();
      }, 100);
    };

    const poll = window.setInterval(() => {
      if (watchNextAnchor && checkDone()) window.clearInterval(poll);
    }, POLL_MS);

    window.addEventListener('click', onClick, true);
    return () => {
      window.clearInterval(poll);
      window.clearTimeout(checkTimer);
      window.removeEventListener('click', onClick, true);
    };
  }, [index, scope, step, tutorial.steps]);

  // `change` and `interact` waits.
  useEffect(() => {
    const wait = step.waitFor;
    const anchor = step.anchor;
    if (!anchor || (wait !== 'change' && wait !== 'interact')) return;
    let initial: string | undefined;
    let watched: HTMLElement | undefined;
    const interacted = () => setDoneStep(step.id);
    const check = () => {
      const root = scope();
      const element =
        (root ? findTourAnchor(anchor, root) : undefined) ??
        openStageLayerElements(stageRef.current)
          .map((layer) => findTourAnchor(anchor, layer))
          .find((found): found is HTMLElement => Boolean(found));
      if (!element) return;
      if (wait === 'interact') {
        if (watched === element) return;
        watched?.removeEventListener('wheel', interacted, true);
        watched?.removeEventListener('pointerdown', interacted, true);
        watched = element;
        element.addEventListener('wheel', interacted, { capture: true, passive: true });
        element.addEventListener('pointerdown', interacted, true);
        return;
      }
      if (!openSettledRef.current) return;
      // Ignore any stage layer that contains the anchor itself (e.g. a Select inside DeployClioDialog);
      // only wait for transient popups/listboxes opened *above* the anchor to close.
      const layersOpen = openStageLayerElements(stageRef.current).some(
        (layer) => !layer.contains(element),
      );
      const signature = anchorSignature(element);
      if (initial === undefined) {
        if (!layersOpen || step.open) initial = signature;
      } else if (signature !== initial && !layersOpen) {
        window.clearInterval(timer);
        setDoneStep(step.id);
      }
    };
    const timer = window.setInterval(check, POLL_MS);
    check();
    return () => {
      window.clearInterval(timer);
      watched?.removeEventListener('wheel', interacted, true);
      watched?.removeEventListener('pointerdown', interacted, true);
    };
  }, [step, scope]);

  const onStageEvent = useCallback(
    (event: string) => {
      if (event === step.waitFor) setDoneStep(step.id);
    },
    [step],
  );

  // A finished action moves on by itself; exploring or `stay` steps wait for Next.
  useEffect(() => {
    if (!done || step.waitFor === 'interact' || step.stay) return;
    const timer = window.setTimeout(next, reduceMotion ? ADVANCE_REDUCED_MS : ADVANCE_MS);
    return () => window.clearTimeout(timer);
  }, [done, next, reduceMotion, step.waitFor, step.stay]);

  const Stage = tutorial.stage;
  // An app dialog (Quit, a shortcut's dialog) owns the screen: the whole tutorial
  // drops just under the modal layer (50), so its dim covers the card, and
  // takes no input until the dialog closes.
  const underModal = useAppModalOpen(host);
  const content = (
    <div
      className={underModal ? 'relative z-[49]' : 'contents'}
      data-school-session=""
      data-school-under-modal={underModal ? '' : undefined}
      inert={underModal}
    >
      {inStage && Stage ? (
        <Stage
          onEvent={onStageEvent}
          onPlacementChange={onPlacementChange}
          stageRef={stageRef}
          step={step}
        />
      ) : null}
      <SchoolOverlay
        count={tutorial.steps.length}
        done={done}
        inStage={inStage}
        index={index}
        onBack={() => {
          setDoneStep(undefined);
          onIndex(Math.max(0, index - 1));
        }}
        onNext={next}
        onSkip={() => {
          toast.dismiss();
          onFinish('dismissed');
        }}
        reduceMotion={reduceMotion}
        stageRef={stageRef}
        step={step}
      />
    </div>
  );
  return overlay ? createPortal(content, overlay) : content;
}
