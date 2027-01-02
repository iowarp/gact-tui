import { subagentOpenTarget } from './subagent-navigation';
import { useContext, useId } from 'react';
import { Link, useInRouterContext } from 'react-router-dom';
import type { ToolPresentationBlock } from '@clio/core/v3';
import { PresentationNavigation } from './presentation-navigation';
import { Button } from '@clio/view-kit/react/button';
import { ExternalLink } from '@clio/view-kit/a2ui/external-link';
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@clio/view-kit/react/tooltip';
import { cn } from '@clio/view-kit/react/cn';
import { humanizePlanFilename } from '@/lib/dashboard-presentation';
import { a2uiSurfaceDomId } from './a2ui-presentation';
import { ConnectedDataSetupLink } from './connected-data-setup-link';
import { ArtifactImagePreview } from './artifact-image-preview';
import { showTaskInWork } from './work-task-focus';
import { CircleAlertIcon, ExternalLinkIcon, FileTextIcon, PanelRightIcon } from 'lucide-react';
import { t } from '@lingui/core/macro';

/** Resolve declared result links through the conversation's existing workbench. */
export function PresentationLink({
  block,
  compact = false,
  iconOnly = false,
  hideExcerpt = false,
  className: extraClassName,
}: {
  block: ToolPresentationBlock;
  compact?: boolean;
  iconOnly?: boolean;
  /** Suppress inline excerpt rendering when the caller already renders paged content_ref. */
  hideExcerpt?: boolean;
  /** Restyles the label, e.g. as an activity row's mono argument. */
  className?: string;
}) {
  const navigation = useContext(PresentationNavigation);
  const hasRouter = useInRouterContext();
  const statusId = useId();
  const uri = block.uri ?? '';
  if (block.target === 'connected_data')
    return iconOnly ? null : <ConnectedDataSetupLink block={block} />;
  const actionLabel = block.action_label?.trim() || undefined;
  const normalizedStatus = block.status?.trim().toLowerCase();
  const isFailed =
    block.severity === 'error' || normalizedStatus === 'failed' || normalizedStatus === 'error';
  const rawLabel = block.label || block.text || uri;
  const humanizedPlan =
    !actionLabel && (block.target === 'file' || block.target === 'artifact')
      ? humanizePlanFilename(rawLabel, uri)
      : undefined;
  const label = humanizedPlan ?? rawLabel;
  // A row names an absolute path by its folder and file; the tooltip keeps the whole path.
  // Storage holders (fld_…, res_…, workspace hashes) are ids, not names, so they are skipped.
  const shown = humanizedPlan
    ? humanizedPlan
    : compact && /^(?:[a-z]:[\\/]|\/)/iu.test(label)
      ? label
          .split(/[\\/]/u)
          .filter((part) => part && !/^(?:(?:fld|res)_)?[0-9a-f]{16,}$/iu.test(part))
          .slice(-2)
          .join('/') || label
      : label;
  const filename = !humanizedPlan && compact && block.target === 'file';
  const text = iconOnly ? (
    block.target === 'url' ? (
      <ExternalLinkIcon aria-hidden="true" className="size-3.5" />
    ) : (
      <PanelRightIcon aria-hidden="true" className="size-3.5" />
    )
  ) : compact && (filename || /[\\/]/u.test(shown)) ? (
    <CompactPathLabel text={shown} />
  ) : (
    <span className={compact ? 'truncate' : undefined}>{shown}</span>
  );
  const compactActionText =
    !iconOnly && compact && actionLabel ? <span className="truncate">{actionLabel}</span> : text;
  const className = iconOnly
    ? 'size-5 shrink-0 justify-center text-muted-foreground hover:text-foreground'
    : cn(
        'text-sm',
        // Capped by the row's argument slot too, so the label ends in … instead of being cut.
        compact ? 'min-w-0 max-w-[min(42ch,100%)] shrink truncate' : 'break-words',
        extraClassName,
      );
  const detailText =
    !compact &&
    !iconOnly &&
    block.detail?.trim() &&
    block.detail.trim() !== label.trim() &&
    block.detail.trim() !== uri.trim()
      ? block.detail.trim()
      : undefined;
  const excerptText =
    !compact &&
    !iconOnly &&
    !hideExcerpt &&
    block.label?.trim() &&
    block.text?.trim() &&
    block.text.trim() !== block.label.trim() &&
    block.text.trim() !== uri.trim()
      ? block.text
      : undefined;
  const wrapWithExcerpt = (control: React.ReactElement) =>
    excerptText || detailText ? (
      <div className="flex min-w-0 flex-col gap-1" data-slot="presentation-link-block">
        {detailText ? (
          <p className="min-w-0 break-words px-0.5 text-xs text-muted-foreground">{detailText}</p>
        ) : null}
        {excerptText ? (
          <div
            className="min-w-0 overflow-hidden rounded-md border border-border bg-background px-2.5 py-2 font-mono text-xs leading-5"
            data-slot="tool-text-output-frame"
          >
            <pre className="max-h-48 overflow-auto whitespace-pre-wrap [overflow-wrap:anywhere]">
              {excerptText}
            </pre>
          </div>
        ) : null}
        {control}
      </div>
    ) : (
      control
    );
  const showActionStatus = Boolean(
    actionLabel && label.trim() && label.trim() !== actionLabel.trim(),
  );
  const renderActionRow = (control: React.ReactElement) => (
    <div
      className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-md border border-border bg-muted/40 px-2.5 py-1.5"
      data-slot="presentation-link-action"
    >
      {showActionStatus ? (
        <span id={statusId} className="min-w-0 break-words text-sm text-muted-foreground">
          {label}
        </span>
      ) : null}
      {control}
    </div>
  );
  const iconOnlyLabel = actionLabel ?? t`Open ${label}`;
  const withTooltip = (element: React.ReactElement) =>
    compact ? (
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger asChild>{element}</TooltipTrigger>
          <TooltipContent className="max-w-sm text-sm">
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {iconOnly ? iconOnlyLabel : block.target === 'surface' ? label : uri || label}
            </span>
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    ) : (
      element
    );
  const isAbsoluteFilePath = /^(?:[a-z]:[\\/]|\/)/iu.test(uri);
  const isOpenableFileUri =
    isAbsoluteFilePath ||
    (block.target === 'file' && Boolean(uri.trim()) && !/^[a-z][a-z0-9+.-]*:/iu.test(uri));
  const artifact = navigation?.artifacts[uri];
  const resource = navigation?.resources?.[uri];
  const child = Object.values(navigation?.subagents ?? {}).find(
    (run) => run.child_session_id === uri,
  );
  let open: ((event: { shiftKey: boolean }) => void) | undefined;
  // A problem at a line of a file is opened to be mended; a failed thing has nothing to open.
  if (!isFailed || (block.target === 'file' && block.line !== undefined)) {
    if (block.target === 'artifact' && artifact && navigation?.onOpenArtifact)
      open = () => navigation.onOpenArtifact?.(artifact);
    else if (block.target === 'resource' && resource && navigation?.onOpenResource)
      open = () => navigation.onOpenResource?.(resource);
    else if (block.target === 'session' && child && navigation?.onOpenSubagent)
      open = (event) => navigation.onOpenSubagent?.(child, subagentOpenTarget(event));
    else if (
      block.target === 'session' &&
      uri &&
      navigation?.onOpenSession &&
      navigation.sessionAvailable?.(uri)
    )
      open = () => navigation.onOpenSession?.(uri);
    else if (block.target === 'work' && navigation?.onOpenWork) open = navigation.onOpenWork;
    else if (block.target === 'task' && uri && navigation?.onOpenTasks) {
      // The background tasks open at the row of the task the link names.
      const openTasks = navigation.onOpenTasks;
      open = () => showTaskInWork(uri, openTasks);
    } else if (block.target === 'surface' && navigation?.surfaces?.[uri])
      open = () => {
        const surface = document.getElementById(a2uiSurfaceDomId(uri));
        surface?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        surface?.focus({ preventScroll: true });
      };
    else if (
      (block.target === 'file' || block.target === 'resource' || block.target === 'artifact') &&
      isOpenableFileUri &&
      block.line !== undefined &&
      navigation?.onOpenFileReference
    )
      // A link that names a line (a read range, a search hit) opens the file there.
      open = () => navigation.onOpenFileReference?.(uri, { line: block.line });
    else if (
      (block.target === 'file' || block.target === 'resource' || block.target === 'artifact') &&
      isOpenableFileUri &&
      navigation?.onOpenFile
    )
      open = () => navigation.onOpenFile?.(uri);
  }
  if (
    block.target === 'artifact' &&
    artifact &&
    /^image\//u.test(block.media_type ?? '') &&
    !iconOnly
  )
    return (
      <span className="flex flex-col items-start gap-1">
        <ArtifactImagePreview
          artifact={artifact}
          mediaType={block.media_type || 'image/png'}
          label={label}
          onOpen={open ? () => open?.({ shiftKey: false }) : undefined}
        />
        <span className={className}>{label}</span>
      </span>
    );
  if (open && !compact && !iconOnly && block.severity === 'error')
    return wrapWithExcerpt(
      <div
        className="flex min-w-0 items-center gap-1.5 rounded-md border border-destructive/40 bg-destructive/5 px-2.5 py-1.5 text-sm text-destructive"
        data-slot="presentation-link-status"
        role="alert"
      >
        <CircleAlertIcon aria-hidden="true" className="size-3.5 shrink-0" />
        <Button
          variant="link"
          className="h-auto min-w-0 shrink justify-start whitespace-normal p-0 text-left text-destructive [overflow-wrap:anywhere]"
          onClick={open}
          data-hint={uri}
        >
          {label}
        </Button>
      </div>,
    );
  if (open) {
    if (actionLabel && !compact && !iconOnly) {
      const ActionIcon =
        block.target === 'file' || block.target === 'resource' || block.target === 'artifact'
          ? FileTextIcon
          : PanelRightIcon;
      return wrapWithExcerpt(
        renderActionRow(
          <Button
            variant="ghost"
            size="sm"
            className={cn(
              'h-auto min-h-7 max-w-full shrink-0 whitespace-normal px-2 py-1 text-left text-accent-foreground hover:bg-accent hover:text-accent-foreground',
              extraClassName,
            )}
            onClick={open}
            aria-describedby={showActionStatus ? statusId : undefined}
            data-hint={block.target === 'surface' ? label : uri}
          >
            <ActionIcon aria-hidden="true" data-icon="inline-start" />
            {actionLabel}
          </Button>,
        ),
      );
    }
    return wrapWithExcerpt(
      withTooltip(
        <Button
          variant="link"
          className={cn(
            'h-auto justify-start p-0 text-left',
            className,
            !compact && 'whitespace-normal',
          )}
          onClick={open}
          aria-label={iconOnly ? iconOnlyLabel : (actionLabel ?? label)}
          data-hint={iconOnly ? iconOnlyLabel : block.target === 'surface' ? label : uri}
        >
          {compactActionText}
        </Button>,
      ),
    );
  }
  if (!isFailed && block.target === 'url' && /^https?:\/\//iu.test(uri)) {
    if (actionLabel && !compact && !iconOnly)
      return wrapWithExcerpt(
        renderActionRow(
          <ExternalLink
            className={cn(
              'inline-flex max-w-full shrink-0 items-center gap-1.5 text-sm font-medium underline [overflow-wrap:anywhere]',
              extraClassName,
            )}
            href={uri}
            aria-describedby={showActionStatus ? statusId : undefined}
          >
            {actionLabel}
          </ExternalLink>,
        ),
      );
    return wrapWithExcerpt(
      withTooltip(
        <ExternalLink
          className={cn('underline', className)}
          href={uri}
          aria-label={iconOnly ? iconOnlyLabel : undefined}
        >
          {compactActionText}
        </ExternalLink>,
      ),
    );
  }
  // Offline reviews have no live session router. Retain the recorded label
  // without constructing a live navigation control or crashing the transcript.
  if (!isFailed && block.target === 'session' && uri && hasRouter) {
    if (actionLabel && !compact && !iconOnly)
      return wrapWithExcerpt(
        renderActionRow(
          <Link
            className={cn(
              'inline-flex max-w-full shrink-0 items-center gap-1.5 text-sm font-medium underline [overflow-wrap:anywhere]',
              extraClassName,
            )}
            relative="path"
            aria-describedby={showActionStatus ? statusId : undefined}
            to={`../${encodeURIComponent(uri)}`}
          >
            {actionLabel}
          </Link>,
        ),
      );
    return wrapWithExcerpt(
      withTooltip(
        <Link
          className={cn('underline', className)}
          relative="path"
          aria-label={iconOnly ? iconOnlyLabel : undefined}
          to={`../${encodeURIComponent(uri)}`}
        >
          {compactActionText}
        </Link>,
      ),
    );
  }
  if (!isFailed && block.target === 'memory' && uri && hasRouter) {
    if (actionLabel && !compact && !iconOnly)
      return wrapWithExcerpt(
        renderActionRow(
          <Link
            className={cn(
              'inline-flex max-w-full shrink-0 items-center gap-1.5 text-sm font-medium underline [overflow-wrap:anywhere]',
              extraClassName,
            )}
            aria-describedby={showActionStatus ? statusId : undefined}
            to={`/settings/memory?${memoryLinkParams(uri)}`}
          >
            {actionLabel}
          </Link>,
        ),
      );
    return wrapWithExcerpt(
      withTooltip(
        <Link
          className={cn('underline', className)}
          aria-label={iconOnly ? (actionLabel ?? t`Open ${label} in memory`) : undefined}
          to={`/settings/memory?${memoryLinkParams(uri)}`}
        >
          {compactActionText}
        </Link>,
      ),
    );
  }
  if (iconOnly) return null;
  if (!compact && block.severity === 'error')
    return wrapWithExcerpt(
      <div
        className="flex min-w-0 items-center gap-1.5 rounded-md border border-destructive/40 bg-destructive/5 px-2.5 py-1.5 text-sm text-destructive"
        data-slot="presentation-link-status"
        role="alert"
      >
        <CircleAlertIcon aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="min-w-0 break-words">{label}</span>
      </div>,
    );
  return wrapWithExcerpt(
    withTooltip(
      <span className={className} tabIndex={compact ? 0 : undefined}>
        {text}
      </span>,
    ),
  );
}

/**
 * A path in a narrow row: its folder gives way first, then the name's end, and the
 * extension stays, so the name is never cut to a one-letter stub.
 */
function CompactPathLabel({ text }: { text: string }) {
  const slash = Math.max(text.lastIndexOf('/'), text.lastIndexOf('\\'));
  const folder = slash > 0 ? text.slice(0, slash + 1) : '';
  const leaf = text.slice(slash + 1);
  const dot = leaf.lastIndexOf('.');
  const extension = dot > 0 && leaf.length - dot <= 8 ? leaf.slice(dot) : '';
  const stem = extension ? leaf.slice(0, dot) : leaf;
  return (
    <span className="flex min-w-0" data-long-label={leaf.length > 11 ? '' : undefined}>
      {folder ? <span className="min-w-0 shrink-[1000] truncate">{folder}</span> : null}
      <span className="min-w-0 truncate">{stem}</span>
      {extension ? <span className="shrink-0">{extension}</span> : null}
    </span>
  );
}

/** ``<document>#<fact id>`` opens the memory page on that fact; a bare name on the document. */
function memoryLinkParams(uri: string): URLSearchParams {
  if (uri.startsWith('scope:')) return new URLSearchParams({ scope: uri.slice(6) });
  const [doc = uri, fact] = uri.split('#', 2);
  return new URLSearchParams(fact ? { doc, fact } : { doc });
}
