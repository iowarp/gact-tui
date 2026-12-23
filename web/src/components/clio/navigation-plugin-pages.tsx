import { Code2Icon } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router-dom';
import { SidebarMenuButton, SidebarMenuItem, useSidebar } from '@/components/ui/sidebar';
import { localizedPluginPageTitle, pluginPageRoute, usePluginPages } from '@/lib/a2ui/plugin-pages';
import { PluginTabIcon } from '@/lib/a2ui/plugin-tab-icons';
import { useExternalAgents } from '@/lib/external-agents';
import { useMenuAction } from '@/tauri/menu-actions';
import { toast } from 'sonner';
import { findComputePage } from './machines/machine-compute-surface';
import { t } from '@lingui/core/macro';

/**
 * The left bar's entries for plugins' own pages, under Search: each opens the
 * plugin's page in the main area, as Settings opens over it. Unavailable pages
 * stay hidden here (#80) and report their cause + Retry on the plugin's
 * Extensions row.
 */
export function NavigationPluginPages() {
  const pages = usePluginPages();
  const availablePages = pages.filter((page) => page.available);
  const externalAgents = useExternalAgents();
  const codeAgent = (externalAgents.data ?? []).find(
    (agent) =>
      agent.plugin_id === 'coding' ||
      agent.subagent?.id === 'coder' ||
      agent.id === 'clio-coder',
  );
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const { isMobile, setOpenMobile } = useSidebar();
  // Go > Compute: Relay's Compute page on this machine, or how to get it.
  useMenuAction('open-compute', () => {
    const compute = findComputePage(availablePages);
    if (compute) {
      navigate(pluginPageRoute(compute));
      return;
    }
    toast(t`This machine needs Relay to reach compute`, {
      action: { label: t`Install Relay`, onClick: () => navigate('/settings/plugins') },
    });
  });
  const codeActive = pathname === '/code';
  return (
    <>
      {codeAgent ? (
        <SidebarMenuItem key="external-agent-code">
          <SidebarMenuButton
            aria-current={codeActive ? 'page' : undefined}
            aria-disabled={!codeAgent.availability.available || undefined}
            className="h-[30px] gap-2.5 text-ui aria-disabled:opacity-55"
            data-hint={
              codeAgent.availability.available ? undefined : codeAgent.availability.message
            }
            isActive={codeActive}
            onClick={() => {
              if (!codeAgent.availability.available) {
                toast.info(codeAgent.availability.message);
                return;
              }
              if (isMobile) setOpenMobile(false);
              navigate('/code');
            }}
            title={
              codeAgent.availability.available ? t`Code` : codeAgent.availability.message
            }
            tooltip={
              codeAgent.availability.available ? t`Code` : codeAgent.availability.message
            }
            type="button"
          >
            <Code2Icon aria-hidden="true" />
            <span className="truncate">{t`Code`}</span>
          </SidebarMenuButton>
        </SidebarMenuItem>
      ) : null}
      {availablePages.map((page) => {
        const route = pluginPageRoute(page);
        const active = pathname === route;
        const title = localizedPluginPageTitle(page);
        return (
          <SidebarMenuItem key={page.id}>
            <SidebarMenuButton
              aria-current={active ? 'page' : undefined}
              className="h-[30px] gap-2.5 text-ui"
              data-plugin-page={page.id}
              isActive={active}
              onClick={() => {
                if (isMobile) setOpenMobile(false);
                navigate(route);
              }}
              tooltip={title}
              type="button"
            >
              <PluginTabIcon name={page.icon} />
              <span className="truncate">{title}</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
        );
      })}
    </>
  );
}
