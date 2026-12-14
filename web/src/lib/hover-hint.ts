/**
 * One hover hint for the whole app. A control or text names its hint in
 * `data-hint`, and the app-wide hint layer shows it with the shared tooltip
 * look and delay. A native `title` would raise the operating system's own
 * tooltip beside ours, so the app never writes one
 * (`scripts/check_native_title_hints.mjs`); one that arrives anyway, from
 * rendered markdown, a library or a generated drawing, is turned into a
 * `data-hint` the moment the pointer reaches it, before the OS shows it.
 */

import { truncatedTextWithin } from '@/lib/truncation';

export const HINT_ATTRIBUTE = 'data-hint';

/** Props that give an element the shared hover hint, for spreading into JSX. */
export function hintProps(hint: string | null | undefined): { 'data-hint'?: string } {
  const text = hint?.trim();
  return text ? { [HINT_ATTRIBUTE]: text } : {};
}

/** Whether an element already has a name a screen reader announces. */
function hasAccessibleName(element: Element): boolean {
  if (element.hasAttribute('aria-label') || element.hasAttribute('aria-labelledby')) return true;
  if ((element.textContent ?? '').trim()) return true;
  return Boolean(element.querySelector('img[alt]:not([alt=""]), [aria-label]'));
}

/**
 * Keeps what a native tooltip also gave assistive technology: the name of an
 * element that has none, or else a description.
 */
function keepAccessibleText(element: Element, text: string) {
  if (!text) return;
  if (!hasAccessibleName(element)) element.setAttribute('aria-label', text);
  else if (
    text !== (element.textContent ?? '').trim() &&
    !element.hasAttribute('aria-description') &&
    !element.hasAttribute('aria-describedby')
  ) {
    element.setAttribute('aria-description', text);
  }
}

function svgTitleOf(element: Element): SVGTitleElement | null {
  if (!(element instanceof SVGElement)) return null;
  for (const child of Array.from(element.children)) {
    if (child instanceof SVGTitleElement) return child;
  }
  return null;
}

/**
 * Moves a native tooltip on `element` (a `title` attribute, or an SVG
 * `<title>` child) to `data-hint`. Returns whether there was one.
 */
export function adoptNativeHint(element: Element): boolean {
  if (element.hasAttribute('title')) {
    const text = (element.getAttribute('title') ?? '').trim();
    element.removeAttribute('title');
    if (!element.hasAttribute(HINT_ATTRIBUTE)) element.setAttribute(HINT_ATTRIBUTE, text);
    keepAccessibleText(element, text);
    return true;
  }
  const svgTitle = svgTitleOf(element);
  const text = svgTitle?.textContent?.trim();
  if (!svgTitle || !text) return false;
  // Emptied rather than removed: the node may belong to React, which keeps its reference.
  svgTitle.textContent = '';
  element.setAttribute(HINT_ATTRIBUTE, text);
  keepAccessibleText(element, text);
  return true;
}

/**
 * Triggers that open their own hover surface, a Radix tooltip (`TooltipTrigger`)
 * or a hover card (`HoverCardTrigger`). The hint layer leaves them alone, so a
 * hint never stacks on top of that surface.
 */
export const TOOLTIP_TRIGGER = '[data-tooltip-trigger], [data-hover-card-trigger]';

/**
 * The nearest element at or above `start` that carries a hover hint. Every
 * native tooltip on the way up is moved to `data-hint` first, since the
 * browser would show the nearest `title` above a hinted element too. An empty
 * `data-hint` (an empty `title`, natively) stops the search: that element
 * wants none. Inside a tooltip or hover-card trigger there is no layer hint.
 */
export function hintedElementAt(start: EventTarget | null): Element | null {
  let found: Element | null | undefined;
  let node: Element | null =
    start instanceof Element ? start : start instanceof Node ? start.parentElement : null;
  for (
    ;
    node && node !== document.body && node !== document.documentElement;
    node = node.parentElement
  ) {
    adoptNativeHint(node);
    if (found === undefined && node.hasAttribute(HINT_ATTRIBUTE)) {
      found = node.getAttribute(HINT_ATTRIBUTE)?.trim() ? node : null;
    }
  }
  if (!found || found.closest(TOOLTIP_TRIGGER)) return null;
  return found;
}
/** The hint text an element carries, if any. */
export function hintTextOf(element: Element): string {
  return element.getAttribute(HINT_ATTRIBUTE)?.trim() ?? '';
}

const squash = (text: string) => text.replace(/\s+/g, ' ').trim();

/**
 * The hint to show now. A hint that only repeats the element's own text (the
 * full name of a row that may be cut) shows only while that text is cut.
 */
export function hintToShow(element: Element): string {
  const hint = hintTextOf(element);
  if (!hint || !(element instanceof HTMLElement)) return hint;
  if (squash(element.textContent ?? '') !== squash(hint)) return hint;
  if (element.closest('[data-truncation-hint="off"]')) return hint;
  return truncatedTextWithin(element, 200).length > 0 ? hint : '';
}
