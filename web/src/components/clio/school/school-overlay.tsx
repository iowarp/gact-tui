import { useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { CheckIcon } from 'lucide-react';
import { Button } from '@clio/view-kit/react/button';
import { findTourAnchor } from '@/lib/school/anchors';
import type { Step } from '@/lib/school/types';
import { cn } from '@clio/view-kit/react/cn';
import {
  CARD_WIDTH,
  clearOfCard,
  cardPosition,
  findStepTarget,
  openStageLayerElements,
  SPOTLIGHT_GAP,
  unionBox,
  visibleBox,
  type CardContainerHints,
  type TourBox,
} from './school-spotlight';
import { ph, t } from '@lingui/core/macro';

/** How long a missing anchor/focus may still be mounting before the step is reported as degraded. */
const ANCHOR_GRACE_MS = 1500;
/** Frames the scroller must hold still before a step's focus is scrolled into view. */
const SETTLED_FRAMES = 6;

function sameBox(a: TourBox | undefined, b: TourBox | undefined): boolean {
  return (
    a === b ||
    Boolean(
      a &&
        b &&
        a.top === b.top &&
        a.left === b.left &&
        a.width === b.width &&
        a.height === b.height,
    )
  );
}

function openPopupBoxes(
  stage: HTMLElement | null,
  anchor: HTMLElement | undefined,
): { boxes: TourBox[]; hasModalDialog: boolean } {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const boxes: TourBox[] = [];
  let hasModalDialog = false;
  for (const node of openStageLayerElements(stage, anchor)) {
    // When the step's anchor is already inside this dialog/layer, hug the anchor itself
    // rather than expanding the spotlight ring to the enclosing dialog.
    if (anchor && (node === anchor || node.contains(anchor))) continue;
    const isDialog =
      node.getAttribute('data-slot') === 'dialog-content' || node.getAttribute('role') === 'dialog';
    if (isDialog) hasModalDialog = true;
    const box = visibleBox(node.getBoundingClientRect(), undefined, vw, vh);
    if (box) boxes.push(box);
  }
  return { boxes, hasModalDialog };
}

/** The nearest scrollable ancestor of `element`, whose edges clip what of it shows. */
function scrollerOf(element: HTMLElement | undefined): HTMLElement | undefined {
  for (let node = element?.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node);
    if (
      (overflowY === 'auto' || overflowY === 'scroll') &&
      node.scrollHeight > node.clientHeight + 2
    ) {
      return node;
    }
  }
  return undefined;
}

function intersect(a: DOMRect | undefined, b: DOMRect | undefined): DOMRect | undefined {
  if (!a || !b) return a ?? b;
  const left = Math.max(a.left, b.left);
  const top = Math.max(a.top, b.top);
  return new DOMRect(
    left,
    top,
    Math.max(0, Math.min(a.right, b.right) - left),
    Math.max(0, Math.min(a.bottom, b.bottom) - top),
  );
}

function accessibleName(element: HTMLElement): string {
  const ariaLabel = element.getAttribute('aria-label')?.trim();
  if (ariaLabel) return ariaLabel;
  const text = element.textContent?.replace(/\s+/gu, ' ').trim();
  return text || '';
}

interface AnchorMeasurement {
  box?: TourBox;
  focus?: TourBox;
  avoidBoxes?: readonly TourBox[];
  containerHints?: CardContainerHints;
  pressLabel?: string;
  focusMissing?: string;
  vw?: number;
  vh?: number;
}

function sameBoxList(a: readonly TourBox[] | undefined, b: readonly TourBox[]): boolean {
  if (!a || a.length !== b.length) return false;
  for (let i = 0; i < b.length; i++) {
    if (!sameBox(a[i], b[i])) return false;
  }
  return true;
}

const CONTENT_AVOID_ANCHORS = [
  'artifact-card',
  'interactive-surface',
  'side-panel-tabs',
  'provider-cloud',
  'discover-card',
  'extensions-show',
  'extensions-add',
  'agent-list',
  'deploy-submit',
] as const;

const CONTENT_AVOID_SELECTORS = [
  '[data-slot="state-view"]',
  '[data-slot="empty-note"]',
  '[data-slot="dialog-footer"]',
  '[data-slot="file-text-view"] pre',
  '[data-slot="image-resource-view"]',
  '[data-slot="extension-search"]',
  '[data-slot="extension-registry"]',
  '[data-slot="item-row"]',
  '[data-slot="list-row"]',
  '[role="treeitem"]',
  '[data-slot="workbench-list-header"]',
  '[data-slot="settings-group-label"]',
] as const;

/**
 * For full-height list/tree containers, measure the tight union of their visible
 * row items instead of framing hundreds of pixels of empty scroll space below.
 */
function tightTargetRect(element: HTMLElement): DOMRect {
  const role = element.getAttribute('role');
  if (role === 'tree' || role === 'list') {
    const items = element.querySelectorAll<HTMLElement>(
      '[role="treeitem"], [role="listitem"], [data-slot="list-row"]',
    );
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (const item of items) {
      const r = item.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      if (r.left < left) left = r.left;
      if (r.top < top) top = r.top;
      if (r.right > right) right = r.right;
      if (r.bottom > bottom) bottom = r.bottom;
    }
    if (right > left && bottom > top) {
      return new DOMRect(left, top, right - left, bottom - top);
    }
  }
  return element.getBoundingClientRect();
}

function collectAvoidBoxes(
  step: Step,
  anchorEl: HTMLElement | undefined,
  stageEl: HTMLElement | null,
  inStage: boolean,
  vw: number,
  vh: number,
): TourBox[] {
  const avoid: TourBox[] = [];
  if (!inStage || !stageEl) return avoid;
  const anchorRect = anchorEl?.getBoundingClientRect();
  // When the anchor itself fills most of the viewport (e.g. side-panel on narrow
  // screens), the card must sit over part of it — collect its inner content boxes
  // so the card settles in empty space rather than over tabs, headers, or rows.
  const fullViewportAnchor = Boolean(
    anchorRect && anchorRect.height > vh * 0.65 && anchorRect.width > vw * 0.55,
  );
  const pushNode = (node: Element | null | undefined) => {
    if (!(node instanceof HTMLElement)) return;
    if (
      anchorEl &&
      (node === anchorEl ||
        node.contains(anchorEl) ||
        (!fullViewportAnchor && anchorEl.contains(node)))
    ) {
      return;
    }
    const b = visibleBox(node.getBoundingClientRect(), undefined, vw, vh);
    if (b) avoid.push(b);
  };
  pushNode(stageEl.querySelector('[data-practice-window-header]'));
  for (const heading of stageEl.querySelectorAll('h1, h2')) {
    if (!heading.closest('[data-practice-window-header]')) pushNode(heading);
  }
  for (const anchorId of CONTENT_AVOID_ANCHORS) {
    if (step.anchor === anchorId) continue;
    for (const node of stageEl.querySelectorAll(`[data-tour="${anchorId}"]`)) {
      pushNode(node);
    }
  }
  for (const selector of CONTENT_AVOID_SELECTORS) {
    for (const node of stageEl.querySelectorAll(selector)) {
      pushNode(node);
    }
  }
  if (step.avoid?.length) {
    for (const entry of step.avoid) {
      const selector = /^[a-z0-9-]+$/u.test(entry) ? `[data-tour="${entry}"]` : entry;
      for (const node of stageEl.querySelectorAll(selector)) {
        pushNode(node);
      }
    }
  }
  return avoid;
}

/** Follows the step's anchor every frame, so the spotlight tracks layout, scroll and resize. */
function useAnchorMeasurement(
  step: Step,
  scope: RefObject<HTMLElement | null>,
  inStage: boolean,
  reduceMotion: boolean,
): AnchorMeasurement {
  const [state, setState] = useState<AnchorMeasurement>({});
  useLayoutEffect(() => {
    let frame = 0;
    let currentBox: TourBox | undefined | null = null;
    let currentFocus: TourBox | undefined;
    let currentAvoid: readonly TourBox[] | undefined;
    let currentPressLabel: string | undefined;
    let currentFocusMissing: string | undefined;
    let currentVw = 0;
    let currentVh = 0;
    let scrolledHeight: number | undefined;
    let focusScrollAttempts = 0;
    let lastScrollTarget: HTMLElement | undefined;
    let stillFrames = 0;
    let lastScrollTop: number | undefined;
    let measured: HTMLElement | undefined;
    let scroller: HTMLElement | undefined;
    const started = performance.now();
    let warned = false;

    const tick = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const root = inStage ? (scope.current ?? document) : document;
      let element = step.anchor && root ? findTourAnchor(step.anchor, root) : undefined;
      if (!element && step.anchor && inStage) {
        for (const layer of openStageLayerElements(scope.current)) {
          const found = findTourAnchor(step.anchor, layer);
          if (found) {
            element = found;
            break;
          }
        }
      }
      // Fall back to the real app chrome when a stage-hosted tutorial points at
      // a shell control outside the practice stage (e.g. `side-panel-toggle`).
      if (!element && step.anchor && inStage) {
        element = findTourAnchor(step.anchor, document);
      }
      const height = element?.offsetHeight ?? 0;
      if (
        element &&
        !step.focus &&
        (scrolledHeight === undefined || height > scrolledHeight + 24)
      ) {
        scrolledHeight = height;
        focusScrollAttempts = 0;
        stillFrames = 0;
        element.scrollIntoView({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' });
      }
      if (element !== measured) {
        measured = element;
        scroller = scrollerOf(element);
      }
      if (!element && step.anchor && !warned && performance.now() - started > ANCHOR_GRACE_MS) {
        warned = true;
        if (import.meta.env.DEV) {
          console.warn(`School: anchor "${step.anchor}" is not on screen; showing a centred card.`);
        }
      }

      const inRoot = !element || !(root instanceof HTMLElement) || root.contains(element);
      const composerElement =
        inStage && inRoot && root instanceof HTMLElement
          ? findTourAnchor('composer', root)
          : undefined;
      const composer =
        composerElement && element && !composerElement.contains(element)
          ? composerElement.getBoundingClientRect()
          : undefined;
      const rootRect =
        inRoot && root instanceof HTMLElement ? root.getBoundingClientRect() : undefined;
      // Keep stage rings strictly below the stage's own top header bar (e.g. "Practice conversation").
      const stageHeader =
        inRoot && root instanceof HTMLElement
          ? root.querySelector<HTMLElement>(':scope > header')
          : null;
      const stageHeaderBottom = stageHeader?.getBoundingClientRect().bottom;
      const contentRect =
        rootRect &&
        stageHeaderBottom !== undefined &&
        stageHeaderBottom > rootRect.top &&
        stageHeaderBottom < rootRect.bottom &&
        element &&
        element !== root &&
        !stageHeader?.contains(element)
          ? new DOMRect(
              rootRect.left,
              stageHeaderBottom,
              rootRect.width,
              rootRect.bottom - stageHeaderBottom,
            )
          : rootRect;
      const shown = intersect(contentRect, scroller?.getBoundingClientRect());
      const bounds =
        shown &&
        composer &&
        composer.top > shown.top &&
        composer.top < shown.bottom &&
        composer.left < shown.right &&
        composer.right > shown.left
          ? new DOMRect(shown.left, shown.top, shown.width, composer.top - shown.top)
          : shown;

      const anchorBox = element
        ? visibleBox(element.getBoundingClientRect(), bounds, vw, vh)
        : undefined;
      const { boxes: popups, hasModalDialog } = openPopupBoxes(scope.current, element);
      const popupUnion = popups.length ? popups.reduce(unionBox) : undefined;
      // When a modal dialog opens above a trigger anchor outside it, hug the dialog
      // instead of stretching one ring across both the background button and the dialog.
      const nextBox =
        hasModalDialog && popupUnion
          ? popupUnion
          : anchorBox
            ? popups.reduce(unionBox, anchorBox)
            : popupUnion;

      const stageEl = scope.current;
      const winRect = stageEl?.hasAttribute('data-school-practice-window')
        ? stageEl.getBoundingClientRect()
        : undefined;
      const sidebarEl = stageEl?.querySelector<HTMLElement>('aside, nav[aria-label]');
      const sidebarRect = sidebarEl?.getBoundingClientRect();
      const nextHints: CardContainerHints | undefined = winRect
        ? {
            windowBounds: {
              top: winRect.top,
              left: winRect.left,
              width: winRect.width,
              height: winRect.height,
            },
            sidebarRight:
              sidebarRect && sidebarRect.width > 40 && sidebarRect.right < winRect.right - 200
                ? sidebarRect.right
                : undefined,
          }
        : undefined;

      const targetSelector = step.focus ?? step.press;
      const focusElement = findStepTarget(step.focus, element, scope.current);
      const pressElement = findStepTarget(step.press, element, scope.current);
      const scrollTarget = focusElement ?? pressElement;
      if (scrollTarget !== lastScrollTarget) {
        lastScrollTarget = scrollTarget;
        focusScrollAttempts = 0;
        stillFrames = 0;
      }

      const targetScroller = (scrollTarget ? scrollerOf(scrollTarget) : undefined) ?? scroller;
      const targetShown = intersect(contentRect, targetScroller?.getBoundingClientRect());
      const targetBounds =
        targetShown &&
        composer &&
        composer.top > targetShown.top &&
        composer.top < targetShown.bottom &&
        composer.left < targetShown.right &&
        composer.right > targetShown.left
          ? new DOMRect(
              targetShown.left,
              targetShown.top,
              targetShown.width,
              composer.top - targetShown.top,
            )
          : targetShown;
      const lane =
        targetScroller?.parentElement?.querySelector('[data-slot="transcript-control-lane"]') ??
        targetScroller?.querySelector('[data-slot="transcript-control-lane"]');
      const laneTop = lane?.getBoundingClientRect().top;
      const focusBounds =
        targetBounds &&
        laneTop !== undefined &&
        laneTop > targetBounds.top &&
        laneTop < targetBounds.bottom
          ? new DOMRect(
              targetBounds.left,
              targetBounds.top,
              targetBounds.width,
              laneTop - targetBounds.top,
            )
          : targetBounds;

      if (scrollTarget && focusBounds && targetScroller && focusScrollAttempts < 5) {
        stillFrames = targetScroller.scrollTop === lastScrollTop ? stillFrames + 1 : 0;
        lastScrollTop = targetScroller.scrollTop;
        if (stillFrames >= SETTLED_FRAMES) {
          const rect = tightTargetRect(scrollTarget);
          const above = rect.top - focusBounds.top;
          const below = rect.bottom - focusBounds.bottom;
          const delta = above < 0 ? above - 8 : below > 0 ? Math.min(below + 8, above) : 0;
          if (Math.abs(delta) > 1) {
            focusScrollAttempts += 1;
            stillFrames = 0;
            if (delta < 0) {
              // Yield transcript autoscroll so layout-follow does not snap back to bottom.
              targetScroller.dispatchEvent(
                new WheelEvent('wheel', { deltaY: -1, bubbles: true, cancelable: true }),
              );
            }
            targetScroller.scrollBy({ top: delta, behavior: 'auto' });
          } else {
            focusScrollAttempts = 5;
          }
        }
      }

      const explicitFocus = scrollTarget
        ? visibleBox(tightTargetRect(scrollTarget), focusBounds, vw, vh)
        : undefined;
      // When spotlightFocus is set, only union popups that sit *above* the focus
      // target (e.g. a dropdown it opened), never a dialog that contains it.
      const focusPopups =
        step.spotlightFocus && scrollTarget
          ? openStageLayerElements(scope.current, element)
              .filter((layer) => !layer.contains(scrollTarget))
              .map((layer) => visibleBox(layer.getBoundingClientRect(), undefined, vw, vh))
              .filter((b): b is TourBox => Boolean(b))
          : popups;
      const effectiveBox =
        step.spotlightFocus && explicitFocus
          ? focusPopups.reduce(unionBox, explicitFocus)
          : nextBox;
      // When an anchor lives inside an open dialog, keep that control uncovered;
      // otherwise keep any open popup/menu itself uncovered.
      const inDialog = !!element?.closest('[data-slot="dialog-content"], [role="alertdialog"]');
      const nextFocus = explicitFocus ?? (inDialog && anchorBox ? anchorBox : popupUnion);
      const nextAvoid = collectAvoidBoxes(step, element, scope.current, inStage, vw, vh);
      const nextPressLabel = pressElement ? accessibleName(pressElement) || undefined : undefined;
      const elapsed = performance.now() - started;
      const nextFocusMissing =
        targetSelector && !scrollTarget && elapsed > ANCHOR_GRACE_MS ? targetSelector : undefined;

      if (
        currentBox === null ||
        !sameBox(currentBox, effectiveBox) ||
        !sameBox(currentFocus, nextFocus) ||
        !sameBoxList(currentAvoid, nextAvoid) ||
        currentPressLabel !== nextPressLabel ||
        currentFocusMissing !== nextFocusMissing ||
        currentVw !== vw ||
        currentVh !== vh
      ) {
        currentBox = effectiveBox;
        currentFocus = nextFocus;
        currentAvoid = nextAvoid;
        currentPressLabel = nextPressLabel;
        currentFocusMissing = nextFocusMissing;
        currentVw = vw;
        currentVh = vh;
        setState({
          box: effectiveBox,
          focus: nextFocus,
          avoidBoxes: nextAvoid,
          containerHints: nextHints,
          pressLabel: nextPressLabel,
          focusMissing: nextFocusMissing,
          vw,
          vh,
        });
      }
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [step, scope, inStage, reduceMotion]);
  return state;
}

export interface SchoolOverlayProps {
  step: Step;
  /** The learner did what the step asked. */
  done: boolean;
  inStage: boolean;
  index: number;
  count: number;
  stageRef: RefObject<HTMLElement | null>;
  reduceMotion: boolean;
  onBack: () => void;
  onNext: () => void;
  onSkip: () => void;
}

/** The one spotlight and step card every CLIO School tutorial step uses. */
export function SchoolOverlay({
  step,
  done,
  inStage,
  index,
  count,
  stageRef,
  reduceMotion,
  onBack,
  onNext,
  onSkip,
}: SchoolOverlayProps) {
  const {
    box: anchorBox,
    focus,
    avoidBoxes,
    containerHints,
    pressLabel,
    focusMissing,
    vw,
    vh,
  } = useAnchorMeasurement(step, stageRef, inStage, reduceMotion);
  const card = useRef<HTMLDivElement>(null);
  const [cardHeight, setCardHeight] = useState(180);
  useLayoutEffect(() => {
    const element = card.current;
    if (!element) return;
    const observer = new ResizeObserver(() => setCardHeight(element.offsetHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    card.current?.focus({ preventScroll: true });
  }, [step.id]);

  const viewportW = vw ?? window.innerWidth;
  const viewportH = vh ?? window.innerHeight;
  const position = cardPosition(
    anchorBox,
    cardHeight,
    viewportW,
    viewportH,
    focus,
    avoidBoxes,
    containerHints,
  );
  const box = clearOfCard(
    anchorBox,
    position,
    cardHeight,
    SPOTLIGHT_GAP,
    focus,
    viewportW,
    viewportH,
  );
  const last = index === count - 1;
  const titleId = `tour-step-${step.id}-title`;
  const bodyId = `tour-step-${step.id}-body`;
  const transition = reduceMotion
    ? undefined
    : 'transition-[top,left,width,height] duration-200 ease-out motion-reduce:transition-none';
  const promptText = pressLabel ? t`Press ${ph({ name: pressLabel })}.` : step.tryIt;

  return (
    <>
      <div className="pointer-events-none fixed inset-0 z-[45]" data-tour-overlay="">
        {box ? (
          <>
            <div
              className={cn('pointer-events-auto fixed inset-x-0 top-0 bg-scrim', transition)}
              style={{ height: Math.max(0, box.top) }}
            />
            <div
              className={cn('pointer-events-auto fixed inset-x-0 bottom-0 bg-scrim', transition)}
              style={{ top: box.top + box.height }}
            />
            <div
              className={cn('pointer-events-auto fixed left-0 bg-scrim', transition)}
              style={{ top: box.top, height: box.height, width: Math.max(0, box.left) }}
            />
            <div
              className={cn('pointer-events-auto fixed right-0 bg-scrim', transition)}
              style={{ top: box.top, height: box.height, left: box.left + box.width }}
            />
          </>
        ) : (
          <div className="pointer-events-auto fixed inset-x-0 top-[var(--app-banner-offset,0px)] bottom-0 bg-scrim" />
        )}
      </div>
      {box ? (
        <div
          aria-hidden="true"
          className={cn(
            'pointer-events-none fixed z-[115] rounded-lg ring-2 ring-primary',
            transition,
          )}
          data-tour-ring=""
          style={box}
        />
      ) : null}
      {/* Above menus and practice dialogs (110), beside what they show. */}
      <div
        aria-describedby={bodyId}
        aria-labelledby={titleId}
        aria-modal="false"
        className={cn(
          'pointer-events-auto fixed z-[120] rounded-[10px] border border-border bg-popover p-4 text-ui leading-[1.45] text-popover-foreground shadow-xl outline-none',
          position ? undefined : 'top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2',
        )}
        data-keeps-dialog=""
        data-tour-card=""
        {...(box ? {} : { 'data-tour-fallback': step.anchor ?? 'none' })}
        {...(focusMissing ? { 'data-tour-focus-missing': focusMissing } : {})}
        data-tour-step={step.id}
        ref={card}
        role="dialog"
        style={position ?? { width: `min(${CARD_WIDTH}px, calc(100vw - ${SPOTLIGHT_GAP * 2}px))` }}
        tabIndex={-1}
      >
        <p className="flex items-center gap-2 text-label text-muted-foreground">
          <span>{t`Step ${ph({ step: index + 1 })} of ${count}`}</span>
        </p>
        <h2 className="mt-1 text-[0.875rem] font-medium" id={titleId}>
          {step.title}
        </h2>
        <div id={bodyId}>
          <p className="mt-1 text-muted-foreground">{step.body}</p>
          {promptText && !done ? (
            <p className="mt-2">
              <span className="font-medium">{t`Try it:`} </span>
              {promptText}
            </p>
          ) : null}
          <p aria-live="polite" className="mt-2 flex items-center gap-1.5 empty:hidden">
            {done ? (
              <>
                <CheckIcon aria-hidden="true" className="size-4 text-primary" />
                <span className="font-medium">
                  {step.waitFor === 'interact' || step.stay
                    ? t`Done. Keep exploring, or press Next.`
                    : t`Done`}
                </span>
              </>
            ) : null}
          </p>
        </div>
        <div className="mt-4 flex items-center justify-between gap-2">
          {last ? (
            <span />
          ) : (
            <Button onClick={onSkip} size="sm" variant="ghost">
              {t`Skip tutorial`}
            </Button>
          )}
          <div className="flex gap-2">
            {index > 0 ? (
              <Button onClick={onBack} size="sm" variant="outline">
                {t`Back`}
              </Button>
            ) : null}
            <Button onClick={onNext} size="sm">
              {last ? t`Done` : t`Next`}
            </Button>
          </div>
        </div>
      </div>
    </>
  );
}
