import type { CommentAttachment, Message, WorkspaceReference } from '@clio/core/v3';
import { isHarnessContinuationMessage } from '@/components/clio/conversation-message-projection';
import { sameComments, type KeptFile } from './composer-attachments';
import {
  referenceMention,
  workspaceReferenceIdentity,
  type InlineReferenceSelection,
} from './composer-reference-domain';

/**
 * What the composer holds: the words, the references placed among them (attached folders and
 * connected files too), and the files and comments attached beside them.
 */
export interface ComposerPrompt {
  text: string;
  references: readonly InlineReferenceSelection[];
  files: readonly KeptFile[];
  comments: readonly CommentAttachment[];
}

/** A prompt of words alone. */
export const wordsPrompt = (text: string): ComposerPrompt => ({
  comments: [],
  files: [],
  references: [],
  text,
});

/** Whether two prompts read the same and carry the same things in the same places. */
export function samePrompt(left: ComposerPrompt, right: ComposerPrompt): boolean {
  return (
    left.text === right.text &&
    left.references.length === right.references.length &&
    left.references.every(
      ({ offset, reference }, index) =>
        offset === right.references[index]!.offset &&
        workspaceReferenceIdentity(reference) ===
          workspaceReferenceIdentity(right.references[index]!.reference),
    ) &&
    left.files.length === right.files.length &&
    left.files.every(({ id }, index) => id === right.files[index]!.id) &&
    sameComments(left.comments, right.comments)
  );
}

export function emptyPrompt({ comments, files, references, text }: ComposerPrompt): boolean {
  return !text.trim() && references.length + files.length + comments.length === 0;
}

/** The words of a message, as they were sent. */
export function messageText(message: Message): string {
  return message.blocks
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('\n')
    .trim();
}

/**
 * A message the person wrote themselves: not one the service wrote for them to carry an
 * answer, an approval or a control they used back to the agent.
 */
export function isPersonsMessage(message: Message): boolean {
  if (message.role !== 'user' || isHarnessContinuationMessage(message)) return false;
  const meta = message.metadata;
  return !(
    meta?.plan_exit_resume === true ||
    meta?.ask_user_resume === true ||
    meta?.question_response_mode === 'async' ||
    meta?.mcp_app_response ||
    meta?.a2ui_action ||
    messageText(message).startsWith('A2UI event: ')
  );
}

/** Comments on a file version are threads of their own; the message only points at them. */
const commentsOn = (navigation: Record<string, unknown>) => 'comment_threads' in navigation;

/**
 * The comments a message carried, by name: `readSentWith` brings them back. Each of their
 * pictures is a row of its own, which has no lines under its name.
 */
export function messageComments(message: Message): { label: string; marks: number }[] {
  return message.blocks.flatMap((block) =>
    block.type === 'routing' && block.detail
      ? [
          {
            label: block.label,
            // A line for each mark; with more than one, each starts with its label.
            marks: Math.max(1, block.detail.match(/^S\d+ /gmu)?.length ?? 1),
          },
        ]
      : [],
  );
}

/** The files whose comment threads a message pointed at. The comments stay on the files. */
export function commentedFiles(message: Message): { label: string; marks: number }[] {
  return message.blocks.flatMap((block) =>
    block.type === 'context_reference' && commentsOn(block.navigation)
      ? [
          {
            label: block.label,
            marks: Array.isArray(block.navigation.comment_threads)
              ? block.navigation.comment_threads.length
              : 1,
          },
        ]
      : [],
  );
}

/** What a sent message named or attached beside its text, without its comments. */
function messageReferences(message: Message): WorkspaceReference[] {
  const plain = { detail: '', media_type: '', navigation: {}, revision: '' };
  return message.blocks.flatMap((block): WorkspaceReference[] => {
    if (block.type === 'context_reference' && !commentsOn(block.navigation))
      return [
        {
          ...plain,
          id: block.ref_id,
          kind: block.ref_kind,
          label: block.label,
          media_type: block.media_type,
          navigation: block.navigation,
          revision: block.revision,
        },
      ];
    if (block.type === 'resource')
      return [
        {
          ...plain,
          id: block.resource_id,
          kind: 'resource',
          label: block.name,
          media_type: block.media_type,
          revision: block.resource_revision,
        },
      ];
    if (block.type === 'summon' && block.target_kind !== 'unknown')
      return [{ ...plain, id: block.target, kind: block.target_kind, label: block.target }];
    return [];
  });
}

/** Where `mention` stands in `text` as a whole name, not as the start of a longer one. */
function mentionAt(text: string, mention: string): number {
  for (let at = text.indexOf(mention); at >= 0; at = text.indexOf(mention, at + 1)) {
    if (!/^[\p{L}\p{N}_/-]/u.test(text.slice(at + mention.length))) return at;
  }
  return -1;
}

/**
 * Sent text as the composer holds it: each thing it names goes back to where its `@name`
 * stands, and a file it does not name goes back to the attachments. Anything else that was
 * attached without being named follows the text. This is the reverse of
 * `withReferenceMentions`.
 */
function placeReferences(
  sent: string,
  references: readonly WorkspaceReference[],
  origin: string,
): ComposerPrompt {
  let text = sent;
  const placed: InlineReferenceSelection[] = [];
  const attached: WorkspaceReference[] = [];
  const files: KeptFile[] = [];
  for (const reference of references) {
    const mention = referenceMention(reference);
    const at = mentionAt(text, mention);
    if (at < 0) {
      if (reference.kind === 'resource')
        files.push({
          id: reference.id,
          media_type: reference.media_type,
          name: reference.label,
          origin,
          resource: { id: reference.id, revision: reference.revision },
        });
      else attached.push(reference);
      continue;
    }
    text = `${text.slice(0, at)}${text.slice(at + mention.length)}`;
    for (const earlier of placed) if (earlier.offset > at) earlier.offset -= mention.length;
    placed.push({ offset: at, reference });
  }
  return {
    comments: [],
    files,
    text,
    references: [
      ...placed.sort((left, right) => left.offset - right.offset),
      ...attached.map((reference) => ({ offset: text.length, reference })),
    ],
  };
}

/**
 * A sent message as the composer holds it, without its comments, which are read from the
 * service. `origin` is the connection and workspace of its conversation, which holds its files.
 */
export function messagePrompt(message: Message, origin: string): ComposerPrompt {
  return placeReferences(messageText(message), messageReferences(message), origin);
}

/** What a message was sent with that its text does not name, as files are. */
export function messageAttachments(message: Message): WorkspaceReference[] {
  const text = messageText(message);
  return messageReferences(message).filter(
    (reference) => mentionAt(text, referenceMention(reference)) < 0,
  );
}

/**
 * A sent message with its text edited, as the composer holds it. It still carries everything
 * it was sent with, except what the person took out by deleting its `@name` from the text.
 */
export function editedMessage(message: Message, edited: string, origin: string): ComposerPrompt {
  const sent = messageText(message);
  const kept = messageReferences(message).filter((reference) => {
    const mention = referenceMention(reference);
    return mentionAt(sent, mention) < 0 || mentionAt(edited, mention) >= 0;
  });
  return placeReferences(edited, kept, origin);
}
