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

export const SPOTLIGHT_PAD = 6;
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

  const top = Math.max(cTop - padTop, bounds?.top ?? 0, SPOTLIGHT_RING);
  const left = Math.max(cLeft - padLeft, bounds?.left ?? 0, SPOTLIGHT_RING);
  const bottom = Math.min(cBottom + padBottom, bounds?.bottom ?? Infinity, vh - SPOTLIGHT_RING);
  const right = Math.min(cRight + padRight, bounds?.right ?? Infinity, vw - SPOTLIGHT_RING);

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

/**
 * Where the card sits: below, above, right or left of the spotlight.
 * Prefers full width (352px) and zero overlap with `focus`, `box`, and `avoid`
 * (e.g. practice window header, next target, or lists); when overlapping is
 * unavoidable, minimizes overlap with `focus` first, then `box`, then `avoid`.
 */
export function cardPosition(
  box: TourBox | undefined,
  cardHeight: number,
  vw: number,
  vh: number,
  focus?: TourBox,
  avoid?: readonly TourBox[],
): TourCardPlacement | undefined {
  if (!box) return undefined;
  const full = Math.min(CARD_WIDTH, vw - SPOTLIGHT_GAP * 2);
  const clampLeft = (left: number, width: number) =>
    Math.min(Math.max(SPOTLIGHT_GAP, left), vw - width - SPOTLIGHT_GAP);
  const clampTop = (top: number) =>
    Math.min(Math.max(SPOTLIGHT_GAP, top), vh - cardHeight - SPOTLIGHT_GAP);
  const right = box.left + box.width;
  const bottom = box.top + box.height;
  const roomRight = vw - SPOTLIGHT_GAP - right - SPOTLIGHT_GAP;
  const roomLeft = box.left - SPOTLIGHT_GAP - SPOTLIGHT_GAP;

  const fullCandidates: TourCardPlacement[] = [];
  if (bottom + SPOTLIGHT_GAP + cardHeight <= vh - SPOTLIGHT_GAP) {
    fullCandidates.push({ top: bottom + SPOTLIGHT_GAP, left: clampLeft(box.left, full), width: full });
    fullCandidates.push({
      top: bottom + SPOTLIGHT_GAP,
      left: clampLeft(right - full, full),
      width: full,
    });
  }
  if (box.top - SPOTLIGHT_GAP - cardHeight >= SPOTLIGHT_GAP) {
    fullCandidates.push({
      top: box.top - SPOTLIGHT_GAP - cardHeight,
      left: clampLeft(box.left, full),
      width: full,
    });
    fullCandidates.push({
      top: box.top - SPOTLIGHT_GAP - cardHeight,
      left: clampLeft(right - full, full),
      width: full,
    });
  }
  if (roomRight >= full) {
    fullCandidates.push({ top: clampTop(box.top), left: right + SPOTLIGHT_GAP, width: full });
  }
  if (roomLeft >= full) {
    fullCandidates.push({
      top: clampTop(box.top),
      left: box.left - SPOTLIGHT_GAP - full,
      width: full,
    });
  }
  // Viewport edge fallbacks (bottom-right, bottom-left, top-right, top-left) so a
  // full-panel anchor (e.g. plugin-page) still avoids headers and key controls.
  fullCandidates.push(
    { top: vh - cardHeight - SPOTLIGHT_GAP, left: vw - full - SPOTLIGHT_GAP, width: full },
    { top: vh - cardHeight - SPOTLIGHT_GAP, left: clampLeft(box.left, full), width: full },
    { top: clampTop(bottom + SPOTLIGHT_GAP), left: clampLeft(box.left, full), width: full },
    {
      top: clampTop(box.top - SPOTLIGHT_GAP - cardHeight),
      left: clampLeft(box.left, full),
      width: full,
    },
    { top: clampTop(box.top), left: clampLeft(right + SPOTLIGHT_GAP, full), width: full },
    {
      top: clampTop(box.top),
      left: clampLeft(box.left - SPOTLIGHT_GAP - full, full),
      width: full,
    },
    { top: SPOTLIGHT_GAP, left: vw - full - SPOTLIGHT_GAP, width: full },
    { top: SPOTLIGHT_GAP, left: clampLeft(box.left, full), width: full },
  );

  // If a side has room for a narrowed card (>= MIN_CARD_WIDTH), include it when
  // no full-width placement avoids overlapping the spotlight/focus cleanly.
  const allCandidates = [...fullCandidates];
  if (Math.max(roomRight, roomLeft) >= Math.min(MIN_CARD_WIDTH, full)) {
    const narrowWidth = Math.min(full, Math.max(roomRight, roomLeft));
    if (
      narrowWidth >= 320 ||
      fullCandidates.every((c) => overlapArea({ ...c, height: cardHeight }, box) > 0) ||
      (focus && fullCandidates.every((c) => overlapArea({ ...c, height: cardHeight }, focus) > 0))
    ) {
      allCandidates.push(
        roomRight >= roomLeft
          ? { top: clampTop(box.top), left: right + SPOTLIGHT_GAP, width: narrowWidth }
          : {
              top: clampTop(box.top),
              left: box.left - SPOTLIGHT_GAP - narrowWidth,
              width: narrowWidth,
            },
      );
    }
  }

  const cardRect = (c: TourCardPlacement): TourBox => ({ ...c, height: cardHeight });
  const worse = (a: TourCardPlacement, b: TourCardPlacement) => {
    const ra = cardRect(a);
    const rb = cardRect(b);
    const focusDiff = overlapArea(ra, focus) - overlapArea(rb, focus);
    if (focusDiff !== 0) return focusDiff;
    const boxDiff = overlapArea(ra, box) - overlapArea(rb, box);
    if (boxDiff !== 0) return boxDiff;
    const avoidDiff = totalOverlap(ra, avoid) - totalOverlap(rb, avoid);
    if (avoidDiff !== 0) return avoidDiff;
    // Prefer full-width cards when overlap is tied.
    return b.width - a.width;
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
): TourBox | undefined {
  if (!box || !card) return box;
  const bottom = box.top + box.height;
  const cardBottom = card.top + cardHeight;
  const covers =
    card.left < box.left + box.width &&
    card.left + card.width > box.left &&
    card.top < bottom &&
    cardBottom > box.top;
  if (!covers) return box;
  const aboveHeight = card.top - gap - box.top;
  const belowTop = cardBottom + gap;
  const belowHeight = bottom - belowTop;
  if (Math.max(aboveHeight, belowHeight) <= 0) return box;

  const aboveBox: TourBox | undefined =
    aboveHeight > 0 ? { ...box, height: aboveHeight } : undefined;
  const belowBox: TourBox | undefined =
    belowHeight > 0 ? { ...box, top: belowTop, height: belowHeight } : undefined;

  if (focus && aboveBox && belowBox) {
    const aboveFocus = overlapArea(aboveBox, focus);
    const belowFocus = overlapArea(belowBox, focus);
    if (aboveFocus !== belowFocus) {
      return aboveFocus > belowFocus ? aboveBox : belowBox;
    }
  }
  return belowHeight >= aboveHeight ? belowBox : aboveBox;
}

const STAGE_LAYER_SELECTOR =
  '[data-radix-popper-content-wrapper], [data-slot="select-content"], [data-slot="dialog-content"], [role="alertdialog"]';

/** Collect open menus, pickers, and dialogs inside the stage (or #clio-overlays). */
export function openStageLayerElements(stage: HTMLElement | null): HTMLElement[] {
  const roots: ParentNode[] = [];
  if (stage) roots.push(stage);
  const overlays = document.getElementById('clio-overlays');
  if (overlays && (!stage || !stage.contains(overlays))) roots.push(overlays);

  const elements: HTMLElement[] = [];
  const seen = new Set<HTMLElement>();
  for (const root of roots) {
    for (const node of root.querySelectorAll<HTMLElement>(STAGE_LAYER_SELECTOR)) {
      if (seen.has(node)) continue;
      if (node.hasAttribute('data-tour-card')) continue;
      if (
        node.hasAttribute('data-radix-popper-content-wrapper') &&
        !node.querySelector('[role="menu"], [role="dialog"], [role="listbox"]')
      ) {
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

/** Find a visible element matching `selector` inside `anchor` or any open stage layer. */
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
  for (const root of roots) {
    for (const candidate of root.querySelectorAll<HTMLElement>(selector)) {
      const rect = candidate.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) return candidate;
    }
  }
  return undefined;
}
