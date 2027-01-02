import { toast } from 'sonner';
import { composerFailureReason } from './composer-failure';
import type { WorkspaceResource } from '@clio/core/v3';
import type { FileUIPart } from 'ai';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  Attachment,
  AttachmentHoverCard,
  AttachmentHoverCardContent,
  AttachmentHoverCardTrigger,
  AttachmentInfo,
  AttachmentPreview,
  AttachmentRemove,
  Attachments,
  getMediaCategory,
} from '@/components/ai-elements/attachments';
import { usePromptInputAttachments } from '@/components/ai-elements/prompt-input';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@clio/view-kit/react/dialog';
import { ScrollArea, ScrollBar } from '@clio/view-kit/react/scroll-area';
import { cn } from '@clio/view-kit/react/cn';
import { Button } from '@clio/view-kit/react/button';
import { RetryIcon } from '@clio/view-kit/react/icon-vocabulary';
import { LostFileError } from '@/lib/kept-attachments';
import { useServiceFile } from '@/hooks/use-service-file';
import { ComposerAttachmentChip } from './composer-attachment-chip';
import { focusEditorAtOffset } from './composer-editor-model';
import {
  readAttachmentBytes,
  type ResourceUploadProgress,
  type UploadableFilePart,
  type WorkspaceResourceUploadResult,
} from '@/lib/upload-workspace-resources';
import {
  resourcePipelineStages,
  summarizeResourcePipelineStages,
  type ResourcePipelineStages,
} from './resource-availability';
import {
  ResourcePipelineStatusLines,
  ResourcePipelineSummaryIcon,
} from './resource-pipeline-status';
import { AttachmentPreviewCarousel } from './attachment-preview-carousel';
import { ClioPdfPreview } from './pdf-preview';
import { t } from '@lingui/core/macro';

const MAX_TEXT_PREVIEW_BYTES = 1024 * 1024;

/** A rejected upload, reported against the attachment it was carrying. */
export interface ResourceUploadFailure {
  filename?: string;
  message: string;
}

/** Adaptive AI Elements attachment tray backed by PromptInput file state. */
export function ClioComposerAttachments({
  onForgetFile,
  onHasFilesChange,
  onLostFile,
  onPrepareFiles,
  onPreparedFile,
  onDiscardFiles,
  onRemovingChange,
  resources = [],
  uploadFailure,
  uploadProgress,
}: {
  onDiscardFiles?: (files: readonly UploadableFilePart[]) => Promise<void>;
  /** A file left the draft before the service had all of it. */
  onForgetFile?: (file: UploadableFilePart) => void;
  /** True while one or more files are attached to the draft. */
  onHasFilesChange?: (hasFiles: boolean) => void;
  /** A file that came back with its prompt and is nowhere to be read any more. */
  onLostFile?: (id: string, reason: string) => void;
  /** The service holds the file now. */
  onPreparedFile?: (id: string, resource: WorkspaceResource) => void;
  /** True while an uploaded attachment's discard is in flight. */
  onRemovingChange?: (removing: boolean) => void;
  onPrepareFiles?: (
    files: readonly UploadableFilePart[],
    onProgress?: (progress: ResourceUploadProgress) => void,
    signal?: AbortSignal,
  ) => Promise<WorkspaceResourceUploadResult>;
  resources?: readonly WorkspaceResource[];
  uploadFailure?: ResourceUploadFailure;
  uploadProgress?: ResourceUploadProgress;
}) {
  const attachments = usePromptInputAttachments();
  const [previewId, setPreviewId] = useState<string>();
  const preparingAttachmentIds = useRef(new Set<string>());
  const preparationControllers = useRef(new Map<string, AbortController>());
  const [attachmentProgress, setAttachmentProgress] = useState<
    Record<string, ResourceUploadProgress>
  >({});
  const [attachmentFailures, setAttachmentFailures] = useState<
    Record<string, ResourceUploadFailure>
  >({});
  const [preparedResources, setPreparedResources] = useState<Record<string, WorkspaceResource>>({});
  const removingIds = useRef(new Set<string>());
  const [removing, setRemoving] = useState<ReadonlySet<string>>(() => new Set());
  const removingAny = removing.size > 0;
  useEffect(() => onRemovingChange?.(removingAny), [onRemovingChange, removingAny]);
  const hasFiles = attachments.files.length > 0;
  useEffect(() => onHasFilesChange?.(hasFiles), [onHasFilesChange, hasFiles]);
  // A keyboard removal hands focus on once the removed chip has left the DOM.
  const removalFocus = useRef<{
    editor: HTMLDivElement | null;
    group: HTMLElement;
    id: string;
    index: number;
  }>(undefined);

  useLayoutEffect(() => {
    const pending = removalFocus.current;
    if (!pending || attachments.files.some((file) => file.id === pending.id)) return;
    removalFocus.current = undefined;
    // The chip that took the removed one's place, else the one before it, so
    // removing the last chip stays among the chips.
    const index = pending.group.isConnected
      ? attachments.files[pending.index]
        ? pending.index
        : pending.index - 1
      : -1;
    const chip = index >= 0 ? pending.group.children[index] : null;
    const button = chip?.querySelector<HTMLElement>('button');
    if (button) button.focus();
    else focusEditorAtOffset(pending.editor);
  }, [attachments.files]);

  useEffect(() => {
    const attachedIds = new Set(attachments.files.map((file) => file.id));
    for (const [id, controller] of preparationControllers.current) {
      if (attachedIds.has(id)) continue;
      controller.abort();
      preparationControllers.current.delete(id);
    }
  }, [attachments.files]);

  useEffect(
    () => () => {
      for (const controller of preparationControllers.current.values()) controller.abort();
      preparationControllers.current.clear();
    },
    [],
  );

  useEffect(() => {
    if (!onPrepareFiles) return;
    for (const file of attachments.files) {
      if (
        preparingAttachmentIds.current.has(file.id) ||
        preparedResources[file.id] ||
        attachmentFailures[file.id]
      )
        continue;
      preparingAttachmentIds.current.add(file.id);
      const controller = new AbortController();
      preparationControllers.current.set(file.id, controller);
      setAttachmentFailures((current) => {
        if (!(file.id in current)) return current;
        const next = { ...current };
        delete next[file.id];
        return next;
      });
      void onPrepareFiles(
        [file],
        (progress) => {
          if (!controller.signal.aborted) {
            setAttachmentProgress((current) => ({ ...current, [file.id]: progress }));
          }
        },
        controller.signal,
      )
        .then((result) => {
          const resource = result.resources[0];
          if (resource && !controller.signal.aborted) {
            setPreparedResources((current) => ({ ...current, [file.id]: resource }));
            onPreparedFile?.(file.id, resource);
          }
        })
        .catch((error: unknown) => {
          if (controller.signal.aborted) return;
          if (error instanceof LostFileError && onLostFile) {
            onLostFile(file.id, error.message);
            return;
          }
          setAttachmentFailures((current) => ({
            ...current,
            [file.id]: {
              filename: file.filename,
              message: composerFailureReason(error, t`The upload failed.`),
            },
          }));
        })
        .finally(() => {
          preparingAttachmentIds.current.delete(file.id);
          if (preparationControllers.current.get(file.id) === controller) {
            preparationControllers.current.delete(file.id);
          }
        });
    }
  }, [
    attachments.files,
    onLostFile,
    onPrepareFiles,
    onPreparedFile,
    preparedResources,
    attachmentFailures,
  ]);

  const retryFile = (file: { id: string }) => {
    setAttachmentFailures((current) => {
      const next = { ...current };
      delete next[file.id];
      return next;
    });
    setAttachmentProgress((current) => {
      const next = { ...current };
      delete next[file.id];
      return next;
    });
  };

  const removeFile = async (file: (typeof attachments.files)[number]) => {
    if (removingIds.current.has(file.id)) return;
    // Removing the chip that holds focus keeps focus in the composer: on the
    // chip that takes its place, or else the editor.
    const focused = document.activeElement;
    const group =
      focused instanceof HTMLElement
        ? focused.closest<HTMLElement>('[aria-label="Pending attachments"]')
        : null;
    const editor =
      group
        ?.closest('[data-slot="clio-composer"]')
        ?.querySelector<HTMLDivElement>('[contenteditable="true"]') ?? null;
    preparationControllers.current.get(file.id)?.abort();
    preparationControllers.current.delete(file.id);
    const forget = () => {
      const index = attachments.files.findIndex((candidate) => candidate.id === file.id);
      if (group && index >= 0) removalFocus.current = { editor, group, id: file.id, index };
      attachments.remove(file.id);
    };
    if (!preparedResources[file.id]) {
      // Still uploading, or failed: nothing the person must keep track of. The chip
      // leaves now, so its upload can't restart, and the service discards whatever
      // part of it arrived.
      forget();
      onForgetFile?.(file);
      return;
    }
    const setRemovingId = (on: boolean) => {
      if (on) removingIds.current.add(file.id);
      else removingIds.current.delete(file.id);
      setRemoving(new Set(removingIds.current));
    };
    setRemovingId(true);
    try {
      await onDiscardFiles?.([file]);
      forget();
    } catch (error) {
      toast.error(t`Could not remove attachment`, {
        description: composerFailureReason(error, t`The service did not remove it.`),
      });
    } finally {
      setRemovingId(false);
    }
  };

  const preview = attachments.files.find((file) => file.id === previewId);
  const previewItems = useMemo(
    () =>
      attachments.files.map((file) => ({
        id: file.id,
        label: file.filename ?? 'Attachment',
        renderPreview: () => (
          <div className="size-full min-h-0 overflow-auto bg-muted/25 p-4">
            <LocalAttachmentPreview file={file} />
          </div>
        ),
        renderThumbnail: () => (
          <Attachment className="size-full" data={file}>
            <AttachmentPreview />
          </Attachment>
        ),
      })),
    [attachments.files],
  );

  if (attachments.files.length === 0) return null;

  return (
    <>
      <ScrollArea
        className="h-auto max-h-64 w-full max-w-full rounded-2xl [&_[data-slot=scroll-area-viewport]]:max-h-64"
        type="auto"
      >
        <Attachments
          aria-label={t`Pending attachments`}
          className="w-full min-w-0 flex-wrap items-center justify-start gap-1.5 px-0 pt-0.5 pb-1"
          role="group"
          variant="composer"
        >
          {attachments.files.map((file) => {
            const filename = file.filename ?? 'Attachment';
            const mediaCategory = getMediaCategory(file);
            const visual = mediaCategory === 'image' || mediaCategory === 'video';
            const prepared = preparedResources[file.id];
            const resource =
              resources.find((candidate) => candidate.id === prepared?.id) ?? prepared;
            const stages = resource
              ? resourcePipelineStages(resource)
              : localAttachmentStages(
                  file,
                  attachmentProgress[file.id] ?? uploadProgress,
                  attachmentFailures[file.id] ?? uploadFailure,
                  Boolean(onPrepareFiles),
                );
            const progress = attachmentProgress[file.id] ?? uploadProgress;
            return (
              <AttachmentHoverCard closeDelay={100} key={file.id} openDelay={220}>
                <AttachmentHoverCardTrigger asChild>
                  {!visual ? (
                    <ComposerAttachmentChip
                      name={filename}
                      mediaType={file.mediaType || ''}
                      size={file.file?.size ?? file.kept?.size ?? resource?.declared_size}
                      progress={progress}
                      removing={removing.has(file.id)}
                      stages={stages}
                      onOpen={() => setPreviewId(file.id)}
                      onRemove={() => void removeFile(file)}
                      onRetry={
                        onPrepareFiles && attachmentFailures[file.id]
                          ? () => retryFile(file)
                          : undefined
                      }
                    />
                  ) : (
                    <Attachment
                      aria-busy={removing.has(file.id) || undefined}
                      className={cn(removing.has(file.id) && 'opacity-60')}
                      data={file}
                      onRemove={() => void removeFile(file)}
                    >
                      {removing.has(file.id) ? (
                        <span className="sr-only">{t`Removing`}</span>
                      ) : null}
                      <button
                        aria-label={t`Open ${filename}`}
                        className={cn(
                          'text-left',
                          visual ? 'size-full' : 'flex size-full min-w-0 flex-col overflow-hidden',
                        )}
                        onClick={() => setPreviewId(file.id)}
                        type="button"
                      >
                        <ServiceFileThumbnail file={file} />
                        <AttachmentPreview />
                        <AttachmentInfo className="text-xs" showMediaType />
                        <span className="absolute right-2 bottom-2 shrink-0">
                          <ResourcePipelineSummaryIcon overlay stages={stages} />
                        </span>
                      </button>
                      <AttachmentRemove aria-label={t`Remove ${filename}`} />
                      {onPrepareFiles && attachmentFailures[file.id] ? (
                        <Button
                          variant="secondary"
                          size="icon-sm"
                          className="absolute top-1 left-1"
                          aria-label={t`Retry upload for ${filename}`}
                          onClick={() => retryFile(file)}
                        >
                          <RetryIcon className="size-3.5" />
                        </Button>
                      ) : null}
                    </Attachment>
                  )}
                </AttachmentHoverCardTrigger>
                <AttachmentHoverCardContent className="max-w-72 border bg-popover p-3 shadow-md">
                  <p className="truncate text-sm font-medium">{filename}</p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {file.mediaType || t`Media type pending`}
                  </p>
                  <div className="mt-2">
                    <ResourcePipelineStatusLines stages={stages} />
                  </div>
                </AttachmentHoverCardContent>
              </AttachmentHoverCard>
            );
          })}
        </Attachments>
        <ScrollBar orientation="horizontal" />
      </ScrollArea>
      <Dialog onOpenChange={(open) => !open && setPreviewId(undefined)} open={Boolean(preview)}>
        <DialogContent
          className={cn(
            'grid max-w-none grid-rows-[auto_minmax(0,1fr)] overflow-hidden p-0 sm:max-w-none',
            preview?.mediaType === 'application/pdf'
              ? 'h-[calc(100dvh-var(--app-banner-offset,0px)-2rem)] w-[min(90rem,calc(100vw-1rem))]'
              : 'h-[min(46rem,calc(100dvh-var(--app-banner-offset,0px)-2rem))] w-[min(64rem,calc(100vw-2rem))]',
          )}
        >
          <DialogHeader className="border-b px-5 py-4">
            <DialogTitle className="truncate">
              {preview?.filename ?? t`Attachment preview`}
            </DialogTitle>
            <DialogDescription>{preview?.mediaType || t`Detected after upload`}</DialogDescription>
          </DialogHeader>
          {preview ? (
            <AttachmentPreviewCarousel
              className="min-h-0 p-3"
              items={previewItems}
              onValueChange={setPreviewId}
              value={preview.id}
            />
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}

function localAttachmentStages(
  file: FileUIPart,
  uploadProgress?: ResourceUploadProgress,
  uploadFailure?: ResourceUploadFailure,
  preparing = false,
): ResourcePipelineStages {
  if (uploadFailure && uploadFailure.filename === file.filename) {
    // Without this a rejected upload keeps reading as a healthy "Ready locally"
    // attachment, which is the opposite of what happened.
    return summarizeResourcePipelineStages(
      { detail: uploadFailure.message, kind: 'failed', label: t`Failed`, name: 'Upload' },
      { kind: 'waiting', label: t`Waiting for upload`, name: 'Conversion' },
    );
  }
  const progress = uploadProgress?.filename === file.filename ? uploadProgress : undefined;
  const upload =
    progress && progress.loaded < progress.total
      ? {
          detail:
            progress.total > 0
              ? `${Math.round((progress.loaded / progress.total) * 100)}%`
              : undefined,
          kind: 'active' as const,
          label: t`In progress`,
          name: 'Upload' as const,
        }
      : {
          kind: preparing ? ('active' as const) : ('complete' as const),
          label: progress ? t`Complete` : preparing ? t`Starting` : t`Ready locally`,
          name: 'Upload' as const,
        };
  const conversion = {
    kind: 'waiting' as const,
    label: t`Waiting for upload`,
    name: 'Conversion' as const,
  };
  return summarizeResourcePipelineStages(upload, conversion);
}

/** Reads a picture the service holds, which its chip then shows. */
function ServiceFileThumbnail({ file }: { file: UploadableFilePart }) {
  useServiceFile(file);
  return null;
}

function LocalAttachmentPreview({ file }: { file: UploadableFilePart }) {
  const reading = useServiceFile(file);
  if (reading) return <p className="p-4 text-sm text-muted-foreground">{reading}</p>;
  if (file.mediaType?.startsWith('image/')) {
    return (
      <img
        alt={file.filename ?? t`Attachment preview`}
        className="size-full rounded-lg object-contain"
        src={file.url}
      />
    );
  }
  if (file.mediaType?.startsWith('video/')) {
    return <video className="size-full rounded-lg object-contain" controls src={file.url} />;
  }
  if (file.mediaType?.startsWith('audio/')) {
    return <audio className="w-full" controls src={file.url} />;
  }
  if (file.mediaType === 'application/pdf') {
    return <LocalPdfPreview file={file} />;
  }
  if (
    file.mediaType?.startsWith('text/') ||
    /\.(md|mdx|py|js|jsx|ts|tsx|json|ya?ml|toml|csv|log)$/i.test(file.filename ?? '')
  ) {
    return <LocalTextPreview file={file} />;
  }
  return (
    <div className="grid h-full min-h-64 place-items-center text-center text-sm text-muted-foreground">
      <div>
        <p className="font-medium text-foreground">{t`Preview unavailable`}</p>
        <p>{t`This file will be preserved and inspected by the workspace after upload.`}</p>
      </div>
    </div>
  );
}

function LocalTextPreview({ file }: { file: UploadableFilePart }) {
  const [text, setText] = useState<string>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    const controller = new AbortController();
    void readAttachmentBytes(file, controller.signal)
      .then((blob) => {
        if (blob.size > MAX_TEXT_PREVIEW_BYTES) {
          throw new Error('Preview unavailable for text files larger than 1 MB.');
        }
        return blob.text();
      })
      .then(setText)
      .catch((cause: unknown) => {
        if (cause instanceof Error && cause.name === 'AbortError') return;
        setError(cause instanceof Error ? cause.message : t`The text file could not be read.`);
      });
    return () => controller.abort();
    // Re-reads only when the attachment identity itself changes; `file` is a
    // fresh object every render (it flows straight from React state), so
    // depending on it directly would re-fetch on every unrelated re-render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file.url, file.file]);

  if (error) {
    return <p className="p-4 text-sm text-destructive">{error}</p>;
  }
  if (text === undefined) {
    return <p className="p-4 text-sm text-muted-foreground">{t`Loading preview…`}</p>;
  }
  return (
    <pre className="min-h-full whitespace-pre-wrap rounded-lg border bg-background p-4 font-mono text-xs leading-relaxed text-foreground">
      {text}
    </pre>
  );
}

function LocalPdfPreview({ file }: { file: UploadableFilePart }) {
  const [bytes, setBytes] = useState<Uint8Array>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    const controller = new AbortController();
    void readAttachmentBytes(file, controller.signal)
      .then((blob) => blob.arrayBuffer())
      .then((buffer) => setBytes(new Uint8Array(buffer)))
      .catch((cause: unknown) => {
        if (cause instanceof Error && cause.name === 'AbortError') return;
        setError(cause instanceof Error ? cause.message : t`The PDF could not be read.`);
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file.url, file.file]);

  return (
    <ClioPdfPreview bytes={bytes} error={error} fit="page" name={file.filename ?? t`Attachment`} />
  );
}
