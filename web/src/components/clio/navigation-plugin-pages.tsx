import { useLocation, useNavigate } from 'react-router-dom';
import { SidebarMenuButton, SidebarMenuItem, useSidebar } from '@/components/ui/sidebar';
import { localizedPluginPageTitle, pluginPageRoute, usePluginPages } from '@/lib/a2ui/plugin-pages';
import { PluginTabIcon } from '@/lib/a2ui/plugin-tab-icons';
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
  return (
    <>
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
