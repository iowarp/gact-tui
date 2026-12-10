/**
 * Stable names CLIO School tutorials point at. Elements opt in with
 * `{...tourAnchor('composer')}`; tutorials never target CSS classes or
 * structure, so a restyle keeps working and a removed anchor falls back to a
 * centred card. `scripts/check_school_anchors.mjs` fails when a name any
 * tutorial or stage uses is no longer placed anywhere in the source, or when
 * a declared anchor is unused.
 */
export const TOUR_ANCHORS = [
  // Existing 15 (basics + shell)
  'composer',
  'workspace-navigation',
  'workbench-lists',
  'settings',
  'practice-conversation',
  'artifact-card',
  'interactive-surface',
  'tool-activity',
  'conversation-area',
  'model-picker',
  'reasoning-effort',
  'confirmation-policy',
  'add-context',
  'practice-artifact-viewer',
  'connector-offer',
  // Side panel (4)
  'side-panel-area',
  'side-panel-list',
  'side-panel-tabs',
  'side-panel-toggle',
  // Providers (3)
  'provider-servers',
  'provider-cloud',
  'provider-add-server',
  // Marketplace (5)
  'extensions-show',
  'extensions-add',
  'marketplace-install',
  'marketplace-row',
  'discover-card',
  // Relay (3)
  'remote-tools',
  'remote-add',
  'plugin-page',
  // Remote deploy (7)
  'agent-list',
  'deploy-open',
  'deploy-target',
  'deploy-host',
  'deploy-options',
  'deploy-submit',
  'deploy-progress',
] as const;

export type TourAnchorId = (typeof TOUR_ANCHORS)[number];

export const TOUR_ANCHOR_ATTRIBUTE = 'data-tour';
export const PRACTICE_STAGE_ATTRIBUTE = 'data-practice-stage';

export function tourAnchor(id: TourAnchorId): { 'data-tour': TourAnchorId } {
  return { 'data-tour': id };
}

function isHiddenOrInert(element: HTMLElement, scope: ParentNode): boolean {
  const ariaHidden = element.closest('[aria-hidden="true"]:not([data-aria-hidden="true"])');
  if (ariaHidden && (scope === document || scope.contains(ariaHidden))) {
    return true;
  }
  const stopNode = scope instanceof HTMLElement ? scope.parentElement : null;
  for (let node: HTMLElement | null = element; node && node !== stopNode; node = node.parentElement) {
    // SchoolSession marks #root inert while pointing at real shell controls outside the stage.
    const isAppRootInDocument = scope === document && node.id === 'root';
    if (!isAppRootInDocument && node.hasAttribute('inert')) {
      return true;
    }
    const style = getComputedStyle(node);
    if (style.visibility === 'hidden' || style.display === 'none' || style.opacity === '0') {
      return true;
    }
  }
  return false;
}

/** Visible area of `element` after clipping against viewport and overflow-clipping ancestors. */
function visibleClippedDimensions(element: HTMLElement): { width: number; height: number } {
  const rect = element.getBoundingClientRect();
  let left = Math.max(rect.left, 0);
  let top = Math.max(rect.top, 0);
  let right = Math.min(rect.right, window.innerWidth);
  let bottom = Math.min(rect.bottom, window.innerHeight);
  for (let node = element.parentElement; node; node = node.parentElement) {
    const style = getComputedStyle(node);
    const clipX = style.overflowX === 'hidden' || style.overflowX === 'clip';
    const clipY = style.overflowY === 'hidden' || style.overflowY === 'clip';
    if (!clipX && !clipY) continue;
    const pr = node.getBoundingClientRect();
    if (clipX) {
      left = Math.max(left, pr.left);
      right = Math.min(right, pr.right);
    }
    if (clipY) {
      top = Math.max(top, pr.top);
      bottom = Math.min(bottom, pr.bottom);
    }
  }
  return {
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
  };
}

function findInScope(id: TourAnchorId, scope: ParentNode): HTMLElement | undefined {
  const selector = `[${TOUR_ANCHOR_ATTRIBUTE}~="${id}"]`;
  const self = scope instanceof HTMLElement && scope.matches(selector) ? [scope] : [];
  const viewportArea = window.innerWidth * window.innerHeight;
  let best: HTMLElement | undefined;
  let shown: HTMLElement | undefined;
  let laidOut: HTMLElement | undefined;
  let bestArea = 0;
  let shownArea = 0;
  for (const element of [...self, ...scope.querySelectorAll<HTMLElement>(selector)]) {
    if (isHiddenOrInert(element, scope)) continue;
    const rect = element.getBoundingClientRect();
    const { width, height } = visibleClippedDimensions(element);
    if (!laidOut && rect.width > 4 && rect.height > 4 && width > 4 && height > 4) {
      laidOut = element;
    }
    const area = width > 4 && height > 4 ? width * height : 0;
    if (area > bestArea) {
      best = element;
      bestArea = area;
    }
    const mostlyShown = area >= (rect.width * rect.height) / 2 || area >= viewportArea / 2;
    if (area > 0 && mostlyShown && area > shownArea) {
      shown = element;
      shownArea = area;
    }
  }
  return shown ?? best ?? laidOut;
}

/**
 * The most prominent visible element carrying `id` in `scope` (the scope itself
 * included): the one showing the largest clipped area inside the viewport.
 * When searching `document`, prefers visible instances inside an active
 * practice surface (`[data-practice-stage]`) before falling back to `#root`,
 * so real-app copies behind a practice overlay can never shadow practice anchors.
 */
export function findTourAnchor(
  id: TourAnchorId,
  scope: ParentNode = document,
): HTMLElement | undefined {
  if (scope === document) {
    const stages = [...document.querySelectorAll<HTMLElement>(`[${PRACTICE_STAGE_ATTRIBUTE}]`)];
    for (let i = stages.length - 1; i >= 0; i--) {
      const stage = stages[i];
      if (!stage || isHiddenOrInert(stage, document)) continue;
      const hit = findInScope(id, stage);
      if (hit) return hit;
    }
  }
  return findInScope(id, scope);
}
