import { collectPlainText } from './composer-editor-model';

/** The line box of a collapsed range; a range at a line break has none, so its text decides. */
function rangeLine(range: Range): DOMRect | undefined {
  return range.getClientRects()[0] ?? undefined;
}

/**
 * Whether the caret stands on the first or the last line the editor shows, where an arrow
 * key has no line left to move to. A long paragraph is as many lines as it wraps to.
 */
export function caretOnEdgeLine(root: HTMLElement | null, edge: 'first' | 'last'): boolean {
  const selection = window.getSelection();
  if (!root || !selection?.isCollapsed || !selection.rangeCount) return false;
  const caret = selection.getRangeAt(0);
  if (!root.contains(caret.startContainer)) return false;
  if (!root.hasChildNodes()) return true;
  const rest = document.createRange();
  rest.selectNodeContents(root);
  if (edge === 'first') rest.setEnd(caret.startContainer, caret.startOffset);
  else rest.setStart(caret.startContainer, caret.startOffset);
  if (collectPlainText(rest.cloneContents().childNodes).includes('\n')) return false;
  // One unbroken line of text from here to the edge: it may still wrap.
  const at = rangeLine(caret);
  const boxes = rest.getClientRects();
  const far = edge === 'first' ? boxes[0] : boxes[boxes.length - 1];
  if (!at || !far) return true;
  return Math.abs(far.top - at.top) < at.height / 2;
}
