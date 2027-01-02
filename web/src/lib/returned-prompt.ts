import type {
  ClioRepository,
  CommentAttachment,
  DocumentAnchor,
  Message,
  WorkspaceReference,
  WorkspaceResource,
} from '@clio/core/v3';
import { ph, plural, t } from '@lingui/core/macro';
import { nanoid } from 'nanoid';
import { readPictures } from './attachment-bytes';
import { isGone, workspaceOf, type KeptFile } from './composer-attachments';
import {
  commentedFiles,
  messageComments,
  messagePrompt,
  type ComposerPrompt,
} from './composer-prompt';
import {
  isSourceAttachment,
  isSummonReference,
  referencesAsWords,
  workspaceReferenceIdentity,
} from './composer-reference-domain';

/** What a prompt is changed by once it is known what of it is still there. */
export type PromptChange = (prompt: ComposerPrompt) => ComposerPrompt;

/** What came back changed, or not at all: one sentence for each thing, naming it. */
export interface Returned {
  change: PromptChange;
  problems: string[];
}

const unchanged: PromptChange = (prompt) => prompt;

/**
 * A prompt written at `from`, for the composer at `to`. In another workspace its files are
 * uploaded again, and its comments come along with their own words and pictures. References
 * mean something only where they were made: each stays in the text as its `@name`.
 */
export function promptAt(
  prompt: ComposerPrompt,
  from: string,
  to: string,
): { prompt: ComposerPrompt; problems: string[] } {
  if (from === to) return { problems: [], prompt };
  const problems = prompt.references.flatMap(({ reference }) => {
    const name = reference.label;
    if (isSummonReference(reference)) return [];
    return [
      isSourceAttachment(reference)
        ? t`${name} is attached in another workspace. Attach it again in this one.`
        : t`${name} is in another workspace. Only its name came with the text.`,
    ];
  });
  const files = prompt.files.map((file): KeptFile => {
    if (file.origin === to) return file;
    const { origin, resource, upload_id, ...rest } = file;
    return {
      ...rest,
      from: resource ? { origin, resource_id: resource.id, upload_id } : file.from,
      origin: to,
      // An upload of its own: one that was taken back is never started again.
      upload_id: nanoid(),
    };
  });
  return {
    problems,
    prompt: {
      ...prompt,
      ...referencesAsWords(prompt.text, prompt.references, () => true),
      files,
    },
  };
}

/** The reference of an attached folder or connected file, from what the service keeps of it. */
function sourceReference(resource: WorkspaceResource): WorkspaceReference | undefined {
  const source = resource.connected_source;
  if (!source?.id) return undefined;
  const folder = source.kind === 'folder';
  const path = (folder ? source.folder : source.path) ?? '';
  return {
    detail: folder ? (source.linked === 'true' ? t`Linked folder` : t`Folder`) : source.label || '',
    id: resource.id,
    kind: 'resource',
    label: folder ? source.label || resource.name : resource.name,
    media_type: resource.detected_mime,
    navigation: {
      resource_id: resource.id,
      source_id: source.id,
      source_path: path,
      source_provider: source.provider,
      ...(folder ? { source_kind: 'folder', source_linked: source.linked } : {}),
    },
    revision: String(resource.revision),
  };
}

const withoutFile =
  (id: string): PromptChange =>
  (prompt) => ({ ...prompt, files: prompt.files.filter((file) => file.id !== id) });

const withReference =
  (from: WorkspaceReference, to: WorkspaceReference): PromptChange =>
  (prompt) => ({
    ...prompt,
    references: prompt.references.map((row) =>
      workspaceReferenceIdentity(row.reference) === workspaceReferenceIdentity(from)
        ? { ...row, reference: to }
        : row,
    ),
  });

/** What a service that could not answer leaves as it was: sending says what is wrong. */
async function unlessGone<T>(read: Promise<T>): Promise<T | 'gone' | undefined> {
  try {
    return await read;
  } catch (error) {
    return isGone(error) ? 'gone' : undefined;
  }
}

async function checkFile(
  repository: ClioRepository,
  file: KeptFile,
  connection: string,
): Promise<Returned | undefined> {
  const workspaceId = workspaceOf(file.origin, connection);
  if (!file.resource || !workspaceId) return undefined;
  const found = await unlessGone(repository.resource(workspaceId, file.resource.id));
  if (found === 'gone')
    return {
      change: withoutFile(file.id),
      problems: [t`${ph({ name: file.name })} was deleted from the workspace.`],
    };
  const reference = found && sourceReference(found);
  if (!reference) return undefined;
  return {
    change: (prompt) =>
      prompt.files.some(({ id }) => id === file.id)
        ? {
            ...withoutFile(file.id)(prompt),
            references: [...prompt.references, { offset: 0, reference }],
          }
        : prompt,
    problems: [],
  };
}

/** A workspace file as the service lists it now: its revision, or that there is none. */
async function workspaceFile(
  repository: ClioRepository,
  workspaceId: string,
  path: string,
): Promise<WorkspaceReference | 'gone' | undefined> {
  const rows = await unlessGone(
    repository.workspaceReferences(workspaceId, { kinds: ['workspace_file'], q: path }),
  );
  if (!rows || rows === 'gone') return rows;
  const row = rows.find(({ id }) => id === path);
  if (row) return row;
  // The list leaves some files out; only the file itself says that it is not there.
  const read = await unlessGone(
    repository.readWorkspaceFileRange(workspaceId, path, { end: 0, start: 0 }),
  );
  return read === 'gone' ? 'gone' : undefined;
}

async function checkReference(
  repository: ClioRepository,
  workspaceId: string,
  reference: WorkspaceReference,
  sentAt: string | undefined,
): Promise<Returned | undefined> {
  const { id, kind, label } = reference;
  const found =
    kind === 'workspace_file'
      ? await workspaceFile(repository, workspaceId, id.split('::')[0]!)
      : kind === 'resource'
        ? await unlessGone(repository.resource(workspaceId, id))
        : kind === 'artifact'
          ? await unlessGone(repository.artifactDetail(id))
          : kind === 'session'
            ? await unlessGone(repository.session(id, workspaceId))
            : undefined;
  if (found === 'gone') {
    const gone = (row: WorkspaceReference) =>
      workspaceReferenceIdentity(row) === workspaceReferenceIdentity(reference);
    return {
      change: (prompt) => ({
        ...prompt,
        ...referencesAsWords(prompt.text, prompt.references, gone),
      }),
      problems: [
        isSourceAttachment(reference)
          ? t`${label} was deleted from the workspace.`
          : t`${label} is not there any more. Only its name came with the text.`,
      ],
    };
  }
  if (kind !== 'workspace_file' || !found || !('revision' in found)) return undefined;
  const revision = String(found.revision);
  if (!reference.revision || reference.revision === revision) return undefined;
  const changed = sentAt ? changedSince(revision, sentAt) : true;
  return {
    // The service takes a reference only to the file as it is.
    change: withReference(reference, { ...reference, revision }),
    problems: changed
      ? [t`${label} has changed since you attached it. The agent reads it as it is now.`]
      : [],
  };
}

/** Whether a listed revision (`stat:<nanoseconds>:<size>`) is newer than a message. */
function changedSince(revision: string, sentAt: string): boolean {
  const written = /^stat:(\d+):/u.exec(revision)?.[1];
  return !written || Number(written) / 1e6 > Date.parse(sentAt);
}

/** The workspace file a mark was made on, and its revision then once that was looked up. */
function markedFile(
  anchor: DocumentAnchor,
): { path: string; revision?: string; workspace_id?: string } | undefined {
  const source = anchor.source ?? {};
  // A view of a file names it in `file`; a passage names the file it was read in.
  const file = (source.file ?? source) as Record<string, unknown>;
  const passage = anchor.source_path !== undefined && anchor.source_path === source.path;
  if (typeof file.path !== 'string' || !file.path || !(source.file || passage)) return undefined;
  return {
    path: file.path,
    ...(typeof source.file_revision === 'string' ? { revision: source.file_revision } : {}),
    ...(typeof file.workspace_id === 'string' ? { workspace_id: file.workspace_id } : {}),
  };
}

/** The marks on workspace files that do not say yet how the file was. */
export const unpinnedMarks = (comments: readonly CommentAttachment[]): DocumentAnchor[] =>
  comments
    .flatMap(({ marks }) => marks)
    .map(({ anchor }) => anchor)
    .filter((anchor) => {
      const file = markedFile(anchor);
      // What the file is now is not what an old mark was made on.
      return file && !file.revision && !anchor.source?.file_revision_unknown;
    });

/** Notes on each of `marks` how its file is now, so that a later change to it is known. */
export async function pinMarks(
  repository: ClioRepository,
  workspaceId: string,
  marks: readonly DocumentAnchor[],
): Promise<PromptChange> {
  const pinned = new Map<DocumentAnchor, DocumentAnchor>();
  for (const anchor of marks) {
    const file = markedFile(anchor)!;
    const found = await workspaceFile(repository, file.workspace_id ?? workspaceId, file.path);
    if (found && found !== 'gone')
      pinned.set(anchor, {
        ...anchor,
        source: { ...anchor.source, file_revision: found.revision },
      });
  }
  if (!pinned.size) return unchanged;
  return (prompt) => ({
    ...prompt,
    comments: prompt.comments.map((comment) => ({
      ...comment,
      marks: comment.marks.map((mark) => ({
        ...mark,
        anchor: pinned.get(mark.anchor) ?? mark.anchor,
      })),
    })),
  });
}

/** Notes on the marks made on `path` how the file is now. */
const withRevision =
  (path: string, revision: string): PromptChange =>
  (prompt) => ({
    ...prompt,
    comments: prompt.comments.map((comment) => ({
      ...comment,
      marks: comment.marks.map((mark) =>
        markedFile(mark.anchor)?.path === path
          ? {
              ...mark,
              anchor: {
                ...mark.anchor,
                source: { ...mark.anchor.source, file_revision: revision },
              },
            }
          : mark,
      ),
    })),
  });

const withoutPictures =
  (images: CommentAttachment['images']): PromptChange =>
  (prompt) => ({
    ...prompt,
    comments: prompt.comments.map((comment) =>
      comment.images === images ? { ...comment, images: undefined } : comment,
    ),
  });

/** What is said of a comment once is taken into it, so it is not said again. */
async function checkComment(
  repository: ClioRepository,
  workspaceId: string,
  sessionId: string | undefined,
  comment: CommentAttachment,
  sentAt: string | undefined,
): Promise<Returned> {
  const problems: string[] = [];
  let change = unchanged;
  const title = comment.title || t`the view`;
  if (comment.images && !(await readPictures(comment.images))) {
    change = withoutPictures(comment.images);
    problems.push(
      t`The picture of your comment on ${title} is not kept any more. What you marked and wrote is still here.`,
    );
  }
  const anchor = comment.marks[0]?.anchor;
  const file = anchor && markedFile(anchor);
  // An old message did not record the revision; only that the file changed since can be told.
  const since = anchor?.source?.file_revision_unknown ? sentAt : undefined;
  if (file && (file.revision || since)) {
    const now = await workspaceFile(repository, file.workspace_id ?? workspaceId, file.path);
    const name = file.path.split('/').at(-1) ?? file.path;
    if (now === 'gone')
      problems.push(t`${name} is not there any more. Your comment on it stays as you made it.`);
    else if (now && since) {
      if (changedSince(now.revision, since))
        problems.push(
          t`${name} has changed since you sent this message, which did not record the version you marked. Your comment on it stays as you made it.`,
        );
    } else if (now && now.revision !== file.revision) {
      const before = change;
      const noted = withRevision(file.path, now.revision);
      change = (prompt) => noted(before(prompt));
      problems.push(
        t`${name} has changed since you marked it. Your comment on it stays as you made it.`,
      );
    }
  }
  const page = (anchor?.source as { page?: { id?: string; url?: string } } | undefined)?.page;
  const address = (url = '') => url.split('#')[0];
  if (comment.kind === 'browser-page' && page?.id) {
    const pages = sessionId ? await unlessGone(repository.browserPages(sessionId)) : [];
    // A page's id is used again after the service restarts, so its address tells it too.
    const shown = (row: { closed: boolean; id: string; url: string }) =>
      !row.closed && row.id === page.id && address(row.url) === address(page.url);
    if (pages && (pages === 'gone' || !pages.some(shown)))
      problems.push(
        t`${title} is not open in this conversation. Your comment on it goes without a picture of the page.`,
      );
  }
  return { change, problems };
}

/** Looks up what a prompt that came back points to, and says what is not as it was. */
export async function checkPrompt(
  repository: ClioRepository,
  prompt: ComposerPrompt,
  at: {
    connection: string;
    /** When it was sent, for a message: its references name the files as they were then. */
    sentAt?: string;
    sessionId?: string;
    workspaceId: string;
  },
): Promise<Returned> {
  const [files, references, comments] = await Promise.all([
    Promise.all(prompt.files.map((file) => checkFile(repository, file, at.connection))),
    Promise.all(
      prompt.references.map(({ reference }) =>
        checkReference(repository, at.workspaceId, reference, at.sentAt),
      ),
    ),
    Promise.all(
      prompt.comments.map((comment) =>
        checkComment(repository, at.workspaceId, at.sessionId, comment, at.sentAt),
      ),
    ),
  ]);
  const found = [...files, ...references, ...comments].filter((item) => item !== undefined);
  return {
    change: found.reduce<PromptChange>(
      (before, { change }) =>
        (held) =>
          change(before(held)),
      unchanged,
    ),
    problems: found.flatMap((item) => item.problems),
  };
}

/** What a message was sent with that only the service knows, and what of it is gone since. */
export interface SentWith extends Returned {
  comments: CommentAttachment[];
}

/** Reads back the comments of a sent message, and looks up everything it was sent with. */
export async function readSentWith(
  repository: ClioRepository,
  message: Message,
  at: { connection: string; workspaceId: string },
): Promise<SentWith> {
  const problems = commentedFiles(message).map(({ label, marks }) =>
    plural(marks, {
      one: `The comment on ${label} stays on the file. It is not sent again.`,
      other: `The # comments on ${label} stay on the file. They are not sent again.`,
    }),
  );
  let comments: CommentAttachment[] = [];
  if (messageComments(message).length)
    try {
      comments = await repository.sentComments(message.session_id, message.id);
      for (const { images, kind, marks, title } of comments)
        if (
          !images?.length &&
          kind !== 'browser-page' &&
          marks.some(({ anchor }) => anchor.profile === 'region')
        )
          problems.push(
            t`The message was kept without the picture of your comment on ${ph({ title: title || t`the view` })}. What you marked and wrote is still here.`,
          );
    } catch {
      problems.push(t`The comments sent with this message could not be read.`);
    }
  const prompt = messagePrompt(message, `${at.connection}:${at.workspaceId}`);
  const checked = await checkPrompt(
    repository,
    { ...prompt, comments },
    { ...at, sentAt: message.created_at, sessionId: message.session_id },
  );
  return {
    change: checked.change,
    comments,
    problems: [...problems, ...checked.problems],
  };
}
