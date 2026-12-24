import { normalizeArchivePath } from './archive-file-reference';
import { t } from '@lingui/core/macro';

/** One `manifest.omissions` entry as the service writes it; unknown keys are kept. */
export interface ArchiveOmission {
  reason?: string;
  path?: string;
  artifact_id?: string;
  name?: string;
  document?: string;
  session_id?: string;
  expected_sha256?: string;
  actual_sha256?: string;
  /** The service's own read error, for unreadable files. */
  error?: string;
  [key: string]: unknown;
}

/**
 * Changed: the recorded version no longer matches the file. Unavailable: the
 * recorded version could not be found or read. Left out: the export's scope or
 * options excluded it.
 */
export type ArchiveOmissionKind = 'changed' | 'unavailable' | 'left-out';

const KIND_BY_REASON: Readonly<Record<string, ArchiveOmissionKind>> = {
  recorded_bytes_changed: 'changed',
  consumed_input_changed: 'changed',
  changed_during_export: 'changed',
  recorded_bytes_unavailable: 'unavailable',
  artifact_unavailable: 'unavailable',
  consumed_input_unavailable: 'unavailable',
  workspace_unavailable: 'unavailable',
  workspace_folder_unavailable: 'unavailable',
  unreadable_file: 'unavailable',
  unreadable_directory: 'unavailable',
  tool_output_unreadable: 'unavailable',
  tool_output_workspace_unavailable: 'unavailable',
  tool_output_store_unavailable: 'unavailable',
  excluded_directory: 'left-out',
  link_not_followed: 'left-out',
  tool_output_link_not_followed: 'left-out',
  not_regular_file: 'left-out',
  tool_output_not_regular_file: 'left-out',
  input_outside_workspace: 'left-out',
  document_render_omitted: 'left-out',
  document_content_omitted: 'left-out',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function archiveOmissions(value: unknown): ArchiveOmission[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

export function omissionKind(reason: string | undefined): ArchiveOmissionKind {
  if (!reason) return 'unavailable';
  const known = KIND_BY_REASON[reason];
  if (known) return known;
  // A reason this build does not know yet still lands in the plainest group.
  if (/changed/u.test(reason)) return 'changed';
  if (/excluded|omitted|not_followed|outside/u.test(reason)) return 'left-out';
  return 'unavailable';
}

export function reasonLabel(reason: string | undefined): string {
  switch (reason) {
    case 'recorded_bytes_changed':
      return t`Edited or replaced after the session recorded it`;
    case 'consumed_input_changed':
      return t`Edited or replaced after the session read it`;
    case 'changed_during_export':
      return t`Changed while the archive was being made`;
    case 'recorded_bytes_unavailable':
    case 'artifact_unavailable':
      return t`The recorded version was not found`;
    case 'consumed_input_unavailable':
      return t`The input the session read was not found`;
    case 'workspace_unavailable':
    case 'workspace_folder_unavailable':
    case 'tool_output_workspace_unavailable':
      return t`Its workspace folder was not available`;
    case 'tool_output_store_unavailable':
      return t`Saved tool output was not available`;
    case 'unreadable_file':
    case 'unreadable_directory':
    case 'tool_output_unreadable':
      return t`It could not be read`;
    case 'excluded_directory':
      return t`Folder excluded from workspace copies`;
    case 'link_not_followed':
    case 'tool_output_link_not_followed':
      return t`A link, not followed`;
    case 'not_regular_file':
    case 'tool_output_not_regular_file':
      return t`Not a regular file`;
    case 'input_outside_workspace':
      return t`Outside the workspace`;
    case 'document_render_omitted':
    case 'document_content_omitted':
      return t`Document content left out on request`;
    default:
      return reason ?? t`No reason recorded`;
  }
}

/** The omission that explains why this artifact or file is not in the archive. */
export function findOmission(
  omissions: readonly ArchiveOmission[],
  target: { artifactId?: string; path?: string },
): ArchiveOmission | undefined {
  if (target.artifactId) {
    const byId = omissions.find((item) => item.artifact_id === target.artifactId);
    if (byId) return byId;
  }
  if (!target.path) return undefined;
  const wanted = normalizeArchivePath(target.path);
  return omissions.find((item) => {
    if (!item.path) return false;
    const path = normalizeArchivePath(item.path);
    return path === wanted || path.endsWith(`/${wanted}`) || wanted.endsWith(`/${path}`);
  });
}
