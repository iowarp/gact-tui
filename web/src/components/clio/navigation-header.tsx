import { brand } from '@brand';
import { ActivityIcon, SearchIcon, UploadIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { IconButton, NamedTooltip } from '@/components/clio/primitives/icon-button';
import { HeldKeyBadge, ShortcutKeys } from '@/components/clio/primitives/key-chip';
import { ExternalLink } from '@/components/ui/external-link';
import { useCommandKeyHeld } from '@/lib/shortcuts/hooks';
import { cn } from '@/lib/utils';
import {
  SidebarHeader,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarTrigger,
  useSidebar,
} from '@/components/ui/sidebar';
import { NewConversationIcon } from '@/lib/icon-vocabulary';
import { connectionScope } from '@/lib/connection-scope';
import { inTauri } from '@/lib/transport/tauri-runtime';
import { newConversationRoute, returnRouteFromState } from '@/lib/workspace-route-memory';
import { useConnectionSettings } from '@/providers/connection-provider';
import { hasTrafficLights } from '@/tauri/window-chrome';
import { BrandIcon } from './brand-icon';
import { WindowBandLead } from './app-window-band';
import { MachinePicker } from './machines/machine-picker';
import { PocketModeToggle } from './machines/pocket-mode-toggle';
import { NavigationPluginPages } from './navigation-plugin-pages';
import { t } from '@lingui/core/macro';

interface NavigationHeaderProps {
  surface?: 'agent' | 'code';
  activeSessionId?: string;
  activeWorkspaceId?: string;
  onNewSession?: () => void;
  onImportSession?: () => void;
  attentionControl?: ReactNode;
}

/**
 * The top of the left bar: in a browser the owl, the wordmark and its tagline,
 * on the desktop the owl, ☰ and back and forward; then the mode toggle, the
 * bell and the collapse button, in a 56px row; the machine picker
 * under it; then New conversation (with import beside it), Search, the pages
 * plugins add (Compute). Files and Runs left the bar: the crumb and the
 * workspace menu open files; Runs is a tab in the right strip. Collapsed to icons, the same rows stack.
 */
export function NavigationHeader({
  surface = 'agent',
  activeSessionId,
  activeWorkspaceId,
  onNewSession,
  onImportSession,
  attentionControl,
}: NavigationHeaderProps) {
  // Collapsed, the toggle moves to the top bar beside the breadcrumb.
  const { state: sidebarState, isMobile, setOpenMobile } = useSidebar();
  const location = useLocation();
  const navigate = useNavigate();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const activityActive = location.pathname === '/activity';
  const activityReturnFrom = (() => {
    if (location.pathname.startsWith('/workspaces/')) {
      return `${location.pathname}${location.search}`;
    }
    const inherited = returnRouteFromState(location.state, settings.endpoint, scope);
    if (inherited.startsWith('/workspaces/')) return inherited;
    return activeWorkspaceId ? newConversationRoute(activeWorkspaceId) : inherited;
  })();
  const commandKeyHeld = useCommandKeyHeld();
  const desktopWindow = inTauri();
  const trailing = (
    <div className="flex h-6 items-center gap-0.5">
      <PocketModeToggle
        activeSessionId={activeSessionId}
        activeWorkspaceId={activeWorkspaceId}
        className="mr-1.5"
      />
      <ul className="contents">
        {attentionControl}
        {!isMobile ? (
          <li className="relative shrink-0">
            <NamedTooltip label={t`Hide the left bar`} shortcut="left-pocket">
              <SidebarTrigger className="size-6 text-muted-foreground hover:bg-hover hover:text-foreground [&_svg]:size-[15px]" />
            </NamedTooltip>
            <HeldKeyBadge id="left-pocket" />
          </li>
        ) : null}
      </ul>
    </div>
  );
  return (
    <SidebarHeader className="gap-0 px-0 pt-0 pb-1 group-data-[collapsible=icon]:gap-2 group-data-[collapsible=icon]:pt-2.5">
      {/* One 56px top row with the main bar: the same rule runs under both. On the
          desktop it is the window's band: the owl, ☰ and back and forward lead it. */}
      {sidebarState === 'expanded' || isMobile ? (
        desktopWindow ? (
          <div
            className="flex h-14 shrink-0 items-center gap-1 border-b pr-2 pl-2.5 select-none in-data-[mobile=true]:pr-10"
            data-slot="pocket-header"
            data-tauri-drag-region="deep"
          >
            <WindowBandLead mark />
            <span className="min-w-0 flex-1 self-stretch" data-tauri-drag-region="deep" />
            {trailing}
          </div>
        ) : (
          <div
            className="grid h-14 shrink-0 grid-cols-[28px_minmax(0,1fr)_auto] grid-rows-[auto_auto] content-center items-center gap-x-2 gap-y-0.5 border-b pr-2 pl-3 in-data-[mobile=true]:pr-10"
            data-slot="pocket-header"
          >
            <BrandIcon className="row-span-2 size-7 self-center text-primary" />
            <span
              className={cn(
                'col-start-2 row-start-1 line-clamp-2 font-heading text-[14px] leading-[15px] font-semibold text-foreground',
                !brand.tagline && 'row-span-2 self-center',
              )}
            >
              {brand.wordmark}
            </span>
            <div
              className={cn(
                'col-start-3 row-start-1 self-center',
                !brand.tagline && 'row-span-2',
              )}
            >
              {trailing}
            </div>
            <PocketTagline />
          </div>
        )
      ) : (
        <SidebarMenu className="items-center gap-2">
          {hasTrafficLights() ? (
            // The traffic lights sit where the owl would.
            <li aria-hidden="true" className="h-8" />
          ) : (
            <li className="grid size-8 place-items-center">
              <BrandIcon className="size-6 text-primary" label={brand.wordmark} />
            </li>
          )}
          {attentionControl}
        </SidebarMenu>
      )}
      <MachinePicker />
      {surface === 'agent' ? (
      <SidebarMenu className="gap-px px-2 pt-2 group-data-[collapsible=icon]:px-0 group-data-[collapsible=icon]:pt-0">
        <SidebarMenuItem className="group/new-row">
          <SidebarMenuButton
            className="h-[30px] gap-2.5 pr-9 text-ui group-data-[collapsible=icon]:pr-2"
            onClick={onNewSession}
            tooltip={t`New conversation`}
            type="button"
          >
            <NewConversationIcon aria-hidden="true" className="text-primary" />
            <span className="truncate">{t`New conversation`}</span>
            {sidebarState === 'expanded' ? (
              // The row's end, left of Import: its keys sit there, not under the row.
              <span aria-hidden="true" className="min-w-0 flex-1 self-stretch">
                <HeldKeyBadge id="new-conversation" side="inside-end" />
                <HeldKeyBadge id="new-conversation-browser" side="inside-end" />
              </span>
            ) : (
              <>
                <HeldKeyBadge id="new-conversation" side="end" />
                <HeldKeyBadge id="new-conversation-browser" side="end" />
              </>
            )}
          </SidebarMenuButton>
          {onImportSession ? (
          <IconButton
            className="absolute right-1 top-1/2 -translate-y-1/2 group-data-[collapsible=icon]:hidden"
            icon={<UploadIcon />}
            label={t`Import conversation…`}
            onClick={onImportSession}
            shortcut="import-conversation"
            size="sm"
          />
          ) : null}
        </SidebarMenuItem>
        <SidebarMenuItem>
          <SidebarMenuButton
            aria-label={t`Search work`}
            className="h-[30px] gap-2.5 text-ui"
            onClick={() => {
              // On a phone the command menu opens over the page, not over the sheet.
              if (isMobile) setOpenMobile(false);
              window.dispatchEvent(new Event('clio:open-command-menu'));
            }}
            tooltip={t`Search work, files, and actions`}
            type="button"
          >
            <SearchIcon aria-hidden="true" />
            <span className="truncate">{t`Search`}</span>
            <ShortcutKeys
              className={cn(
                'ml-auto text-caption text-muted-foreground group-data-[collapsible=icon]:hidden max-[599px]:hidden',
                // The held badge takes its place.
                commandKeyHeld && 'invisible',
              )}
              id="search"
            />
            <HeldKeyBadge id="search" side={sidebarState === 'expanded' ? 'inside-end' : 'end'} />
          </SidebarMenuButton>
        </SidebarMenuItem>
        <SidebarMenuItem>
          <SidebarMenuButton
            className="h-[30px] cursor-pointer gap-2.5 text-ui"
            isActive={activityActive}
            onClick={() => {
              if (isMobile) setOpenMobile(false);
              void navigate('/activity', {
                state: {
                  endpoint: settings.endpoint,
                  scope,
                  from: activityReturnFrom,
                },
              });
            }}
            tooltip={t`Activity`}
            type="button"
          >
            <ActivityIcon aria-hidden="true" />
            <span className="truncate">{t`Activity`}</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
        <NavigationPluginPages />
      </SidebarMenu>
      ) : null}
    </SidebarHeader>
  );
}

/** The brand's line under the wordmark, a link to the brand's site when it has one. */
function PocketTagline() {
  const className =
    'col-start-2 col-span-2 row-start-2 truncate text-[11px] leading-[13px] text-muted-foreground';
  if (!brand.tagline) return null;
  return brand.homeUrl ? (
    <ExternalLink
      className={cn(
        className,
        'outline-none hover:text-foreground hover:underline focus-visible:underline',
      )}
      href={brand.homeUrl}
    >
      {brand.tagline}
    </ExternalLink>
  ) : (
    <span className={className}>{brand.tagline}</span>
  );
}
