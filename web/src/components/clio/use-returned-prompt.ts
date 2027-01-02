import type { DocumentAnchor } from '@clio/core/v3';
import { useEffect, useRef, useState } from 'react';
import { readDraftPrompt } from '@/hooks/use-composer-draft';
import { useRepository } from '@/hooks/use-repository';
import { useStableCallback } from '@/hooks/use-stable-callback';
import { changeDraftAttachments, useDraftAttachments } from '@/lib/composer-attachments';
import type { ComposerPrompt } from '@/lib/composer-prompt';
import { settleReleases } from '@/lib/kept-attachments';
import { checkPrompt, pinMarks, unpinnedMarks, type PromptChange } from '@/lib/returned-prompt';

/**
 * Looks up what a prompt points to when it comes back to the message box (its conversation is
 * opened again, or it is taken from a list), and holds what to say about the things that are
 * not as they were, until the person puts it away or sends.
 */
export function useReturnedPrompt({
  amend,
  connection,
  draftKey: key,
  ready,
  sessionId,
  workspaceId,
}: {
  amend: (change: PromptChange) => void;
  connection: string;
  draftKey?: string;
  /** The service can be asked. */
  ready: boolean;
  sessionId?: string;
  workspaceId: string;
}) {
  const repository = useRepository();
  const { comments, notes } = useDraftAttachments(key);
  const [unkept, setUnkept] = useState<readonly string[]>([]);
  const change = (next: (said: readonly string[]) => readonly string[]) => {
    if (key === undefined) setUnkept(next);
    else changeDraftAttachments(key, (held) => ({ notes: next(held.notes) }));
  };
  const say = useStableCallback((lines: readonly string[]) => {
    if (lines.length) change((said) => [...new Set([...said, ...lines])]);
  });
  const look = useStableCallback(async (prompt: ComposerPrompt) => {
    if (!prompt.files.length && !prompt.references.length && !prompt.comments.length) return;
    const found = await checkPrompt(repository, prompt, { connection, sessionId, workspaceId });
    amend(found.change);
    say(found.problems);
  });

  // What a window that closed too early still owed a workspace.
  useEffect(() => {
    if (ready) void settleReleases(repository, connection);
  }, [connection, ready, repository]);

  const looked = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!ready || key === undefined || looked.current === key) return;
    looked.current = key;
    void look(readDraftPrompt(key));
  }, [key, look, ready]);

  // A mark on a file notes how the file was, once: what it says later is measured from there.
  const pinned = useRef(new WeakSet<DocumentAnchor>());
  const pin = useStableCallback(async (marks: readonly DocumentAnchor[]) => {
    amend(await pinMarks(repository, workspaceId, marks));
  });
  useEffect(() => {
    const marks = unpinnedMarks(comments).filter((anchor) => !pinned.current.has(anchor));
    if (!marks.length || !ready) return;
    for (const anchor of marks) pinned.current.add(anchor);
    void pin(marks);
  }, [comments, pin, ready]);

  return {
    dismiss: useStableCallback(() => change(() => [])),
    look,
    problems: key === undefined ? unkept : notes,
    say,
  };
}
