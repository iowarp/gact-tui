import { nanoid } from 'nanoid';
import { useEffect, useMemo, useSyncExternalStore } from 'react';
import type { PromptInputFiles } from '@/components/ai-elements/prompt-input';
import {
  fileBytesVersion,
  heldFile,
  heldFileUrl,
  holdFile,
  subscribeFileBytes,
} from '@/lib/attachment-bytes';
import { changeDraftAttachments, useDraftAttachments } from '@/lib/composer-attachments';
import { sweepAttachments } from '@/lib/kept-attachments';

/**
 * The files attached to the draft kept under `key`, as the message box shows and sends them.
 * They are the draft's: another conversation, or CLIO started again, finds them there.
 * Without a draft the message box holds its own.
 */
export function useComposerFiles(
  key: string | undefined,
  origin: string,
): PromptInputFiles | undefined {
  const { files } = useDraftAttachments(key);
  const version = useSyncExternalStore(subscribeFileBytes, fileBytesVersion, fileBytesVersion);
  useEffect(() => {
    if (key !== undefined) void sweepAttachments();
  }, [key]);
  return useMemo(() => {
    void version;
    if (key === undefined) return undefined;
    return {
      add: (added) => {
        const kept = added.map((file) => {
          const id = nanoid();
          holdFile(id, file);
          return {
            id,
            media_type: file.type,
            name: file.name,
            origin,
            size: file.size,
            upload_id: id,
          };
        });
        changeDraftAttachments(key, (held) => ({ files: [...held.files, ...kept] }));
      },
      files: files.map((kept) => ({
        file: heldFile(kept.id),
        filename: kept.name,
        id: kept.id,
        kept,
        mediaType: kept.media_type,
        type: 'file' as const,
        url: heldFileUrl(kept.id),
      })),
      remove: (id) => {
        changeDraftAttachments(key, (held) => ({
          files: held.files.filter((file) => file.id !== id),
        }));
        void sweepAttachments();
      },
    };
  }, [files, key, origin, version]);
}
