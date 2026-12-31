import { isA2uiLoopbackLink, type Artifact } from '@clio/core/v3';
import { AppWindowIcon, ExternalLinkIcon, GlobeIcon } from 'lucide-react';
import type { MouseEvent } from 'react';
import { TooltipProvider } from '@clio/view-kit/react/tooltip';
import { useRepository } from '@/hooks/use-repository';
import { latestResponseArtifacts } from '@/lib/artifact-presentation';
import { connectionIsLocal } from '@/lib/connection';
import type { GroundedMessageSource } from '@/lib/grounded-message-sources';
import { openLink } from '@/lib/open-link';
import type { ReplyBrowserTab } from '@/lib/reply-browser-tabs';
import {
  openFileInSharedBrowser,
  openUrlInSharedBrowser,
  revealBrowserPage,
} from '@/lib/shared-browser-open';
import { cn } from '@clio/view-kit/react/cn';
import { useConnectionSettings } from '@/providers/connection-provider';
import { plural, t } from '@lingui/core/macro';
import { ClioArtifactAttachments, type ClioArtifactAttachmentsProps } from './artifact-card';
import { GroundedSourcesList } from './grounded-message-response';
import { ReplyChip } from './reply-chip';

export interface ClioBrowserTabAttachmentsProps {
  tabs: readonly ReplyBrowserTab[];
  sessionId?: string;
  className?: string;
  onOpen?: (tab: ReplyBrowserTab, event: MouseEvent<HTMLButtonElement>) => void;
}

/**
 * Assistant reply footer browser-tab chips: shared 30 px chips for pages and local apps
 * opened during the reply so the person can open or return to them in one click.
 */
export function ClioBrowserTabAttachments({
  tabs,
  sessionId,
  className,
  onOpen,
}: ClioBrowserTabAttachmentsProps) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  if (!tabs.length) return null;

  const localAgent = connectionIsLocal(settings);

  const handleOpen = (tab: ReplyBrowserTab, event: MouseEvent<HTMLButtonElement>) => {
    if (onOpen) {
      onOpen(tab, event);
      return;
    }
    const isHttp = tab.url.startsWith('http://') || tab.url.startsWith('https://');
    if (isHttp && (event.shiftKey || event.ctrlKey || event.metaKey)) {
      openLink(tab.url, {
        newTab: true,
        external: event.shiftKey,
        localAgent,
      });
      return;
    }
    if (!sessionId) {
      if (isHttp) openLink(tab.url, { localAgent });
      return;
    }
    if (tab.livePageId) {
      revealBrowserPage({ pageId: tab.livePageId, sessionId, label: tab.label });
      return;
    }
    if (tab.filePath) {
      openFileInSharedBrowser(repository, sessionId, { path: tab.filePath }, tab.label).catch(
        () => {},
      );
      return;
    }
    openUrlInSharedBrowser(repository, sessionId, tab.url, {
      label: tab.label,
      presentation: tab.presentation,
    }).catch(() => {});
  };

  return (
    <TooltipProvider delayDuration={300}>
      <div
        aria-label={plural(tabs.length, { one: 'Browser tab', other: '# browser tabs' })}
        className={cn('flex w-full min-w-0 flex-wrap items-center gap-1.5 py-1', className)}
        data-slot="reply-browser-chips"
        role="group"
      >
        {tabs.map((tab) => {
          const isHttp = tab.url.startsWith('http://') || tab.url.startsWith('https://');
          const canOpenExternal = isHttp && (!isA2uiLoopbackLink(tab.url) || localAgent);
          const subtitle =
            tab.presentation === 'app'
              ? tab.url.toLowerCase().startsWith('file:')
                ? t`Local page`
                : t`App`
              : tab.host || t`Browser tab`;
          const Icon = tab.presentation === 'app' ? AppWindowIcon : GlobeIcon;
          return (
            <ReplyChip
              dataSlot="reply-browser-chip"
              hasThumbnail={Boolean(tab.favicon)}
              key={tab.id}
              label={tab.label}
              leading={
                tab.favicon ? (
                  <img
                    alt=""
                    aria-hidden="true"
                    className="size-4 shrink-0 rounded-[3px] object-contain"
                    src={tab.favicon}
                  />
                ) : (
                  <Icon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
                )
              }
              onOpen={sessionId || isHttp || onOpen ? (event) => handleOpen(tab, event) : undefined}
              tooltipDetail={subtitle}
              trailing={
                canOpenExternal ? (
                  <button
                    aria-label={t`Open ${tab.label} in your browser`}
                    className="relative z-20 inline-flex size-5 shrink-0 cursor-pointer items-center justify-center rounded text-muted-foreground opacity-0 outline-none transition-[opacity,background-color,color] hover:bg-accent hover:text-foreground focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring group-hover/chip:opacity-100 group-focus-within/chip:opacity-100"
                    onClick={(event) => {
                      event.stopPropagation();
                      openLink(tab.url, { external: true, localAgent });
                    }}
                    type="button"
                  >
                    <ExternalLinkIcon aria-hidden="true" className="size-3" />
                  </button>
                ) : null
              }
            />
          );
        })}
      </div>
    </TooltipProvider>
  );
}

export interface ReplyFooterProps {
  artifacts?: readonly Artifact[];
  browserTabs?: readonly ReplyBrowserTab[];
  sessionId?: string;
  sources?: readonly GroundedMessageSource[];
  className?: string;
  defaultSourcesOpen?: boolean;
  onOpenArtifact?: ClioArtifactAttachmentsProps['onOpen'];
  onOpenMoreArtifacts?: ClioArtifactAttachmentsProps['onOpenMore'];
  onOpenBrowserTab?: ClioBrowserTabAttachmentsProps['onOpen'];
}

/**
 * Shared assistant reply footer (Direction B):
 * compact browser-tab and file chips first, closed sources disclosure below, always in UI sans.
 */
export function ReplyFooter({
  artifacts,
  browserTabs,
  sessionId,
  sources,
  className,
  defaultSourcesOpen = false,
  onOpenArtifact,
  onOpenMoreArtifacts,
  onOpenBrowserTab,
}: ReplyFooterProps) {
  const deliverables = artifacts?.length ? latestResponseArtifacts(artifacts) : [];
  const hasBrowserTabs = Boolean(browserTabs?.length);
  const hasArtifacts = deliverables.length > 0;
  const hasSources = Boolean(sources?.length);
  if (!hasBrowserTabs && !hasArtifacts && !hasSources) return null;

  return (
    <div
      className={cn('not-prose mt-1 flex w-full min-w-0 flex-col gap-1 font-sans', className)}
      data-slot="reply-footer"
    >
      {hasBrowserTabs && browserTabs ? (
        <ClioBrowserTabAttachments
          className={hasArtifacts ? 'pb-0' : undefined}
          onOpen={onOpenBrowserTab}
          sessionId={sessionId}
          tabs={browserTabs}
        />
      ) : null}
      {hasArtifacts ? (
        <ClioArtifactAttachments
          artifacts={deliverables}
          className={hasBrowserTabs ? 'pt-0.5' : undefined}
          onOpen={onOpenArtifact}
          onOpenMore={onOpenMoreArtifacts}
        />
      ) : null}
      {hasSources && sources ? (
        <GroundedSourcesList defaultOpen={defaultSourcesOpen} sources={sources} />
      ) : null}
    </div>
  );
}
