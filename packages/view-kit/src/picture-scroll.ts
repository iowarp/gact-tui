/**
 * A copy of a page starts at the top of each of its scrolled parts. This moves what is in them to
 * where the person has it.
 */

/** What an element is in the copy: a canvas and a video are pictures there. */
const copiedAs = (element: Element) =>
  element instanceof HTMLCanvasElement || element instanceof HTMLVideoElement
    ? 'img'
    : element.localName;

/**
 * The element of the copy for each of the page's. Both are in the same order; the copy has styles
 * of its own between them, and no one of the page was called for what is in a drawing.
 */
function pairs(copy: Element, elements: readonly Element[]): Map<Element, Element> | undefined {
  const found = new Map<Element, Element>();
  let next = 0;
  const visit = (at: Element): boolean => {
    const original = elements[next];
    if (original && copiedAs(original) === at.localName) {
      found.set(original, at);
      next += 1;
    } else if (at.localName !== 'style') return false;
    return at.localName === 'svg' || [...at.children].every(visit);
  };
  return visit(copy) && next === elements.length ? found : undefined;
}

const move = (element: Element, x: number, y: number) => {
  const style = (element as HTMLElement).style;
  const own = style.transform === 'none' ? '' : style.transform;
  style.transform = `translate(${x}px, ${y}px) ${own}`.trim();
};

/** How far down a header that sticks is from where it would be: it stays while the rest moves. */
function stuckBy(element: Element): number {
  const parent = element.parentElement;
  if (!parent) return 0;
  const before = element.previousElementSibling;
  const start =
    before && getComputedStyle(element).display !== 'table-cell'
      ? before.getBoundingClientRect().bottom
      : parent.getBoundingClientRect().top;
  return Math.max(0, element.getBoundingClientRect().top - start);
}

/**
 * Put the scrolled parts of `copy`, the copy of the first of `elements`, where the page has them.
 * It answers false when the copy is not in the page's order: then nothing was moved.
 */
export function keepScroll(copy: Element, elements: readonly Element[]): boolean {
  const scrolled = elements.slice(1).filter((each) => each.scrollTop || each.scrollLeft);
  if (!scrolled.length) return true;
  const copies = pairs(copy, elements);
  if (!copies) return false;
  for (const element of scrolled) {
    const part = copies.get(element)!;
    const { scrollLeft: left, scrollTop: top } = element;
    if (/flex|grid|table/u.test(getComputedStyle(element).display))
      for (const child of part.children) move(child, -left, -top);
    else {
      const all = part.ownerDocument.createElementNS(part.namespaceURI, 'div');
      all.append(...part.childNodes);
      (all as HTMLElement).style.cssText = `transform:translate(${-left}px, ${-top}px)`;
      part.append(all);
    }
  }
  for (const element of elements)
    if (getComputedStyle(element).position === 'sticky') {
      const by = stuckBy(element);
      if (by) move(copies.get(element)!, 0, by);
    }
  return true;
}
