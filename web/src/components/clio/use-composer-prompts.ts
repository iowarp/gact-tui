import { useEffect, useRef, useState, type RefObject } from 'react';
import { toast } from 'sonner';
import { useSentMessageReader } from '@/hooks/use-sent-messages';
import { useStableCallback } from '@/hooks/use-stable-callback';
import { useRepository } from '@/hooks/use-repository';
import { readDraftPrompt } from '@/hooks/use-composer-draft';
import { willKeepFile } from '@/lib/attachment-bytes';
import {
  changeDraftAttachments,
  readDraftAttachments,
  type KeptFile,
} from '@/lib/composer-attachments';
import {
  emptyPrompt,
  messagePrompt,
  samePrompt,
  wordsPrompt,
  type ComposerPrompt,
} from '@/lib/composer-prompt';
import type { InlineReferenceSelection } from '@/lib/composer-reference-domain';
import { savePrompt, type SavedPrompt } from '@/lib/composer-saved-prompts';
import { releaseAttachments } from '@/lib/kept-attachments';
import { promptAt, readSentWith, type PromptChange } from '@/lib/returned-prompt';
import { useShortcut, useShortcutPresentation } from '@/lib/shortcuts/hooks';
import type { CommentAttachment, Message } from '@clio/core/v3';
import { caretOnEdgeLine } from './composer-caret';
import { focusEditorAtOffset } from './composer-editor-model';
import { useReturnedPrompt } from './use-returned-prompt';
import { ph, t } from '@lingui/core/macro';

/** How long the line that says a prompt was saved stays in view. */
const NOTICE_MS = 10_000;

/** A prompt put into the composer from the lists, until the person changes it. */
interface Recalled {
  prompt: ComposerPrompt;
  /** The sent messages it was stepped through, newest first. */
  messages: readonly Message[];
  /** Its place among them; -1 for a saved prompt, before the newest. */
  at: number;
  /** This taking of it, and not another of the same message. */
  take: object;
}

/**
 * What the composer takes back from the person's earlier words: the messages they sent in
 * this conversation, with the arrow keys or from a list, and the prompts they saved with
 * Ctrl+S, each with everything that was attached to it. What they were writing is never
 * replaced: it is saved first.
 */
export function useComposerPrompts({
  annotations,
  connection,
  disabled,
  filesOffered,
  inputRef,
  latestInputRef,
  draftKey,
  menuOpen,
  ready,
  references,
  rootRef,
  sessionId = '',
  setAnnotations,
  setInput,
  setReferences,
  workspaceId,
}: {
  annotations: readonly CommentAttachment[];
  connection: string;
  disabled?: boolean;
  /** Whether a message here can carry files. */
  filesOffered: boolean;
  inputRef: RefObject<HTMLDivElement | null>;
  latestInputRef: RefObject<string>;
  /** A suggestion menu, or dictation, has the keys. */
  menuOpen: boolean;
  /** The draft the message box keeps, when it keeps one. */
  draftKey?: string;
  /** The service can be asked what is still there. */
  ready: boolean;
  references: readonly InlineReferenceSelection[];
  rootRef: RefObject<HTMLDivElement | null>;
  sessionId?: string;
  setAnnotations?: (annotations: readonly CommentAttachment[]) => void;
  setInput: (value: string) => void;
  setReferences: (references: readonly InlineReferenceSelection[]) => void;
  workspaceId: string;
}) {
  const repository = useRepository();
  /** The connection and workspace the composer writes to. */
  const origin = `${connection}:${workspaceId}`;
  const { missesNewest, read, readEarlier } = useSentMessageReader(sessionId);
  const recalled = useRef<Recalled | undefined>(undefined);
  const listKeys = useShortcutPresentation('prompt-list')?.text ?? '';
  const [notice, setNotice] = useState<{ text: string }>();
  useEffect(() => {
    if (!notice) return undefined;
    const timer = window.setTimeout(() => setNotice(undefined), NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [notice]);

  /** Everything in the message box now, before the render that shows it. */
  const held = (): ComposerPrompt =>
    draftKey === undefined
      ? { comments: annotations, files: [], references, text: latestInputRef.current }
      : { ...readDraftPrompt(draftKey), text: latestInputRef.current };
  const write = (prompt: ComposerPrompt) => {
    const now = held();
    if (prompt.text !== now.text) setInput(prompt.text);
    setReferences(prompt.references);
    if (draftKey === undefined) setAnnotations?.(prompt.comments);
    else
      changeDraftAttachments(draftKey, () => ({ comments: prompt.comments, files: prompt.files }));
  };
  /** Changes what the message box holds, which stays the earlier prompt it was. */
  const amend = useStableCallback((change: PromptChange) => {
    const now = held();
    const next = change(now);
    if (next === now) return;
    if (recalled.current)
      recalled.current = { ...recalled.current, prompt: change(recalled.current.prompt) };
    write(next);
  });
  const returned = useReturnedPrompt({
    amend,
    connection,
    draftKey,
    ready,
    sessionId: sessionId || undefined,
    workspaceId,
  });
  /** Takes back from the workspace what only the replaced prompt had added to it. */
  const release = (replaced: ComposerPrompt) => {
    if (replaced.files.length || replaced.references.length)
      void releaseAttachments(repository, { connection, except: draftKey, origin }, replaced);
  };
  /** The composer shows an earlier prompt exactly as it was, so replacing it loses nothing. */
  const unchanged = () => {
    const prompt = recalled.current?.prompt;
    return Boolean(prompt && samePrompt(prompt, held()));
  };
  const put = (prompt: ComposerPrompt, caret: 'start' | 'end') => {
    const replaced = held();
    write(prompt);
    release({
      ...replaced,
      files: replaced.files.filter(({ id }) => !prompt.files.some((file) => file.id === id)),
    });
    returned.dismiss();
    window.requestAnimationFrame(() => {
      const editor = inputRef.current;
      focusEditorAtOffset(editor);
      // Stepping back again starts from the first line, so a long message is one press too.
      if (caret === 'start' && !caretOnEdgeLine(editor, 'first')) focusEditorAtOffset(editor, 0);
      editor?.scrollTo({ top: caret === 'start' ? 0 : editor.scrollHeight });
    });
  };
  const [bringing, setBringing] = useState(false);
  /** Brings back what only the service knows of a sent message, and says what is gone. */
  const bringBack = async (message: Message, shown: Recalled) => {
    if (message.blocks.every(({ type }) => type === 'text')) return;
    setBringing(true);
    try {
      const sent = await readSentWith(repository, message, { connection, workspaceId });
      // Another prompt was taken meanwhile, or the message box was cleared.
      if (recalled.current?.take !== shown.take) return;
      amend((prompt) =>
        sent.change({ ...prompt, comments: [...prompt.comments, ...sent.comments] }),
      );
      returned.say(sent.problems);
    } finally {
      if (recalled.current?.take === shown.take) setBringing(false);
    }
  };
  const show = (messages: readonly Message[], at: number, caret: 'start' | 'end') => {
    const message = messages[at]!;
    const prompt = messagePrompt(message, origin);
    const next: Recalled = { at, messages, prompt, take: {} };
    recalled.current = next;
    setBringing(false);
    put(prompt, caret);
    void bringBack(message, next);
  };
  const forget = () => {
    recalled.current = undefined;
    setBringing(false);
  };

  /** Saves what the composer holds and says so; `false` when it could not be stored. */
  const save = (said: string): boolean => {
    const prompt = held();
    const [waiting] = draftKey === undefined ? [] : readDraftAttachments(draftKey).downloads;
    if (waiting) {
      const name = waiting.source.label;
      toast.info(t`The prompt was not saved yet`, {
        description: t`${name} is still being prepared. Save the prompt once it is attached.`,
      });
      return false;
    }
    if (!savePrompt(prompt, origin)) {
      toast.error(t`The prompt was not saved`, {
        description: t`This computer refused to store it. It is still in the message box.`,
      });
      return false;
    }
    setNotice({ text: said });
    for (const file of prompt.files)
      if (!file.resource && !file.from)
        void willKeepFile(file.id).then((kept) => {
          if (!kept)
            returned.say([
              t`${ph({ name: file.name })} was not uploaded yet and could not be stored. It comes back with the saved prompt only while this window stays open.`,
            ]);
        });
    return true;
  };
  const saveAndClear = () => {
    if (disabled || emptyPrompt(held())) return;
    if (!save(t`Saved. Find it in Your prompts (${listKeys}).`)) return;
    forget();
    returned.dismiss();
    write(wordsPrompt(''));
  };
  /** Clears the way for another prompt; `false` when that would lose what was written. */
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
    forget();
    put(wordsPrompt(''), 'end');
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
    amend,
    /** What was attached to the message that was taken back is still on its way. */
    bringing,
    releaseMoved: useStableCallback((from: NonNullable<KeptFile['from']>) => {
      const copy: KeptFile = {
        id: from.resource_id,
        media_type: '',
        name: '',
        origin: from.origin,
        resource: { id: from.resource_id, revision: '' },
        upload_id: from.upload_id,
      };
      release({ ...wordsPrompt(''), files: [copy] });
    }),
    notice: notice?.text,
    returned,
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
      const { id: _id, origin: from, saved_at: _at, ...kept } = saved;
      const here = promptAt(kept, from, origin);
      const prompt = filesOffered ? here.prompt : { ...here.prompt, files: [] };
      recalled.current = { at: -1, messages: read(), prompt, take: {} };
      setBringing(false);
      put(prompt, 'end');
      returned.say([
        ...here.problems,
        ...(filesOffered
          ? []
          : kept.files.map(
              (file) => t`${ph({ name: file.name })} cannot be attached in this conversation.`,
            )),
      ]);
      void returned.look(prompt);
    }),
  };
}
