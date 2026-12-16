import { queryKeys } from '@/lib/query-keys';
import { isTextMediaType } from '@/lib/media-types';
import {
  artifactEvidenceLabel,
  isDocumentPreview,
  latestResponseArtifacts,
} from '@/lib/artifact-presentation';
import type { Artifact as ArtifactEntity } from '@clio/core/v3';
import { useQuery } from '@tanstack/react-query';
import { DownloadIcon, GitBranchIcon, TriangleAlertIcon } from 'lucide-react';
import { useContext, useMemo, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { toast } from 'sonner';
import {
  Artifact,
  ArtifactContent,
  ArtifactDescription,
  ArtifactHeader,
  ArtifactTitle,
} from '@/components/ai-elements/artifact';
import {
  Attachment,
  AttachmentInfo,
  AttachmentPreview,
  Attachments,
  type AttachmentData,
} from '@/components/ai-elements/attachments';
import { MessageResponse } from '@/components/ai-elements/message';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { useRepository } from '@/hooks/use-repository';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useObjectUrl } from '@/hooks/use-object-url';
import { formatBytes } from '@/lib/format';
import { fileFormatLabel } from '@/lib/media-types';
import { artifactDisplayName, isDashboardArtifact } from '@/lib/dashboard-presentation';
import { useCompactRelativeTime } from '@/lib/relative-time';
import { isScientificDocument, paperLabels } from '@/lib/scientific-document';
import {
  IMMUTABLE_QUERY,
  INLINE_PREVIEW_MAX_BYTES,
  TEXT_PREVIEW_MAX_BYTES,
  TEXT_PREVIEW_RENDER_CHARS,
} from '@/lib/runtime-limits';
import { cn } from '@/lib/utils';
import { describeReferenceError } from '@/lib/a2ui/reference-failure';
import {
  isMissingArtifactPayload,
  uniqueWorkspaceArtifactFile,
  verifyArtifactRecovery,
} from './artifact-custody';
import { downloadBytes } from './surface-export';
import { isStreamArtifact } from './stream-artifact';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { ArtifactTypeIcon } from './artifact-type-icon';
import { fileRowTint } from '@/lib/file-presentation';
import { PresentationNavigation } from './presentation-navigation';
import { ClioRelativeTime } from './relative-time';
import { tourAnchor } from '@/lib/school/anchors';
import { plural, t, ph } from '@lingui/core/macro';

const MAX_VISIBLE_RESPONSE_CHIPS = 3;

export interface ClioArtifactCardProps {
  artifact: ArtifactEntity;
  className?: string;
  onOpen?: (
    artifact: ArtifactEntity,
    event: MouseEvent<HTMLDivElement> | KeyboardEvent<HTMLDivElement>,
  ) => void;
  preview?: boolean;
  presentation?: 'response' | 'evidence';
  /** Recorded producer identity stays inspectable without a repeated caption below each row. */
  ownerLabel?: string;
}

export interface ClioArtifactAttachmentsProps {
  artifacts: readonly ArtifactEntity[];
  className?: string;
  onOpen?: (
    artifact: ArtifactEntity,
    event: MouseEvent<HTMLDivElement> | KeyboardEvent<HTMLDivElement>,
  ) => void;
  /** Opens the workbench Artifacts list filtered to this reply's files. */
  onOpenMore?: (artifacts: readonly ArtifactEntity[]) => void;
}

/**
 * Assistant reply footer file row (Direction B): one compact horizontal row of
 * 30 px chips with at most one inline image thumbnail, hover tooltip for
 * version/age/size + download, and "+N more" opening Files filtered to this reply.
 */
export function ClioArtifactAttachments({
  artifacts,
  className,
  onOpen,
  onOpenMore,
}: ClioArtifactAttachmentsProps) {
  const navigation = useContext(PresentationNavigation);
  const deliverables = latestResponseArtifacts(artifacts);
  if (!deliverables.length) return null;

  const visible = deliverables.slice(0, MAX_VISIBLE_RESPONSE_CHIPS);
  const hiddenCount = deliverables.length - visible.length;
  const firstImageId = visible.find(isImageArtifact)?.id;
  const handleOpenMore = onOpenMore ?? navigation?.onOpenReplyArtifacts;

  return (
    <TooltipProvider delayDuration={300}>
      <div
        aria-label={plural(deliverables.length, { one: 'File', other: '# files' })}
        className={cn('flex w-full min-w-0 flex-wrap items-center gap-1.5 py-1', className)}
        data-slot="reply-artifact-chips"
        role="group"
      >
        {visible.map((artifact) => (
          <ClioArtifactChip
            artifact={artifact}
            key={artifact.id}
            onOpen={onOpen}
            showThumbnail={artifact.id === firstImageId}
          />
        ))}
        {hiddenCount > 0 ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <button
                aria-label={plural(deliverables.length, {
                  one: 'Show # file from this reply',
                  other: 'Show all # files from this reply',
                })}
                className="inline-flex h-[30px] shrink-0 cursor-pointer items-center rounded-[7px] border border-dashed border-border bg-transparent px-2.5 text-xs font-medium leading-[1.35] text-muted-foreground outline-none transition-colors hover:border-primary/50 hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                data-slot="reply-artifact-more"
                onClick={(event) => {
                  if (handleOpenMore) {
                    handleOpenMore(deliverables);
                    return;
                  }
                  const firstHidden = deliverables[MAX_VISIBLE_RESPONSE_CHIPS];
                  if (firstHidden && onOpen) {
                    onOpen(firstHidden, event as unknown as MouseEvent<HTMLDivElement>);
                  }
                }}
                type="button"
              >
                {t`+${ph({ count: hiddenCount })} more`}
              </button>
            </TooltipTrigger>
            <TooltipContent>
              {plural(deliverables.length, {
                one: 'Show # file from this reply in the side panel',
                other: 'Show all # files from this reply in the side panel',
              })}
            </TooltipContent>
          </Tooltip>
        ) : null}
      </div>
    </TooltipProvider>
  );
}

/** One compact 30 px file chip for the assistant reply footer. */
function ClioArtifactChip({
  artifact,
  className,
  onOpen,
  showThumbnail = false,
}: {
  artifact: ArtifactEntity;
  className?: string;
  onOpen?: ClioArtifactCardProps['onOpen'];
  showThumbnail?: boolean;
}) {
  const repository = useRepository();
  const navigation = useContext(PresentationNavigation);
  const { settings } = useConnectionSettings();
  const [downloading, setDownloading] = useState(false);
  const displayName = artifactDisplayName(artifact);
  const image = isImageArtifact(artifact);
  const exportHref = showThumbnail && image ? navigation?.artifactHref?.(artifact) : undefined;
  const withinBudget =
    artifact.size === undefined || artifact.size <= INLINE_PREVIEW_MAX_BYTES;
  const imageBytes = useQuery({
    queryKey: queryKeys.key(
      'artifact-card-image',
      settings.endpoint,
      artifact.id,
      artifact.fetch_path,
    ),
    queryFn: async ({ signal }) => {
      try {
        return await repository.readArtifactBytesFor(artifact, signal);
      } catch (error) {
        if (!isMissingArtifactPayload(error) || !artifact.workspace_id) throw error;
        const { entries } = await repository.workspaceFiles(artifact.workspace_id, signal, {
          excludeServiceStorage: true,
        });
        const fallback = uniqueWorkspaceArtifactFile(artifact, artifact.workspace_id, entries);
        if (!fallback) throw error;
        const bytes = await repository.readWorkspaceFileBytes(
          artifact.workspace_id,
          fallback.path,
          signal,
        );
        await verifyArtifactRecovery(artifact, bytes, fallback.path);
        return bytes;
      }
    },
    enabled: showThumbnail && image && withinBudget && !exportHref,
    ...IMMUTABLE_QUERY,
  });
  const objectUrl = useObjectUrl(
    showThumbnail ? imageBytes.data : undefined,
    artifact.media_type || imageMediaType(artifact.name),
  );
  const thumbnailUrl = showThumbnail ? (exportHref ?? objectUrl) : undefined;

  const createdTime = useMemo(() => {
    if (!artifact.created_at) return undefined;
    const parsed = new Date(artifact.created_at);
    return Number.isNaN(parsed.getTime()) ? undefined : parsed;
  }, [artifact.created_at]);
  const relativeAge = useCompactRelativeTime(createdTime);

  const metaParts = [
    artifact.version !== undefined ? `v${artifact.version}` : undefined,
    relativeAge || undefined,
    artifact.size !== undefined ? formatBytes(artifact.size) : undefined,
  ].filter(Boolean);
  const formatLabel = isDashboardArtifact(artifact)
    ? t`Dashboard`
    : isStreamArtifact(artifact)
      ? t`Stream`
      : fileFormatLabel(artifact.name, artifact.media_type);
  const tooltipMeta = metaParts.length ? metaParts.join(', ') : formatLabel;

  const downloadOriginal = async (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    if (downloading) return;
    setDownloading(true);
    try {
      const bytes = await repository.readArtifactBytesFor(artifact);
      downloadBytes(bytes, artifact.media_type || 'application/octet-stream', artifact.name);
    } catch (error) {
      toast.error(t`Could not download artifact`, {
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setDownloading(false);
    }
  };

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <div
          {...tourAnchor('artifact-card')}
          className={cn(
            'group/chip relative inline-flex h-[30px] max-w-[240px] min-w-0 items-center gap-1.5 rounded-[7px] border border-border bg-card text-xs text-foreground transition-[background-color,border-color]',
            thumbnailUrl ? 'pl-1 pr-1.5' : 'pl-2 pr-1.5',
            onOpen && 'hover:border-primary/50 hover:bg-hover',
            className,
          )}
          data-slot="reply-artifact-chip"
        >
          {thumbnailUrl ? (
            <img
              alt=""
              aria-hidden="true"
              className="size-5 shrink-0 rounded-[4px] object-cover"
              src={thumbnailUrl}
            />
          ) : (
            <ArtifactTypeIcon artifact={artifact} className="size-3.5 shrink-0" />
          )}
          {onOpen ? (
            <button
              aria-label={t`Open ${displayName}`}
              className="min-w-0 flex-1 truncate text-left font-medium leading-[1.35] text-foreground outline-none after:absolute after:inset-0 after:z-10 after:cursor-pointer after:rounded-[7px] after:content-[''] group-hover/chip:text-primary focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
              onClick={(event) => onOpen(artifact, event as unknown as MouseEvent<HTMLDivElement>)}
              type="button"
            >
              {displayName}
            </button>
          ) : (
            <span className="min-w-0 flex-1 truncate font-medium leading-[1.35] text-foreground">
              {displayName}
            </span>
          )}
          {isStreamArtifact(artifact) ? null : (
            <button
              aria-label={t`Download ${displayName}`}
              className="relative z-20 inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground opacity-0 outline-none transition-[opacity,background-color,color] hover:bg-accent hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring group-hover/chip:opacity-100 group-focus-within/chip:opacity-100 disabled:pointer-events-none disabled:opacity-40"
              disabled={downloading}
              onClick={(event) => void downloadOriginal(event)}
              type="button"
            >
              <DownloadIcon aria-hidden="true" className="size-3" />
            </button>
          )}
        </div>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">
        <div className="flex flex-col gap-0.5">
          <span className="font-medium [overflow-wrap:anywhere]">{displayName}</span>
          <span className="opacity-80">{tooltipMeta}</span>
        </div>
      </TooltipContent>
    </Tooltip>
  );
}

/** Maps a GACT artifact into AI Elements' artifact and attachment presentation. */
export function ClioArtifactCard(props: ClioArtifactCardProps) {
  if (props.presentation === 'response') {
    return (
      <TooltipProvider delayDuration={300}>
        <div className={cn('flex w-full min-w-0 flex-wrap items-center gap-1.5 py-1', props.className)}>
          <ClioArtifactChip
            artifact={props.artifact}
            onOpen={props.onOpen}
            showThumbnail={isImageArtifact(props.artifact)}
          />
        </div>
      </TooltipProvider>
    );
  }
  return !props.presentation && isDocumentPreview(props.artifact) ? null : (
    <ArtifactCardContent {...props} />
  );
}

function ArtifactCardContent({
  artifact,
  className,
  onOpen,
  preview = true,
  presentation,
  ownerLabel,
}: ClioArtifactCardProps) {
  const repository = useRepository();
  const [downloading, setDownloading] = useState(false);
  const displayName = artifactDisplayName(artifact);
  const paper = isScientificDocument(artifact) ? paperLabels(artifact) : undefined;
  const { settings } = useConnectionSettings();
  const image = isImageArtifact(artifact);
  const text = isTextArtifact(artifact);
  const tabular = isTabularArtifact(artifact);
  const withinBudget = artifact.size !== undefined && artifact.size <= INLINE_PREVIEW_MAX_BYTES;
  const textWithinBudget = artifact.size !== undefined && artifact.size <= TEXT_PREVIEW_MAX_BYTES;
  const imageBytes = useQuery({
    queryKey: queryKeys.key(
      'artifact-card-image',
      settings.endpoint,
      artifact.id,
      artifact.fetch_path,
    ),
    queryFn: async ({ signal }) => {
      try {
        return await repository.readArtifactBytesFor(artifact, signal);
      } catch (error) {
        if (!isMissingArtifactPayload(error) || !artifact.workspace_id) throw error;
        const { entries } = await repository.workspaceFiles(artifact.workspace_id, signal, {
          excludeServiceStorage: true,
        });
        const fallback = uniqueWorkspaceArtifactFile(artifact, artifact.workspace_id, entries);
        if (!fallback) throw error;
        const bytes = await repository.readWorkspaceFileBytes(
          artifact.workspace_id,
          fallback.path,
          signal,
        );
        await verifyArtifactRecovery(artifact, bytes, fallback.path);
        return bytes;
      }
    },
    enabled: preview && image && withinBudget,
    ...IMMUTABLE_QUERY,
  });
  const imageUrl = useObjectUrl(
    imageBytes.data,
    artifact.media_type || imageMediaType(artifact.name),
  );
  const textPreview = useQuery({
    queryKey: queryKeys.key(
      'artifact-card-text',
      settings.endpoint,
      artifact.id,
      artifact.fetch_path,
    ),
    queryFn: async ({ signal }) => {
      try {
        return await repository.readArtifactTextFor(artifact, signal);
      } catch (error) {
        if (!isMissingArtifactPayload(error) || !artifact.workspace_id) throw error;
        const { entries } = await repository.workspaceFiles(artifact.workspace_id, signal, {
          excludeServiceStorage: true,
        });
        const fallback = uniqueWorkspaceArtifactFile(artifact, artifact.workspace_id, entries);
        if (!fallback) throw error;
        const bytes = await repository.readWorkspaceFileBytes(
          artifact.workspace_id,
          fallback.path,
          signal,
        );
        await verifyArtifactRecovery(artifact, bytes, fallback.path);
        return new TextDecoder('utf-8', { ignoreBOM: true, fatal: true }).decode(bytes);
      }
    },
    enabled: preview && text && !tabular && textWithinBudget,
    ...IMMUTABLE_QUERY,
  });
  const attachment: AttachmentData = {
    type: 'file',
    id: artifact.id,
    filename: artifact.name,
    mediaType: artifact.media_type,
    url: imageUrl ?? '',
  };
  const contentError = imageBytes.error ?? textPreview.error;
  // A missing payload keeps the custody wording; any other failure (a remote
  // service refusing the token, an unreachable host) names its real reason.
  const contentFailure =
    contentError && !isMissingArtifactPayload(contentError)
      ? describeReferenceError(contentError)
      : undefined;

  // G0 (`clio.artifact.v1`: "download; open" — "open" is the existing
  // `onOpen` click). Fetched on demand, independent of the preview query
  // above (which is gated to images within the inline preview budget) — a
  // download must reach the artifact regardless of size or media type.
  const downloadOriginal = async () => {
    if (downloading) return;
    setDownloading(true);
    try {
      const bytes = await repository.readArtifactBytesFor(artifact);
      downloadBytes(bytes, artifact.media_type || 'application/octet-stream', artifact.name);
    } catch (error) {
      toast.error(t`Could not download artifact`, {
        description: error instanceof Error ? error.message : String(error),
      });
    } finally {
      setDownloading(false);
    }
  };

  return (
    <Artifact
      className={cn(
        'group/artifact group relative isolate',
        fileRowTint(artifact.name, artifact.media_type),
        onOpen &&
          'transition-[background-color,border-color] hover:border-primary/50 hover:bg-accent/60',
        presentation === 'evidence' &&
          'rounded-md border-transparent bg-transparent shadow-none hover:border-transparent',
        className,
      )}
    >
      <ArtifactHeader
        className={cn(
          'gap-2.5 px-3 py-2',
          onOpen && 'group-hover/artifact:bg-accent/60',
          presentation === 'evidence' && 'border-0 bg-transparent px-2',
        )}
      >
        <span
          className={cn(
            'grid size-10 shrink-0 place-items-center',
            presentation === 'evidence' && 'size-6',
          )}
        >
          <ArtifactTypeIcon
            artifact={artifact}
            badge
            className={presentation === 'evidence' ? 'size-6' : 'size-9'}
          />
        </span>
        <div className="min-w-0 flex-1">
          {onOpen ? (
            // Stretch a native button's hit area across the card. Toolbar
            // controls and preview links sit above it as independent siblings,
            // so the whole card opens without nesting interactive controls.
            <button
              aria-label={t`Open ${displayName}`}
              className="block w-full truncate text-left text-sm font-medium text-foreground outline-none after:absolute after:inset-0 after:z-10 after:cursor-pointer after:rounded-lg after:content-[''] group-hover/artifact:text-primary focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
              onClick={(event) => onOpen(artifact, event as unknown as MouseEvent<HTMLDivElement>)}
              type="button"
            >
              {displayName}
            </button>
          ) : (
            <ArtifactTitle className="truncate text-foreground">{displayName}</ArtifactTitle>
          )}
          <ArtifactDescription
            className="block truncate text-xs [&>*+*]:ml-2"
            data-hint={artifact.media_type || t`Media type unavailable`}
          >
            {paper ? (
              // A paper reads as what it is: "Paper", "IEEE conference", "4 pages".
              <>
                <span>{paper.type}</span>
                {paper.venue ? <span>{paper.venue}</span> : null}
                {paper.pages ? <span>{paper.pages}</span> : null}
              </>
            ) : (
              <>
                <span>
                  {isDashboardArtifact(artifact)
                    ? t`Dashboard`
                    : isStreamArtifact(artifact)
                      ? t`Stream`
                      : fileFormatLabel(artifact.name, artifact.media_type)}
                </span>
                {artifact.size === undefined ? null : <span>{formatBytes(artifact.size)}</span>}
              </>
            )}
            {artifact.version === undefined ? null : <span>v{artifact.version}</span>}
            {artifact.created_at ? (
              <ClioRelativeTime
                timestamp={artifact.created_at}
                label={t`Created`}
                compact
                className="text-xs"
              />
            ) : null}
          </ArtifactDescription>
        </div>
        {presentation === 'evidence' && artifact.session_relation === 'used' ? (
          <Badge className="shrink-0" variant="outline">
            {artifactEvidenceLabel(artifact)}
          </Badge>
        ) : null}
        <div className="relative z-20 shrink-0 text-foreground">
          {ownerLabel ? (
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={t`Provenance for ${displayName}`}
                  data-hint={t`Artifact provenance`}
                >
                  <GitBranchIcon aria-hidden="true" className="size-3.5" />
                </Button>
              </PopoverTrigger>
              <PopoverContent align="end" className="w-72 space-y-2 text-sm">
                <p className="font-medium">{t`Artifact provenance`}</p>
                <p>{t`Generated by ${ownerLabel}`}</p>
                <p className="break-all text-xs text-muted-foreground">{artifact.uri}</p>
              </PopoverContent>
            </Popover>
          ) : null}
          {/* A stream has no original file to download; it is read in its view. */}
          {isStreamArtifact(artifact) ? null : (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t`Download ${displayName}`}
              data-hint={t`Download original file`}
              disabled={downloading}
              onClick={() => void downloadOriginal()}
            >
              <DownloadIcon className="size-4" />
            </Button>
          )}
        </div>
      </ArtifactHeader>
      {preview && !isDashboardArtifact(artifact) ? (
        <ArtifactContent className="p-0 text-foreground [&_a]:relative [&_a]:z-20 [&_button]:relative [&_button]:z-20">
          {textPreview.data ? (
            <div className="relative max-h-44 overflow-hidden border-t bg-muted/15 px-4 py-3">
              {isMarkdownArtifact(artifact) ? (
                <MessageResponse className="text-sm leading-6">
                  {textPreview.data.slice(0, TEXT_PREVIEW_RENDER_CHARS)}
                </MessageResponse>
              ) : (
                <pre className="overflow-hidden whitespace-pre-wrap font-mono text-xs leading-5 text-muted-foreground">
                  {textPreview.data.slice(0, TEXT_PREVIEW_RENDER_CHARS)}
                </pre>
              )}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-card to-transparent"
              />
            </div>
          ) : image || !text ? (
            <Attachments
              className={cn('m-0 w-full', image ? 'block' : 'gap-0')}
              variant={image ? 'grid' : 'list'}
            >
              <Attachment
                className={cn(
                  'border-0 bg-muted/20',
                  image ? 'h-36 w-full rounded-none' : 'rounded-none',
                )}
                data={attachment}
              >
                <AttachmentPreview
                  className={cn(
                    image && 'size-full min-h-36 rounded-none bg-muted/40 [&_img]:object-contain',
                  )}
                />
                {!image ? <AttachmentInfo showMediaType /> : null}
              </Attachment>
            </Attachments>
          ) : null}
          {image && imageBytes.isPending && withinBudget ? (
            <p className="px-4 py-2 text-xs text-muted-foreground">{t`Loading image preview…`}</p>
          ) : null}
          {image && !withinBudget ? (
            <p className="px-4 py-2 text-xs text-muted-foreground">
              {artifact.size === undefined
                ? t`Preview withheld because the service did not report a size for this image.`
                : t`Preview withheld because this image exceeds the ${ph({ size: formatBytes(INLINE_PREVIEW_MAX_BYTES) })} card budget. Open it for the full view.`}
            </p>
          ) : null}
          {text && !tabular && textPreview.isPending && textWithinBudget ? (
            <p className="px-4 py-2 text-xs text-muted-foreground">{t`Loading artifact preview…`}</p>
          ) : null}
          {text && !tabular && !textWithinBudget ? (
            <p className="px-4 py-2 text-xs text-muted-foreground">
              {artifact.size === undefined
                ? t`Preview withheld because the service did not report a size for this artifact.`
                : t`Open this artifact to read the full ${ph({ size: formatBytes(artifact.size) })} result.`}
            </p>
          ) : null}
          {contentError ? (
            <Alert
              className="m-3 w-auto border-warning/35 bg-warning/5"
              data-reason={contentFailure?.code ?? 'not_found'}
            >
              <TriangleAlertIcon aria-hidden="true" />
              <AlertTitle>{t`Saved content unavailable`}</AlertTitle>
              <AlertDescription>
                {contentFailure
                  ? contentFailure.message
                  : t`The service remembers this result, but its saved content is no longer available. Inspect its details for custody and provenance.`}
              </AlertDescription>
            </Alert>
          ) : null}
        </ArtifactContent>
      ) : null}
    </Artifact>
  );
}

function isImageArtifact(artifact: ArtifactEntity) {
  return (
    artifact.media_type.startsWith('image/') ||
    ['png', 'jpg', 'jpeg', 'gif', 'webp', 'avif'].includes(
      artifact.name.split('.').at(-1)?.toLowerCase() ?? '',
    )
  );
}

function isTextArtifact(artifact: ArtifactEntity) {
  return (
    isTextMediaType(artifact.media_type) ||
    ['json', 'md', 'markdown', 'csv', 'txt', 'yaml', 'yml'].includes(
      artifact.name.split('.').at(-1)?.toLowerCase() ?? '',
    )
  );
}

function isMarkdownArtifact(artifact: ArtifactEntity) {
  return (
    ['text/markdown', 'text/x-markdown'].includes(artifact.media_type) ||
    ['md', 'markdown'].includes(artifact.name.split('.').at(-1)?.toLowerCase() ?? '')
  );
}

function isTabularArtifact(artifact: ArtifactEntity) {
  return (
    ['text/csv', 'text/tab-separated-values'].includes(artifact.media_type) ||
    ['csv', 'tsv'].includes(artifact.name.split('.').at(-1)?.toLowerCase() ?? '')
  );
}

function imageMediaType(path: string): string {
  const extension = path.split('.').at(-1)?.toLowerCase();
  if (extension === 'jpg' || extension === 'jpeg') return 'image/jpeg';
  if (extension === 'gif') return 'image/gif';
  if (extension === 'webp') return 'image/webp';
  if (extension === 'avif') return 'image/avif';
  return 'image/png';
}
