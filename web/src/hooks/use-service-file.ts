import { useQuery } from '@tanstack/react-query';
import { t } from '@lingui/core/macro';
import { readFile, showFile } from '@/lib/attachment-bytes';
import { workspaceOf } from '@/lib/composer-attachments';
import { connectionScope } from '@/lib/connection-scope';
import type { UploadableFilePart } from '@/lib/upload-workspace-resources';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useRepository } from './use-repository';

/**
 * Reads an attached file whose bytes this window does not have, so that it can be shown.
 * While it is not here yet, what to say in its place.
 */
export function useServiceFile({ file, kept }: UploadableFilePart): string | undefined {
  const repository = useRepository();
  const connection = connectionScope(useConnectionSettings().settings);
  const missing = Boolean(kept && !file);
  const read = useQuery({
    enabled: missing,
    gcTime: 0,
    queryFn: async ({ signal }) => {
      if (!kept || (await readFile(kept.id))) return true;
      const where = kept.resource
        ? { id: kept.resource.id, origin: kept.origin }
        : kept.from && { id: kept.from.resource_id, origin: kept.from.origin };
      const workspaceId = where && workspaceOf(where.origin, connection);
      if (!workspaceId) throw new Error('No copy of this file is in reach.');
      const content = await repository.resourceContent(workspaceId, where.id, signal);
      showFile(kept.id, new File([new Uint8Array(content)], kept.name, { type: kept.media_type }));
      return true;
    },
    queryKey: ['attached-file', connection, kept?.id, kept?.resource?.id],
    retry: false,
  });
  if (!missing) return undefined;
  return read.isError ? t`The file could not be read.` : t`Loading preview…`;
}
