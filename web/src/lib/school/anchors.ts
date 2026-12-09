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
  // Side panel (3)
  'side-panel-area',
  'side-panel-list',
  'side-panel-tabs',
  // Providers (4)
  'settings-nav',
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
  // Remote deploy (8)
  'agent-list',
  'deploy-open',
  'deploy-target',
  'deploy-name',
  'deploy-host',
  'deploy-options',
  'deploy-submit',
  'deploy-progress',
] as const;

export type TourAnchorId = (typeof TOUR_ANCHORS)[number];

export const TOUR_ANCHOR_ATTRIBUTE = 'data-tour';

export function tourAnchor(id: TourAnchorId): { 'data-tour': TourAnchorId } {
  return { 'data-tour': id };
}

function isHiddenOrInert(element: HTMLElement, scope: ParentNode): boolean {
  const ariaHidden = element.closest('[aria-hidden="true"]');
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

/**
 * The most prominent visible element carrying `id` in `scope` (the scope itself
 * included): the one showing the largest area inside the viewport. Skips elements
 * that are hidden (`visibility: hidden`, `display: none`, `opacity: 0`,
 * `aria-hidden="true"`) or inside an `inert` subtree (excluding `#root` when
 * searching `document`).
 */
export function findTourAnchor(
  id: TourAnchorId,
  scope: ParentNode = document,
): HTMLElement | undefined {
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
    if (!laidOut && rect.width > 0 && rect.height > 0) laidOut = element;
    const width = Math.min(rect.right, window.innerWidth) - Math.max(rect.left, 0);
    const height = Math.min(rect.bottom, window.innerHeight) - Math.max(rect.top, 0);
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
