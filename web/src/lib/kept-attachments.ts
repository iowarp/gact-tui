import type { ClioRepository, WorkspaceReference, WorkspaceResource } from '@clio/core/v3';
import { ph, t } from '@lingui/core/macro';
import { formatBytes } from '@clio/view-kit/react/format';
import {
  forgetUnneededBytes,
  holdFile,
  KEPT_FILE_MAX_BYTES,
  picturesId,
  readFile,
  type NeededBytes,
} from './attachment-bytes';
import {
  everyDraftAttachments,
  everyDraftReferences,
  isGone,
  workspaceOf,
  type DraftAttachments,
  type KeptFile,
} from './composer-attachments';
import type { ComposerPrompt } from './composer-prompt';
import { savedPrompts } from './composer-saved-prompts';
import {
  uploadWorkspaceResources,
  type ResourceUploadProgress,
  type WorkspaceResourceUploadResult,
} from './upload-workspace-resources';

/** Why a file cannot come back to the message box. */
type LostFile = 'deleted' | 'not-kept' | 'other-service';

function lostFileReason({ name, size = 0 }: KeptFile, reason: LostFile): string {
  if (reason === 'deleted') return t`${name} was deleted from the workspace.`;
  if (reason === 'other-service') return t`${name} is at another service. Attach it again here.`;
  return size > KEPT_FILE_MAX_BYTES
    ? t`${name} is not here any more: its upload had not finished, and it is too large to keep on this computer (${ph({ size: formatBytes(size) })}). Attach it again.`
    : t`${name} is not here any more: its upload had not finished, and this computer does not keep it now. Attach it again.`;
}

/** The file is not in this window, not kept on this computer, and not at the service. */
export class LostFileError extends Error {
  public constructor(file: KeptFile, reason: LostFile) {
    super(lostFileReason(file, reason));
    this.name = 'LostFileError';
  }
}

/** What makes two uploads the same one. */
export const uploadKey = ({ id, upload_id }: KeptFile): string => `${id}:${upload_id ?? ''}`;

type Carried = Pick<DraftAttachments, 'comments' | 'files'>;

/** What the prompts on this computer carry, except the draft stored under `except`. */
const carried = (except?: string): Carried[] => [
  ...everyDraftAttachments(except),
  ...savedPrompts(),
];

const bytesOf = (prompts: readonly Carried[], unsentOnly: boolean) =>
  new Set(
    prompts.flatMap(({ comments, files }) => [
      ...files.filter(({ resource }) => !unsentOnly || !resource).map(({ id }) => id),
      ...comments.flatMap(({ images }) => picturesId(images) ?? []),
    ]),
  );

function neededBytes(): NeededBytes {
  const drafts = everyDraftAttachments();
  const saved = savedPrompts();
  return {
    all: bytesOf([...drafts, ...saved], false),
    drafts: bytesOf(drafts, true),
    saved: bytesOf(saved, true),
  };
}

/** Forgets the bytes of what no prompt on this computer carries any more. */
export const sweepAttachments = (): Promise<void> => forgetUnneededBytes(neededBytes);

/**
 * Uploads a prompt's file to the workspace its composer writes to, or finds it there. An
 * upload that was cut off goes on where it stopped.
 */
export async function uploadKeptFile(
  repository: ClioRepository,
  file: KeptFile,
  {
    connection,
    onProgress,
    signal,
  }: {
    connection: string;
    onProgress?: (progress: ResourceUploadProgress) => void;
    signal?: AbortSignal;
  },
): Promise<WorkspaceResourceUploadResult> {
  const workspaceId = workspaceOf(file.origin, connection);
  if (!workspaceId) throw new LostFileError(file, 'other-service');
  if (file.resource) {
    const resource = await repository
      .resource(workspaceId, file.resource.id, signal)
      .catch((error: unknown) => {
        throw isGone(error) ? new LostFileError(file, 'deleted') : error;
      });
    return {
      parts: [
        {
          name: resource.name,
          resource_id: resource.id,
          resource_revision: String(resource.revision),
          type: 'resource_ref',
        },
      ],
      resources: [resource],
    };
  }
  const bytes = (await readFile(file.id)) ?? (await download(repository, file, connection, signal));
  return uploadWorkspaceResources({
    files: [
      {
        clientUploadId: file.upload_id ?? file.id,
        file: bytes,
        filename: file.name,
        mediaType: file.media_type,
        pendingAttachment: true,
        type: 'file',
        url: '',
      },
    ],
    onProgress,
    repository,
    signal,
    workspaceId,
  });
}

/** The bytes of a file that another workspace of this service holds. */
async function download(
  repository: ClioRepository,
  file: KeptFile,
  connection: string,
  signal?: AbortSignal,
): Promise<File> {
  if (!file.from) throw new LostFileError(file, 'not-kept');
  const workspaceId = workspaceOf(file.from.origin, connection);
  if (!workspaceId) throw new LostFileError(file, 'other-service');
  try {
    const content = await repository.resourceContent(workspaceId, file.from.resource_id, signal);
    const read = new File([new Uint8Array(content)], file.name, { type: file.media_type });
    holdFile(file.id, read);
    return read;
  } catch (error) {
    throw isGone(error) ? new LostFileError(file, 'deleted') : error;
  }
}

/** The same file, now that the service holds it. */
export function uploadedFile(file: KeptFile, resource: WorkspaceResource): KeptFile {
  const { from: _from, ...rest } = file;
  return { ...rest, resource: { id: resource.id, revision: String(resource.revision) } };
}

/** Whether another prompt on this computer needs the upload of `file`. */
export function neededElsewhere(file: KeptFile, except?: string): boolean {
  return carried(except).some(({ files }) =>
    files.some((other) =>
      other.from && file.resource && other.from.resource_id === file.resource.id
        ? true
        : other.origin === file.origin &&
          (other.upload_id === file.upload_id ||
            (other.resource !== undefined && other.resource.id === file.resource?.id)),
    ),
  );
}

/**
 * Whether another prompt on this computer names the folder or connected file `reference`.
 * `except` is the draft it is in.
 */
export function namedElsewhere(reference: WorkspaceReference, except?: string): boolean {
  return [...everyDraftReferences(except), ...savedPrompts().map((saved) => saved.references)].some(
    (references) =>
      references.some(
        (row) => row.reference.kind === 'resource' && row.reference.id === reference.id,
      ),
  );
}

/**
 * Takes back what a prompt that is no longer kept had added to its workspace: uploads and
 * attached folders that no message was sent with and no other prompt needs.
 */
export async function releaseAttachments(
  repository: ClioRepository,
  { connection, origin, except }: { connection: string; origin: string; except?: string },
  { files, references }: Pick<ComposerPrompt, 'files' | 'references'>,
): Promise<void> {
  const uploads = files.flatMap((file) => {
    const workspaceId = workspaceOf(file.origin, connection);
    if (!file.upload_id || !workspaceId || neededElsewhere(file, except)) return [];
    // The service keeps what a message was sent with.
    return [repository.discardResourceUpload(workspaceId, file.upload_id)];
  });
  const workspaceId = workspaceOf(origin, connection);
  const sources = references.flatMap(({ reference }) => {
    const { source_draft_id: lease, source_id: source } = reference.navigation;
    if (!workspaceId || typeof lease !== 'string' || typeof source !== 'string') return [];
    if (namedElsewhere(reference, except)) return [];
    return [repository.finishSourceDraft(workspaceId, source, lease, false)];
  });
  // What the service could not take back now stays in the workspace, where it is listed.
  await Promise.allSettled([...uploads, ...sources]);
  await sweepAttachments();
}
