import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import {
  editorCaretOffset,
  focusEditorAtOffset as focusComposerEditor,
} from './composer-editor-model';

/** The session each mounted composer editor writes to. */
const editorSessions = new WeakMap<Element, string>();

/** Conversations whose composer takes the caret as it appears. */
const startWithCaret = new Set<string>();

/** Have the composer of a conversation that is about to open take the caret. */
export function openWithCaret(sessionId: string): void {
  startWithCaret.add(sessionId);
}

/**
 * Put the caret back after a submit, unless the person went on to something else while the
 * message was on its way: a filter in the workbench, a menu, a page in a frame. The Send button
 * they pressed is the composer's own, or that of the composer this one replaced.
 */
function returnCaret(editor: HTMLDivElement): void {
  const active = document.activeElement;
  const elsewhere =
    active && active !== document.body && !active.closest('[data-slot="clio-composer"]');
  if (!elsewhere) focusComposerEditor(editor);
}

/**
 * Where the composer's caret goes on its own: on a focus request, on mount
 * (`autoFocus`), back into the editor once a submit has settled, and from a
 * session's composer to the one that replaces it, so typing is not interrupted.
 */
export function useComposerFocus({
  inputRef,
  sessionId,
  focusRequestKey,
  autoFocus,
  disabled,
}: {
  inputRef: RefObject<HTMLDivElement | null>;
  sessionId?: string;
  focusRequestKey?: number;
  autoFocus: boolean;
  disabled?: boolean;
}) {
  const handledFocusRequestKeyRef = useRef(focusRequestKey);
  const restoreFocusAfterSubmitRef = useRef(false);

  useEffect(() => {
    const previousKey = handledFocusRequestKeyRef.current;
    handledFocusRequestKeyRef.current = focusRequestKey;
    if (focusRequestKey === undefined || focusRequestKey === previousKey) return;
    const frame = window.requestAnimationFrame(() => focusComposerEditor(inputRef.current));
    return () => window.cancelAnimationFrame(frame);
  }, [focusRequestKey, inputRef]);

  // An empty conversation shows its docked composer while its transcript loads
  // and its welcome composer afterwards: two editors, one draft. The leaving one
  // is still in the page (its presence ends in a later commit) when its
  // replacement mounts, so whoever was typing keeps the caret without losing a key.
  useLayoutEffect(() => {
    const editor = inputRef.current;
    if (!editor || !sessionId) return;
    const active = document.activeElement;
    editorSessions.set(editor, sessionId);
    if (!(active instanceof HTMLElement) || active === editor) return;
    if (editorSessions.get(active) !== sessionId) return;
    // A first message docks the composer while it is still sending.
    if (editor.getAttribute('aria-disabled') === 'true') restoreFocusAfterSubmitRef.current = true;
    else focusComposerEditor(editor, editorCaretOffset(active));
  }, [inputRef, sessionId]);

  const autoFocusRef = useRef(autoFocus);
  useEffect(() => {
    if (!autoFocusRef.current) return undefined;
    if (window.matchMedia?.('(pointer: coarse)').matches) return undefined;
    const frame = window.requestAnimationFrame(() => {
      const active = document.activeElement;
      if (active && active !== document.body) return;
      focusComposerEditor(inputRef.current);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [inputRef]);

  useEffect(() => {
    const opening = sessionId !== undefined && startWithCaret.has(sessionId);
    if (disabled || !(restoreFocusAfterSubmitRef.current || opening)) return;
    const frame = window.requestAnimationFrame(() => {
      const element = inputRef.current;
      if (!element || element.getAttribute('aria-disabled') === 'true') return;
      restoreFocusAfterSubmitRef.current = false;
      if (sessionId) startWithCaret.delete(sessionId);
      returnCaret(element);
    });
    return () => window.cancelAnimationFrame(frame);
  }, [disabled, inputRef, sessionId]);

  const restoreInputFocusWhenReady = () => {
    window.requestAnimationFrame(() => {
      const element = inputRef.current;
      if (!element || element.getAttribute('aria-disabled') === 'true') return;
      restoreFocusAfterSubmitRef.current = false;
      returnCaret(element);
    });
  };
  return { restoreFocusAfterSubmitRef, restoreInputFocusWhenReady };
}
