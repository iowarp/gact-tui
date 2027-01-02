import type { Message, WorkspaceResource } from '@clio/core/v3';
import { plural } from '@lingui/core/macro';
import { formatLocale } from '@clio/view-kit/react/locale-format';
import { messageAttachments, messageComments, type ComposerPrompt } from './composer-prompt';
import { isSourceAttachment } from './composer-reference-domain';

interface AttachmentCounts {
  pictures: number;
  files: number;
  folders: number;
  comments: number;
}

/** "2 pictures, 1 file and 3 comments": what came with a prompt, or nothing to say. */
function attachmentSummary({ comments, files, folders, pictures }: AttachmentCounts): string {
  const said = [
    pictures && plural(pictures, { one: '# picture', other: '# pictures' }),
    files && plural(files, { one: '# file', other: '# files' }),
    folders && plural(folders, { one: '# folder', other: '# folders' }),
    comments && plural(comments, { one: '# comment', other: '# comments' }),
  ].filter((words): words is string => Boolean(words));
  return new Intl.ListFormat(formatLocale(), { type: 'conjunction' }).format(said);
}

const isPicture = (mediaType: string) => mediaType.startsWith('image/');

export function promptAttachments({ comments, files, references }: ComposerPrompt): string {
  const sources = references.flatMap(({ reference }) =>
    isSourceAttachment(reference) ? [reference] : [],
  );
  const folders = sources.filter(({ navigation }) => navigation.source_kind === 'folder').length;
  const pictures = files.filter((file) => isPicture(file.media_type)).length;
  return attachmentSummary({
    comments: comments.reduce((sum, { marks }) => sum + marks.length, 0),
    files: files.length - pictures + sources.length - folders,
    folders,
    pictures,
  });
}

/** The same for a sent message. `resources` tells which of its files stand for folders. */
export function sentAttachments(message: Message, resources: readonly WorkspaceResource[]): string {
  const files = messageAttachments(message).filter(({ kind }) => kind === 'resource');
  const pictures = files.filter((file) => isPicture(file.media_type)).length;
  const folders = files.filter((file) =>
    resources.some(
      ({ connected_source, id }) => id === file.id && connected_source?.kind === 'folder',
    ),
  ).length;
  return attachmentSummary({
    comments: messageComments(message).reduce((sum, { marks }) => sum + marks, 0),
    files: files.length - pictures - folders,
    folders,
    pictures,
  });
}
