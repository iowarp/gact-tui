import { useEffect, useRef, useState, type RefObject } from 'react';
import { toast } from 'sonner';
import { useSentMessageReader } from '@/hooks/use-sent-messages';
import { useStableCallback } from '@/hooks/use-stable-callback';
import { emptyPrompt, messagePrompt, samePrompt, type ComposerPrompt } from '@/lib/composer-prompt';
import type { InlineReferenceSelection } from '@/lib/composer-reference-domain';
import { savePrompt, savedPromptAt, type SavedPrompt } from '@/lib/composer-saved-prompts';
import { useShortcut, useShortcutPresentation } from '@/lib/shortcuts/hooks';
import type { Message } from '@clio/core/v3';
import { caretOnEdgeLine } from './composer-caret';
import { focusEditorAtOffset } from './composer-editor-model';
import { t } from '@lingui/core/macro';

/** How long the line that says a prompt was saved stays in view. */
const NOTICE_MS = 10_000;

/** A prompt put into the composer from the lists, until the person changes it. */
interface Recalled {
  prompt: ComposerPrompt;
  /** The sent messages it was stepped through, newest first. */
  messages: readonly Message[];
  /** Its place among them; -1 for a saved prompt, before the newest. */
  at: number;
}

/**
 * What the composer takes back from the person's earlier words: the messages they sent in
 * this conversation, with the arrow keys or from a list, and the prompts they saved with
 * Ctrl+S. Text they typed is never replaced: it is saved first.
 */
export function useComposerPrompts({
  attached,
  disabled,
  inputRef,
  latestInputRef,
  menuOpen,
  origin,
  references,
  rootRef,
  sessionId = '',
  setInput,
  setReferences,
}: {
  /** Files, folders or comments wait in the message box; they are not part of a prompt. */
  attached: boolean;
  disabled?: boolean;
  inputRef: RefObject<HTMLDivElement | null>;
  latestInputRef: RefObject<string>;
  /** A suggestion menu, or dictation, has the keys. */
  menuOpen: boolean;
  /** The connection and workspace the composer writes to. */
  origin: string;
  references: readonly InlineReferenceSelection[];
  rootRef: RefObject<HTMLDivElement | null>;
  sessionId?: string;
  setInput: (value: string) => void;
  setReferences: (references: readonly InlineReferenceSelection[]) => void;
}) {
  const { missesNewest, read, readEarlier } = useSentMessageReader(sessionId);
  const recalled = useRef<Recalled | undefined>(undefined);
  const listKeys = useShortcutPresentation('prompt-list')?.text ?? '';
  const [notice, setNotice] = useState<{ text: string }>();
  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(undefined), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const held = (): ComposerPrompt => ({ text: latestInputRef.current, references });
  /** The composer shows an earlier prompt exactly as it was, so replacing it loses nothing. */
  const unchanged = () => {
    const prompt = recalled.current?.prompt;
    return Boolean(prompt && samePrompt(prompt, held()));
  };
  const put = (prompt: ComposerPrompt, caret: 'start' | 'end') => {
    setInput(prompt.text);
    setReferences(prompt.references);
    window.requestAnimationFrame(() => {
      const editor = inputRef.current;
      focusEditorAtOffset(editor);
      // Stepping back again starts from the first line, so a long message is one press too.
      if (caret === 'start' && !caretOnEdgeLine(editor, 'first')) focusEditorAtOffset(editor, 0);
      editor?.scrollTo({ top: caret === 'start' ? 0 : editor.scrollHeight });
    });
  };
  const show = (messages: readonly Message[], at: number, caret: 'start' | 'end') => {
    const prompt = messagePrompt(messages[at]!);
    recalled.current = { at, messages, prompt };
    put(prompt, caret);
  };

  /** Saves what the composer holds and says so; `false` when it could not be stored. */
  const save = (said: string): boolean => {
    const prompt = held();
    if (!savePrompt(prompt, origin)) {
      toast.error(t`The prompt was not saved`, {
        description: t`This computer refused to store it. Your text is still in the message box.`,
      });
      return false;
    }
    setNotice({ text: said });
    return true;
  };
  const saveAndClear = () => {
    if (disabled || emptyPrompt(held())) return;
    const said = attached
      ? t`Saved without its attachments, which stay here. Find it in Your prompts (${listKeys}).`
      : t`Saved. Find it in Your prompts (${listKeys}).`;
    if (!save(said)) return;
    recalled.current = undefined;
    setInput('');
    setReferences([]);
  };
  /** Clears the way for another prompt; `false` when that would lose what was typed. */
  const makeWay = () =>
    emptyPrompt(held()) ||
    unchanged() ||
    save(t`What you were writing was saved. Find it in Your prompts (${listKeys}).`);

  const stepBack = async () => {
    const from = unchanged() ? recalled.current : undefined;
    const at = (from?.at ?? -1) + 1;
    const before = held();
    if (!from && missesNewest()) await readEarlier().catch(() => false);
    let messages = from?.messages ?? read();
    while (at >= messages.length) {
      // The transcript loads its newest part; earlier messages are read when asked for.
      if (!(await readEarlier().catch(() => false)) || !samePrompt(before, held())) return;
      messages = read();
    }
    show(messages, at, 'start');
  };
  const stepForward = () => {
    const from = recalled.current;
    if (!from || from.at < 0) return;
    if (from.at > 0) {
      show(from.messages, from.at - 1, 'end');
      return;
    }
    // The steps began at an empty composer, or at text that was saved first.
    recalled.current = undefined;
    put({ references: [], text: '' }, 'end');
  };
  const arrowsStep = (edge: 'first' | 'last') =>
    !disabled && !menuOpen && caretOnEdgeLine(inputRef.current, edge);

  // Inside the composer Ctrl+S is never the browser's Save page, whatever state it is in.
  useShortcut('save-draft', saveAndClear, { region: rootRef, allowInTextField: true });
  useShortcut('previous-message', () => void stepBack(), {
    allowInTextField: true,
    region: inputRef,
    when: () => (emptyPrompt(held()) || unchanged()) && arrowsStep('first'),
  });
  useShortcut('next-message', stepForward, {
    allowInTextField: true,
    region: inputRef,
    when: () => unchanged() && (recalled.current?.at ?? -1) >= 0 && arrowsStep('last'),
  });

  return {
    notice: notice?.text,
    saveAndClear: useStableCallback(saveAndClear),
    canSave: useStableCallback(() => !disabled && !emptyPrompt(held())),
    takeMessage: useStableCallback((message: Message) => {
      if (!makeWay()) return;
      const messages = read();
      const at = messages.findIndex((item) => item.id === message.id);
      show(at < 0 ? [message] : messages, Math.max(0, at), 'end');
    }),
    takeSaved: useStableCallback((saved: SavedPrompt) => {
      if (!makeWay()) return;
      const prompt = savedPromptAt(saved, origin);
      recalled.current = { at: -1, messages: read(), prompt };
      put(prompt, 'end');
    }),
  };
}
