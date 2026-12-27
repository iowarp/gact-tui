/**
 * How the composer's contenteditable is read as plain text.
 *
 * Kept apart from the editor component so both the model it publishes and the
 * caret an insertion needs are measured by exactly one walker.
 */

/**
 * The plain text a run of editor nodes stands for.
 *
 * One walker, so the value the composer sends, the offsets the tokens are
 * placed at, and the caret position an insertion uses are all measured on the
 * same scale. A reference token contributes no characters — it is a DOM node
 * holding a position, not text.
 */
export function collectPlainText(
  nodes: Iterable<Node>,
  onToken?: (identity: string, offset: number) => void,
): string {
  let value = '';
  const visit = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      value += node.textContent ?? '';
      return;
    }
    if (!(node instanceof HTMLElement)) return;
    const identity = node.dataset.referenceToken;
    if (identity) {
      onToken?.(identity, value.length);
      return;
    }
    if (node.tagName === 'BR') {
      // A trailing <br> is how a browser keeps an empty line rendered, not a
      // newline the person typed. Counting it made a cleared editor read as
      // "\n" — non-empty, so the placeholder never came back.
      if (node.nextSibling) value += '\n';
      return;
    }
    visitChildren(node.childNodes);
  };
  const isBlock = (node: Node): boolean =>
    node instanceof HTMLElement && node.tagName === 'DIV' && !node.dataset.referenceToken;
  const visitChildren = (children: Iterable<Node>): void => {
    let previous: Node | undefined;
    for (const node of children) {
      // Chromium represents typed paragraphs as adjacent DIVs, including empty
      // DIV/BR lines. Their boundaries, not a suffix after nonempty blocks,
      // carry the newlines. A preceding BR already supplies that boundary.
      if (previous && (isBlock(previous) || isBlock(node)) && previous.nodeName !== 'BR') {
        value += '\n';
      }
      visit(node);
      previous = node;
    }
  };
  visitChildren(nodes);
  return value;
}

/**
 * Where the caret sits in the editor's plain text, or nothing when the editor
 * does not hold the selection. An insertion uses this so a reference chosen
 * from the picker lands where the person is typing rather than at the end.
 */
export function editorCaretOffset(root: HTMLElement | null): number | undefined {
  if (!root) return undefined;
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return undefined;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer)) return undefined;
  const measured = document.createRange();
  measured.selectNodeContents(root);
  measured.setEnd(range.startContainer, range.startOffset);
  return collectPlainText(measured.cloneContents().childNodes).length;
}

export interface EditorSelectionOffsets {
  start: number;
  end: number;
  /** True when the selected range spans any inline reference token. */
  containsReference: boolean;
  /** Viewport bounding box of the selection, for anchoring inline actions above it. */
  rect: DOMRect | null;
}

/**
 * Plain-text start and end offsets of the current selection inside the editor,
 * measured by the same walker as `collectPlainText` and `editorCaretOffset`.
 */
export function editorSelectionOffsets(root: HTMLElement | null): EditorSelectionOffsets | undefined {
  if (!root) return undefined;
  const selection = window.getSelection();
  if (!selection || selection.rangeCount === 0) return undefined;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return undefined;

  const toStart = document.createRange();
  toStart.selectNodeContents(root);
  toStart.setEnd(range.startContainer, range.startOffset);
  const start = collectPlainText(toStart.cloneContents().childNodes).length;

  const toEnd = document.createRange();
  toEnd.selectNodeContents(root);
  toEnd.setEnd(range.endContainer, range.endOffset);
  const end = collectPlainText(toEnd.cloneContents().childNodes).length;

  let containsReference = false;
  if (!range.collapsed) {
    const selected = range.cloneContents();
    collectPlainText(selected.childNodes, () => {
      containsReference = true;
    });
  }

  let rect: DOMRect | null = null;
  if (!range.collapsed) {
    const candidate = range.getBoundingClientRect();
    if (candidate.width > 0 || candidate.height > 0) {
      rect = candidate;
    } else {
      const first = range.getClientRects()[0];
      rect = first ?? null;
    }
  }

  return {
    start: Math.min(start, end),
    end: Math.max(start, end),
    containsReference,
    rect,
  };
}

function boundaryForPlainTextOffset(
  root: HTMLDivElement,
  offset: number,
  preferAfterTokens: boolean,
): { container: Node; offset: number } {
  const total = collectPlainText(root.childNodes).length;
  const target = Math.max(0, Math.min(offset, total));
  let consumed = 0;
  let boundary: { container: Node; offset: number } = { container: root, offset: 0 };

  for (let index = 0; index < root.childNodes.length; index += 1) {
    const node = root.childNodes[index]!;
    if (node instanceof HTMLElement && node.dataset.referenceToken) {
      if (consumed === target && preferAfterTokens) {
        boundary = { container: root, offset: index + 1 };
      }
      continue;
    }

    const text = collectPlainText([node]);
    const next = consumed + text.length;
    if (target < next || (target === consumed && text.length > 0)) {
      if (node.nodeType === Node.TEXT_NODE) {
        boundary = { container: node, offset: target - consumed };
      } else {
        boundary = { container: root, offset: index };
      }
      break;
    }
    consumed = next;
    boundary = { container: root, offset: index + 1 };
  }

  return boundary;
}

/**
 * Focus the editor and select `[start, end)` in plain-text coordinates.
 */
export function selectEditorRange(root: HTMLDivElement | null, start: number, end: number): void {
  if (!root || root.getAttribute('aria-disabled') === 'true') return;
  root.focus({ preventScroll: true });
  const selection = window.getSelection();
  if (!selection) return;
  const a = Math.min(start, end);
  const b = Math.max(start, end);
  const startBoundary = boundaryForPlainTextOffset(root, a, true);
  const endBoundary = boundaryForPlainTextOffset(root, b, false);
  const range = document.createRange();
  range.setStart(startBoundary.container, startBoundary.offset);
  range.setEnd(endBoundary.container, endBoundary.offset);
  selection.removeAllRanges();
  selection.addRange(range);
}

/**
 * Focus the editor at one of its plain-text offsets.
 *
 * Reference tokens have zero width in the text model. When a token and a text
 * boundary share the requested offset, the caret lands after every token at
 * that boundary. That is the useful side for a newly inserted token and keeps
 * the next typed character beside the reference rather than in front of it.
 */
export function focusEditorAtOffset(root: HTMLDivElement | null, offset?: number): void {
  if (!root || root.getAttribute('aria-disabled') === 'true') return;
  root.focus({ preventScroll: true });
  const selection = window.getSelection();
  if (!selection) return;

  const range = document.createRange();
  if (offset === undefined) {
    range.selectNodeContents(root);
    range.collapse(false);
  } else {
    const boundary = boundaryForPlainTextOffset(root, offset, true);
    range.setStart(boundary.container, boundary.offset);
    range.collapse(true);
  }
  selection.removeAllRanges();
  selection.addRange(range);
}
