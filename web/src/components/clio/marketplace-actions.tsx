import { CopyIcon, DownloadIcon, GitBranchIcon, LinkIcon } from 'lucide-react';
import { toast } from 'sonner';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@clio/view-kit/react/dropdown-menu';
import { ExternalLink } from '@clio/view-kit/a2ui/external-link';
import { AddIcon, DeleteIcon, InfoIcon, MoreIcon, RefreshIcon } from '@clio/view-kit/react/icon-vocabulary';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { t } from '@lingui/core/macro';

/** The same source-management menu for local and installed marketplace rows. */
export function MarketplaceActions({
  name,
  source,
  busy = false,
  checking = false,
  updating = false,
  exportDisabled = false,
  onBackup,
  onExport,
  onAddRemote,
  onDetails,
  onUpdate,
  onCheck,
  onUninstall,
}: {
  name: string;
  source?: string;
  busy?: boolean;
  checking?: boolean;
  updating?: boolean;
  exportDisabled?: boolean;
  onBackup?: () => void;
  onExport?: () => void;
  onAddRemote?: () => void;
  /** Omitted where the details are already open (the marketplace's own pane). */
  onDetails?: () => void;
  onUpdate?: () => void;
  onCheck?: () => void;
  onUninstall?: () => void;
}) {
  const url = repositoryLink(source);
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton icon={<MoreIcon />} label={t`Actions for ${name}`} />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-48">
        {onBackup ? (
          <DropdownMenuItem onSelect={onBackup}>
            <GitBranchIcon aria-hidden="true" /> {t`Back up with GitHub…`}
          </DropdownMenuItem>
        ) : null}
        {onExport ? (
          <DropdownMenuItem disabled={busy || exportDisabled} onSelect={onExport}>
            <DownloadIcon aria-hidden="true" /> {t`Download marketplace ZIP`}
          </DropdownMenuItem>
        ) : null}
        {onAddRemote ? (
          <DropdownMenuItem onSelect={onAddRemote}>
            <AddIcon aria-hidden="true" /> {t`Add remote marketplace…`}
          </DropdownMenuItem>
        ) : null}
        {url ? (
          <DropdownMenuItem asChild>
            <ExternalLink href={url}>
              <LinkIcon aria-hidden="true" /> {t`Open repository`}
            </ExternalLink>
          </DropdownMenuItem>
        ) : null}
        {source ? (
          <DropdownMenuItem
            onSelect={() => {
              void navigator.clipboard.writeText(source).then(
                () => toast.success(t`Source copied`),
                () => toast.error(t`Could not copy source`),
              );
            }}
          >
            <CopyIcon aria-hidden="true" /> {t`Copy source`}
          </DropdownMenuItem>
        ) : null}
        {onDetails ? (
          <DropdownMenuItem onSelect={onDetails}>
            <InfoIcon aria-hidden="true" /> {t`Marketplace details`}
          </DropdownMenuItem>
        ) : null}
        {onUpdate || onCheck ? <DropdownMenuSeparator /> : null}
        {onUpdate ? (
          <DropdownMenuItem disabled={busy} onSelect={onUpdate}>
            <RefreshIcon aria-hidden="true" />{' '}
            {updating ? t`Updating…` : t({ message: 'Update', context: 'verb' })}
          </DropdownMenuItem>
        ) : null}
        {onCheck ? (
          <DropdownMenuItem disabled={checking} onSelect={onCheck}>
            {checking ? t`Checking…` : t`Check plugins`}
          </DropdownMenuItem>
        ) : null}
        {onUninstall ? (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem disabled={busy} onSelect={onUninstall} variant="destructive">
              <DeleteIcon aria-hidden="true" /> {t`Uninstall`}
            </DropdownMenuItem>
          </>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function repositoryLink(source?: string): string | undefined {
  if (!source) return undefined;
  const github = /^(?:github:|git@github\.com:)([\w.-]+\/[\w.-]+)\/?$/u.exec(source);
  if (github) return `https://github.com/${github[1].replace(/\.git$/u, '')}`;
  try {
    const url = new URL(source);
    return ['https:', 'http:'].includes(url.protocol)
      ? url.href.replace(/\.git\/?$/u, '')
      : undefined;
  } catch {
    return undefined;
  }
}
