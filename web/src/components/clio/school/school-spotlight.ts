/** A screen rectangle in viewport pixels. */
export interface TourBox {
  top: number;
  left: number;
  width: number;
  height: number;
}

/** Where the step card sits; its height is measured separately. */
export interface TourCardPlacement {
  top: number;
  left: number;
  width: number;
}

export const SPOTLIGHT_PAD = 3;
export const SPOTLIGHT_GAP = 12;
export const SPOTLIGHT_RING = 2;
export const CARD_WIDTH = 352;
/** Narrowest the card gets to stay beside the spotlight instead of over it. */
export const MIN_CARD_WIDTH = 280;

/**
 * Intersect `rect` with `bounds` and viewport first, then pad each edge
 * independently so overflow on one edge (e.g. a tall surface extending below
 * the viewport) never collapses horizontal padding and clips text.
 */
export function visibleBox(
  rect: Pick<DOMRect, 'top' | 'left' | 'right' | 'bottom'>,
  bounds: Pick<DOMRect, 'top' | 'left' | 'right' | 'bottom'> | undefined,
  vw: number,
  vh: number,
): TourBox | undefined {
  const cTop = Math.max(rect.top, bounds?.top ?? 0, 0);
  const cLeft = Math.max(rect.left, bounds?.left ?? 0, 0);
  const cBottom = Math.min(rect.bottom, bounds?.bottom ?? Infinity, vh);
  const cRight = Math.min(rect.right, bounds?.right ?? Infinity, vw);
  if (cBottom - cTop <= 0 || cRight - cLeft <= 0) return undefined;

  const padTop = Math.min(SPOTLIGHT_PAD, Math.max(-SPOTLIGHT_RING, cTop - SPOTLIGHT_RING));
  const padLeft = Math.min(SPOTLIGHT_PAD, Math.max(-SPOTLIGHT_RING, cLeft - SPOTLIGHT_RING));
  const padRight = Math.min(SPOTLIGHT_PAD, Math.max(-SPOTLIGHT_RING, vw - cRight - SPOTLIGHT_RING));
  const padBottom = Math.min(
    SPOTLIGHT_PAD,
    Math.max(-SPOTLIGHT_RING, vh - cBottom - SPOTLIGHT_RING),
  );

  const minTop = bounds ? bounds.top + SPOTLIGHT_RING : SPOTLIGHT_RING;
  const minLeft = bounds ? bounds.left + SPOTLIGHT_RING : SPOTLIGHT_RING;
  const maxBottom = bounds ? Math.min(bounds.bottom - SPOTLIGHT_RING, vh - SPOTLIGHT_RING) : vh - SPOTLIGHT_RING;
  const maxRight = bounds ? Math.min(bounds.right - SPOTLIGHT_RING, vw - SPOTLIGHT_RING) : vw - SPOTLIGHT_RING;

  const top = Math.max(cTop - padTop, minTop);
  const left = Math.max(cLeft - padLeft, minLeft);
  const bottom = Math.min(cBottom + padBottom, maxBottom);
  const right = Math.min(cRight + padRight, maxRight);

  return bottom - top > SPOTLIGHT_PAD && right - left > SPOTLIGHT_PAD
    ? { top, left, width: right - left, height: bottom - top }
    : undefined;
}

export function unionBox(a: TourBox, b: TourBox): TourBox {
  const top = Math.min(a.top, b.top);
  const left = Math.min(a.left, b.left);
  return {
    top,
    left,
    width: Math.max(a.left + a.width, b.left + b.width) - left,
    height: Math.max(a.top + a.height, b.top + b.height) - top,
  };
}

function overlapArea(a: TourBox, b: TourBox | undefined): number {
  if (!b) return 0;
  const w = Math.max(0, Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left));
  const h = Math.max(0, Math.min(a.top + a.height, b.top + b.height) - Math.max(a.top, b.top));
  return w * h;
}

function totalOverlap(a: TourBox, list: readonly TourBox[] | undefined): number {
  if (!list?.length) return 0;
  let sum = 0;
  for (const item of list) sum += overlapArea(a, item);
  return sum;
}

function centerDistance(a: TourBox, b: TourBox): number {
  const ax = a.left + a.width / 2;
  const ay = a.top + a.height / 2;
  const bx = b.left + b.width / 2;
  const by = b.top + b.height / 2;
  return Math.abs(ax - bx) + Math.abs(ay - by);
}

/**
 * Where the card sits: below, above, right or left of the spotlight.
 * Prefers full width (352px) and zero overlap with `focus`, `box`, and `avoid`
 * (e.g. practice window header, next target, or lists); when overlapping is
 * unavoidable, minimizes overlap with `focus` first, then `box`, then `avoid`,
 * breaking ties by proximity to `focus ?? box`. Every candidate is clamped
 * inside the viewport.
 */
export interface CardContainerHints {
  /** Practice window bounds; when wide enough, keep cards inside rather than overhanging by a few px. */
  windowBounds?: TourBox;
  /** Right edge of a settings sidebar; nudge cards clear if they would straddle it by a few px. */
  sidebarRight?: number;
}

export function cardPosition(
  box: TourBox | undefined,
  cardHeight: number,
  vw: number,
  vh: number,
  focus?: TourBox,
  avoid?: readonly TourBox[],
  hints?: CardContainerHints,
): TourCardPlacement | undefined {
  if (!box) return undefined;
  const full = Math.max(0, Math.min(CARD_WIDTH, vw - SPOTLIGHT_GAP * 2));
  const win = hints?.windowBounds;
  const useWinX = Boolean(win && win.width >= full + SPOTLIGHT_GAP * 2);
  const minLeft = useWinX && win ? Math.max(SPOTLIGHT_GAP, win.left + SPOTLIGHT_GAP) : SPOTLIGHT_GAP;
  const maxRight =
    useWinX && win ? Math.min(vw - SPOTLIGHT_GAP, win.left + win.width - SPOTLIGHT_GAP) : vw - SPOTLIGHT_GAP;
  const clampLeft = (left: number, width: number) => {
    let x = Math.max(minLeft, Math.min(left, maxRight - width));
    // Avoid straddling a practice sidebar divider by a small sliver when room exists to its right.
    const sb = hints?.sidebarRight;
    if (sb !== undefined && x < sb && x + width > sb && sb - x <= 32) {
      const nudged = sb + 8;
      if (nudged + width <= maxRight) x = nudged;
    }
    return x;
  };
  const clampTop = (top: number) =>
    Math.max(SPOTLIGHT_GAP, Math.min(top, vh - cardHeight - SPOTLIGHT_GAP));
  const make = (top: number, left: number, width: number): TourCardPlacement => ({
    top: clampTop(top),
    left: clampLeft(left, width),
    width,
  });

  const right = box.left + box.width;
  const bottom = box.top + box.height;
  const roomRight = maxRight - right - SPOTLIGHT_GAP;
  const roomLeft = box.left - minLeft - SPOTLIGHT_GAP;

  const fullCandidates: TourCardPlacement[] = [];
  const pushAround = (target: TourBox) => {
    const tRight = target.left + target.width;
    const tBottom = target.top + target.height;
    if (tBottom + SPOTLIGHT_GAP + cardHeight <= vh - SPOTLIGHT_GAP) {
      fullCandidates.push(
        make(tBottom + SPOTLIGHT_GAP, target.left, full),
        make(tBottom + SPOTLIGHT_GAP, tRight - full, full),
        make(tBottom + SPOTLIGHT_GAP, minLeft, full),
        make(tBottom + SPOTLIGHT_GAP, maxRight - full, full),
      );
    }
    if (target.top - SPOTLIGHT_GAP - cardHeight >= SPOTLIGHT_GAP) {
      fullCandidates.push(
        make(target.top - SPOTLIGHT_GAP - cardHeight, target.left, full),
        make(target.top - SPOTLIGHT_GAP - cardHeight, tRight - full, full),
        make(target.top - SPOTLIGHT_GAP - cardHeight, minLeft, full),
        make(target.top - SPOTLIGHT_GAP - cardHeight, maxRight - full, full),
      );
    }
    if (maxRight - tRight - SPOTLIGHT_GAP >= full) {
      fullCandidates.push(
        make(target.top, tRight + SPOTLIGHT_GAP, full),
        make(tBottom - cardHeight, tRight + SPOTLIGHT_GAP, full),
      );
    }
    if (target.left - minLeft - SPOTLIGHT_GAP >= full) {
      fullCandidates.push(
        make(target.top, target.left - SPOTLIGHT_GAP - full, full),
        make(tBottom - cardHeight, target.left - SPOTLIGHT_GAP - full, full),
      );
    }
  };

  pushAround(box);
  if (focus) pushAround(focus);

  // Also try right below/above avoided blocks (aligned with focus/box) so the card
  // clears an empty state, section heading, or list without jumping over rows.
  if (avoid?.length) {
    const ref = focus ?? box;
    const refRight = ref.left + ref.width;
    let maxAvoidBottom = 0;
    for (const item of avoid) {
      const iBottom = item.top + item.height;
      if (iBottom > maxAvoidBottom) maxAvoidBottom = iBottom;
      if (iBottom + SPOTLIGHT_GAP + cardHeight <= vh - SPOTLIGHT_GAP) {
        fullCandidates.push(
          make(iBottom + SPOTLIGHT_GAP, refRight - full, full),
          make(iBottom + SPOTLIGHT_GAP, ref.left, full),
        );
      }
      if (item.top - SPOTLIGHT_GAP - cardHeight >= SPOTLIGHT_GAP) {
        fullCandidates.push(
          make(item.top - SPOTLIGHT_GAP - cardHeight, refRight - full, full),
          make(item.top - SPOTLIGHT_GAP - cardHeight, ref.left, full),
        );
      }
    }
    if (maxAvoidBottom > 0 && maxAvoidBottom + SPOTLIGHT_GAP + cardHeight <= vh - SPOTLIGHT_GAP) {
      fullCandidates.push(
        make(maxAvoidBottom + SPOTLIGHT_GAP, refRight - full, full),
        make(maxAvoidBottom + SPOTLIGHT_GAP, ref.left, full),
      );
    }
  }

  // Viewport edge fallbacks (bottom-right, bottom-left, top-right, top-left) so a
  // full-panel anchor (e.g. plugin-page) still avoids headers and key controls.
  fullCandidates.push(
    make(vh - cardHeight - SPOTLIGHT_GAP, maxRight - full, full),
    make(vh - cardHeight - SPOTLIGHT_GAP, box.left, full),
    make(vh - cardHeight - SPOTLIGHT_GAP, minLeft, full),
    make(bottom + SPOTLIGHT_GAP, box.left, full),
    make(box.top - SPOTLIGHT_GAP - cardHeight, box.left, full),
    make(box.top, right + SPOTLIGHT_GAP, full),
    make(box.top, box.left - SPOTLIGHT_GAP - full, full),
    make(SPOTLIGHT_GAP, maxRight - full, full),
    make(SPOTLIGHT_GAP, box.left, full),
    make(SPOTLIGHT_GAP, minLeft, full),
  );

  // If a side has room for a narrowed card (>= MIN_CARD_WIDTH), include it when
  // no full-width placement avoids overlapping the spotlight, focus, or avoided regions cleanly.
  const allCandidates = [...fullCandidates];
  const minNarrow = Math.min(MIN_CARD_WIDTH, full);
  const needsNarrow = fullCandidates.every(
    (c) =>
      overlapArea({ ...c, height: cardHeight }, box) > 0 ||
      overlapArea({ ...c, height: cardHeight }, focus) > 0 ||
      totalOverlap({ ...c, height: cardHeight }, avoid) > 0,
  );
  if (roomRight >= minNarrow && (roomRight >= 320 || needsNarrow)) {
    const w = Math.min(full, roomRight);
    allCandidates.push(
      make(box.top, right + SPOTLIGHT_GAP, w),
      make(bottom - cardHeight, right + SPOTLIGHT_GAP, w),
    );
  }
  if (roomLeft >= minNarrow && (roomLeft >= 320 || needsNarrow)) {
    const w = Math.min(full, roomLeft);
    allCandidates.push(
      make(box.top, box.left - SPOTLIGHT_GAP - w, w),
      make(bottom - cardHeight, box.left - SPOTLIGHT_GAP - w, w),
    );
  }

  const target = focus ?? box;
  const focusIsControl = Boolean(focus && focus.width * focus.height <= 120_000);
  const cardRect = (c: TourCardPlacement): TourBox => ({ ...c, height: cardHeight });
  const canClearBox = allCandidates.some((c) => overlapArea(cardRect(c), box) === 0);
  const worse = (a: TourCardPlacement, b: TourCardPlacement) => {
    const ra = cardRect(a);
    const rb = cardRect(b);
    if (focusIsControl) {
      const focusDiff = overlapArea(ra, focus) - overlapArea(rb, focus);
      if (focusDiff !== 0) return focusDiff;
    }
    const boxA = overlapArea(ra, box);
    const boxB = overlapArea(rb, box);
    const avoidA = totalOverlap(ra, avoid);
    const avoidB = totalOverlap(rb, avoid);
    // When a placement can stay completely outside the spotlight, never cover it.
    // When every placement must overlap a full-viewport spotlight (e.g. a phone
    // side panel), avoid covering visible content (tabs, rows, headings) first.
    if (canClearBox) {
      if (boxA !== boxB) return boxA - boxB;
      if (avoidA !== avoidB) return avoidA - avoidB;
    } else {
      if (avoidA !== avoidB) return avoidA - avoidB;
      if (boxA !== boxB) return boxA - boxB;
    }
    // Prefer full-width cards when overlap is tied, then proximity to focus/anchor.
    if (a.width !== b.width) return b.width - a.width;
    return centerDistance(ra, target) - centerDistance(rb, target);
  };
  return allCandidates.reduce((best, next) => (worse(next, best) < 0 ? next : best));
}

/**
 * A card with no room beside the spotlight stacks over part of it (a phone's
 * full-height practice stage). The lit area is then the part the card leaves
 * clear, preferring whichever side contains `focus` (so an open popup or top
 * toolbar is never sliced out of the spotlight).
 */
export function clearOfCard(
  box: TourBox | undefined,
  card: TourCardPlacement | undefined,
  cardHeight: number,
  gap: number,
  focus?: TourBox,
  vw?: number,
  vh?: number,
): TourBox | undefined {
  if (!box || !card) return box;
  // For a full-viewport container anchor (e.g. the side panel or practice conversation
  // at phone width), keep the whole container ringed and lay the card over it instead
  // of shrinking the ring to the leftover strip under the card.
  if (vw && vh && box.height > vh * 0.65 && box.width > vw * 0.55) {
    return box;
  }
  const bottom = box.top + box.height;
  const cardBottom = card.top + cardHeight;
  const covers =
    card.left < box.left + box.width &&
    card.left + card.width > box.left &&
    card.top < bottom &&
    cardBottom > box.top;
  if (!covers) return box;
  // When the card only clips a corner of a wider spotlight (e.g. tucked beside a
  // tall dialog on desktop), slicing horizontally cuts across labels inside the dialog.
  const overlapW =
    Math.min(card.left + card.width, box.left + box.width) - Math.max(card.left, box.left);
  if (overlapW < box.width * 0.6) return box;
  const aboveHeight = card.top - gap - box.top;
  const belowTop = cardBottom + gap;
  const belowHeight = bottom - belowTop;
  if (Math.max(aboveHeight, belowHeight) <= 0) return box;

  const aboveBox: TourBox | undefined =
    aboveHeight > 0 ? { ...box, height: aboveHeight } : undefined;
  const belowBox: TourBox | undefined =
    belowHeight > 0 ? { ...box, top: belowTop, height: belowHeight } : undefined;

  if (focus) {
    const focusArea = overlapArea(box, focus);
    const aboveFocus = overlapArea(focus, aboveBox);
    const belowFocus = overlapArea(focus, belowBox);
    // Never slice a tall spotlight in a way that cuts the step's focus control
    // (e.g. an SSH password prompt inside a dialog) outside the spotlight ring.
    if (focusArea > 0 && Math.max(aboveFocus, belowFocus) < focusArea * 0.99) {
      return box;
    }
    if (aboveBox && belowBox && aboveFocus !== belowFocus) {
      return aboveFocus > belowFocus ? aboveBox : belowBox;
    }
  }
  return belowHeight >= aboveHeight ? belowBox : aboveBox;
}

const STAGE_LAYER_SELECTOR =
  '[data-radix-popper-content-wrapper], [data-slot="select-content"], [data-slot="dialog-content"], [role="alertdialog"]';

/** Whether a popper rendered in `#clio-overlays` belongs to `owner` (stage or anchor). */
function isOwnedPopper(node: HTMLElement, owner: HTMLElement | undefined): boolean {
  if (!owner) return false;
  const inner = node.querySelector<HTMLElement>('[role="menu"], [role="dialog"], [role="listbox"]');
  if (!inner) return false;
  const triggerByControls = inner.id
    ? document.querySelector<HTMLElement>(`[aria-controls="${CSS.escape(inner.id)}"]`)
    : null;
  const labelledBy = inner.getAttribute('aria-labelledby');
  const triggerByLabel = labelledBy ? document.getElementById(labelledBy) : null;
  const trigger = triggerByControls ?? triggerByLabel;
  if (trigger) return owner.contains(trigger);
  return false;
}

/**
 * Collect open menus, pickers, and dialogs belonging to the active stage (or
 * opened by `anchor` when outside a practice window). Ignores unrelated app
 * menus in `#clio-overlays` (such as the real shell's top-right "…" menu).
 */
export function openStageLayerElements(
  stage: HTMLElement | null,
  anchor?: HTMLElement,
): HTMLElement[] {
  const roots: { node: ParentNode; checkOwnership: boolean }[] = [];
  if (stage) roots.push({ node: stage, checkOwnership: false });
  // PracticeWindow portals all its Radix layers into its own overlay host inside `stage`,
  // so `#clio-overlays` is only needed for stages without an internal overlay host.
  const hasOwnOverlayHost = Boolean(stage?.hasAttribute('data-school-practice-window'));
  if (!hasOwnOverlayHost) {
    const overlays = document.getElementById('clio-overlays');
    if (overlays && (!stage || !stage.contains(overlays))) {
      roots.push({ node: overlays, checkOwnership: true });
    }
    // Radix portals without an OverlayContainer (e.g. ConversationStage menus) mount under document.body.
    roots.push({ node: document.body, checkOwnership: true });
  }

  const owner = stage ?? anchor;
  const elements: HTMLElement[] = [];
  const seen = new Set<HTMLElement>();
  for (const { node: root, checkOwnership } of roots) {
    for (const node of root.querySelectorAll<HTMLElement>(STAGE_LAYER_SELECTOR)) {
      if (seen.has(node)) continue;
      if (node.hasAttribute('data-tour-card')) continue;
      const isPopper = node.hasAttribute('data-radix-popper-content-wrapper');
      if (isPopper && !node.querySelector('[role="menu"], [role="dialog"], [role="listbox"]')) {
        continue;
      }
      if (checkOwnership && isPopper && !isOwnedPopper(node, owner)) {
        continue;
      }
      const rect = node.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) continue;
      seen.add(node);
      elements.push(node);
    }
  }
  return elements;
}

/**
 * Find a visible element matching `selector` inside `anchor` or any open stage layer.
 * Comma-separated selectors are evaluated in priority order so a step can target a
 * control once its view is open and fall back to the button that opens that view.
 */
export function findStepTarget(
  selector: string | undefined,
  anchor: HTMLElement | undefined,
  stage: HTMLElement | null,
): HTMLElement | undefined {
  if (!selector) return undefined;
  const roots: ParentNode[] = [];
  if (anchor) roots.push(anchor);
  for (const layer of openStageLayerElements(stage)) {
    if (!anchor || !anchor.contains(layer)) roots.push(layer);
  }
  const parts = selector
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  for (const part of parts) {
    for (const root of roots) {
      for (const candidate of root.querySelectorAll<HTMLElement>(part)) {
        const rect = candidate.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) return candidate;
      }
    }
  }
  return undefined;
}
