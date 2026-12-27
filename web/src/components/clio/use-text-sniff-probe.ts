import { TransportError, type Artifact, type ClioRepository } from '@clio/core/v3';
import { useQuery } from '@tanstack/react-query';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { isUtf8TextBlock, TEXT_SNIFF_BYTES } from '@/lib/media-types';
import { queryKeys } from '@/lib/query-keys';
import { VIEWER_BYTES_GC_TIME_MS } from '@/lib/runtime-limits';
import { useConnectionSettings } from '@/providers/connection-provider';
import {
  isMissingArtifactPayload,
  uniqueWorkspaceArtifactFile,
  verifyArtifactRecovery,
} from './artifact-custody';

async function sniffWorkspaceRange(
  repository: ClioRepository,
  workspaceId: string,
  path: string,
  size: number | undefined,
  signal: AbortSignal,
): Promise<boolean> {
  if (size === 0) return true;
  const end =
    (size !== undefined && size > 0 ? Math.min(size, TEXT_SNIFF_BYTES) : TEXT_SNIFF_BYTES) - 1;
  try {
    const bytes = await repository.readWorkspaceFileRange(
      workspaceId,
      path,
      { start: 0, end },
      signal,
    );
    return isUtf8TextBlock(bytes);
  } catch (error) {
    if (error instanceof TransportError && error.status === 416) return true;
    throw error;
  }
}

/**
 * Probes the leading block of a workspace file whose format is unknown (no
 * recognized media type or extension) to decide whether it is plain UTF-8 text.
 */
export function useWorkspaceTextProbe({
  workspaceId,
  path,
  size,
  enabled,
}: {
  workspaceId: string;
  path: string;
  size?: number;
  enabled: boolean;
}) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  return useQuery({
    queryKey: queryKeys.key('workspace-file-text-probe', scope, workspaceId, path, size),
    queryFn: ({ signal }) => sniffWorkspaceRange(repository, workspaceId, path, size, signal),
    enabled,
    retry: false,
    staleTime: 60_000,
  });
}

export interface ArtifactTextProbeResult {
  isText: boolean;
  content?: string;
  recovered?: boolean;
  recoveredPath?: string;
}

/**
 * Probes an artifact whose media type is missing or generic binary to decide
 * whether its content is valid UTF-8 text without NUL bytes. When the bytes
 * were read inline and sniffed as text, the decoded text is returned directly
 * so the viewer does not fetch the payload twice.
 */
export function useArtifactTextProbe({
  artifact,
  workspaceId,
  fallbackPath,
  previewSize,
  canLoadInline,
  enabled,
}: {
  artifact: Artifact;
  workspaceId: string;
  fallbackPath?: string;
  previewSize?: number;
  canLoadInline: boolean;
  enabled: boolean;
}) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  return useQuery({
    queryKey: queryKeys.key('artifact-text-probe', scope, artifact.id, fallbackPath),
    queryFn: async ({ signal }): Promise<ArtifactTextProbeResult> => {
      if (!canLoadInline && fallbackPath) {
        const isText = await sniffWorkspaceRange(
          repository,
          workspaceId,
          fallbackPath,
          previewSize,
          signal,
        );
        return { isText };
      }
      let bytes: Uint8Array;
      let recovered = false;
      let recoveredPath: string | undefined;
      try {
        bytes = await repository.readArtifactBytesFor(artifact, signal);
      } catch (error) {
        if (!isMissingArtifactPayload(error)) throw error;
        const foundPath =
          fallbackPath ??
          uniqueWorkspaceArtifactFile(
            artifact,
            workspaceId,
            (await repository.workspaceFiles(workspaceId, signal, { excludeServiceStorage: true }))
              .entries,
          )?.path;
        if (!foundPath) throw error;
        bytes = await repository.readWorkspaceFileBytes(workspaceId, foundPath, signal);
        await verifyArtifactRecovery(artifact, bytes, foundPath);
        recovered = true;
        recoveredPath = foundPath;
      }
      if (!isUtf8TextBlock(bytes.subarray(0, TEXT_SNIFF_BYTES))) {
        return { isText: false, recovered, recoveredPath };
      }
      return {
        isText: true,
        content: new TextDecoder('utf-8', { ignoreBOM: true }).decode(bytes),
        recovered,
        recoveredPath,
      };
    },
    enabled,
    retry: false,
    gcTime: VIEWER_BYTES_GC_TIME_MS,
  });
}
