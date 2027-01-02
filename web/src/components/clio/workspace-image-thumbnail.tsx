import { FileClockIcon, FileXIcon } from 'lucide-react';
import { useContext, useState } from 'react';
import { plural, ph, t } from '@lingui/core/macro';
import { cn } from '@clio/view-kit/react/cn';
import { formatBytes } from '@clio/view-kit/react/format';
import { Dialog, DialogContent, DialogTitle } from '@clio/view-kit/react/dialog';
import { TooltipProvider } from '@clio/view-kit/react/tooltip';
import { NamedTooltip } from '@clio/view-kit/react/icon-button';
import { PresentationNavigation } from './presentation-navigation';
import { useObjectUrl } from '@clio/view-kit/react/use-object-url';
import { fileName } from './resource-media-types';
import { useShownFile, useWorkspaceFileIntegrity } from './use-workspace-file-integrity';
import type { WorkspaceImage } from './image-reach';

/**
 * An image a call viewed, as a 96px-tall thumbnail that opens the workspace viewer. One that is no
 * workspace file (`uri`: a picture in the conversation's scratch folder) opens large, over the page.
 * The box keeps its height while the bytes load or when the file is gone, so the
 * transcript never moves under it.
 */
export function WorkspaceImageThumbnail({
  image,
  tall = false,
  workspaceId: providedWorkspaceId,
}: {
  image: WorkspaceImage;
  /** Give a page's picture the height its text needs to be made out. */
  tall?: boolean;
  workspaceId?: string;
}) {
  const navigation = useContext(PresentationNavigation);
  const workspaceId = providedWorkspaceId || navigation?.workspaceId || '';
  const name = image.label || fileName(image.path);
  const [large, setLarge] = useState(false);
  const inWorkspace = useWorkspaceFileIntegrity({
    workspaceId: image.uri ? '' : workspaceId,
    path: image.path,
    expectedSha256: image.sha256,
  });
  const kept = useShownFile(image.uri);
  const { status, bytes } = image.uri ? kept : inWorkspace;
  const url = useObjectUrl(status === 'missing' ? undefined : bytes, image.mediaType);
  const open = image.uri ? () => setLarge(true) : navigation?.onOpenFile;
  const missing = status === 'missing';
  const unavailable = missing || (!workspaceId && !url);
  return (
    <figure className="flex w-max max-w-[200px] min-w-0 flex-col gap-1" data-slot="image-thumbnail">
      <button
        type="button"
        aria-label={t`Open ${name}`}
        disabled={!open || unavailable}
        data-hint={
          image.uri
            ? image.path
            : t`${ph({ path: image.path })}
Open in the workbench`
        }
        onClick={(event) => {
          event.stopPropagation();
          open?.(image.path);
        }}
        className={cn(
          'grid min-w-24 max-w-[200px] grid-rows-[minmax(0,1fr)] place-items-center overflow-hidden rounded-md border border-border bg-muted/40 outline-none focus-visible:ring-2 focus-visible:ring-ring enabled:cursor-zoom-in enabled:hover:border-foreground/30',
          tall ? 'h-64' : 'h-24',
          !url && 'w-24',
        )}
      >
        {unavailable ? (
          <span className="flex flex-col items-center gap-1 px-2 text-center text-meta text-muted-foreground">
            <FileXIcon aria-hidden="true" className="size-4" />
            {missing && !image.uri ? t`No longer in the workspace` : t`No preview`}
          </span>
        ) : url ? (
          <img alt={name} src={url} className="max-h-full w-auto max-w-[200px] object-contain" />
        ) : (
          <span
            aria-label={t`Loading ${name}`}
            role="status"
            className="size-full bg-muted motion-safe:animate-pulse"
          />
        )}
      </button>
      <figcaption className="flex min-w-0 items-center gap-1 text-meta text-muted-foreground">
        <span className="min-w-0 truncate" data-hint={image.path}>
          {name}
        </span>
        {image.sizeBytes ? (
          <span className="shrink-0 text-faint">{formatBytes(image.sizeBytes)}</span>
        ) : null}
        {status === 'changed' ? (
          <TooltipProvider>
            <NamedTooltip label={t`Changed since the agent viewed it`}>
              <FileClockIcon
                aria-label={t`Changed since the agent viewed it`}
                className="size-3.5 shrink-0 text-warning"
              />
            </NamedTooltip>
          </TooltipProvider>
        ) : null}
      </figcaption>
      {image.uri && url ? (
        <Dialog open={large} onOpenChange={setLarge}>
          <DialogContent className="grid max-h-[90vh] w-max max-w-[92vw] gap-3 overflow-auto sm:max-w-[92vw]">
            <DialogTitle className="pr-8 text-sm font-medium break-all">{name}</DialogTitle>
            <img alt={name} src={url} className="max-h-[78vh] w-auto max-w-full object-contain" />
          </DialogContent>
        </Dialog>
      ) : null}
    </figure>
  );
}

/** Several viewed images side by side, wrapping onto more lines when narrow. */
export function WorkspaceImageStrip({
  images,
  tall,
  workspaceId,
}: {
  images: readonly WorkspaceImage[];
  tall?: boolean;
  workspaceId?: string;
}) {
  return (
    <ul
      aria-label={plural(images.length, { one: '# image', other: '# images' })}
      className="flex flex-wrap gap-2"
    >
      {images.map((image, index) => (
        <li key={`${image.path}-${index}`} className="min-w-0">
          <WorkspaceImageThumbnail image={image} tall={tall} workspaceId={workspaceId} />
        </li>
      ))}
    </ul>
  );
}
