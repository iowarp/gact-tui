import { useEffect, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from '@clio/view-kit/react/dropdown-menu';
import { MoreIcon } from '@clio/view-kit/react/icon-vocabulary';
import { withoutSearchArrival } from '@/lib/settings-window-route';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { SegmentedControl } from '@clio/view-kit/react/segmented-control';
import { SettingsSectionHeading } from './settings-section-heading';
import { ToolPermissionsSettings } from './settings-tool-permissions';
import { t } from '@lingui/core/macro';

type ToolsTab = 'tool-permissions' | 'tools' | 'relays';

const TABS = [
  { value: 'tool-permissions', label: t`Tools` },
  { value: 'tools', label: t`Tool servers` },
  { value: 'relays', label: t`Remote tools` },
] as const;

function tabOf(section: string): ToolsTab {
  return section === 'tool-permissions' || section === 'relays' ? section : 'tools';
}

function focusesTab(state: unknown): boolean {
  return Boolean(state && typeof state === 'object' && 'toolsTabFocus' in state);
}

/**
 * Tools and MCP servers: permission and I/O per tool, the MCP services, and
 * the Remote tools page share one window page. Each tab is its own Settings
 * route, so a link, search result, or reload lands on that tab.
 */
export function ToolsSettingsTabs({
  section,
  tools,
  remote,
}: {
  section: string;
  tools: ReactNode;
  remote: ReactNode;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const tab = tabOf(section);
  const switcher = useRef<HTMLDivElement>(null);
  const refocus = focusesTab(location.state);
  // Switching tabs remounts the page; keep focus on the switch that was used.
  useEffect(() => {
    if (!refocus) return;
    const active = [
      ...(switcher.current?.querySelectorAll<HTMLElement>('[data-state="on"]') ?? []),
    ];
    (active.find((element) => element.getClientRects().length > 0) ?? active[0])?.focus();
  }, [refocus]);
  const choose = (next: ToolsTab) => {
    if (next === tab) return;
    const state = withoutSearchArrival(location.state);
    void navigate(
      {
        pathname: location.pathname.replace(/[^/]+$/, next),
        search: location.search,
        hash: location.hash,
      },
      {
        replace: true,
        state: { ...(state && typeof state === 'object' ? state : {}), toolsTabFocus: true },
      },
    );
  };
  return (
    <div
      className="@container/toolspage grid min-w-0 grid-cols-1 gap-2"
      data-settings-anchor={section}
    >
      <SettingsSectionHeading
        actions={
          <div className="flex min-w-0" ref={switcher}>
            <PageTabs onValueChange={choose} value={tab} />
          </div>
        }
        info={t`Tools: whether each plugin tool runs, asks first, or is blocked, and whether the agent calls it directly, from a script, or both. Tool servers give agents tools, data, and reusable prompts. Remote tools come from tool servers reached by URL and run on that machine.`}
        title={t`Tools and tool servers`}
      />
      <div aria-label={TABS.find((item) => item.value === tab)?.label} role="region">
        {tab === 'tool-permissions' ? (
          <ToolPermissionsSettings />
        ) : tab === 'relays' ? (
          remote
        ) : (
          tools
        )}
      </div>
    </div>
  );
}

/**
 * The page switch is the spec's text-only segment. When the names no longer
 * fit beside the title it folds to the current page and ⋯ for the others;
 * ← → still move through all three.
 */
function PageTabs({
  value,
  onValueChange,
}: {
  value: ToolsTab;
  onValueChange: (value: ToolsTab) => void;
}) {
  const current = TABS.find((row) => row.value === value) ?? TABS[0];
  const step = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
    event.preventDefault();
    const index = TABS.indexOf(current);
    const next = TABS[(index + (event.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
    if (next) onValueChange(next.value);
  };
  return (
    <>
      <div className="hidden min-w-0 @[35rem]/toolspage:flex" data-fold="full">
        <SegmentedControl
          label={t`Tools pages`}
          onValueChange={onValueChange}
          options={TABS}
          value={value}
        />
      </div>
      <div
        className="flex min-w-0 items-center gap-px @[35rem]/toolspage:hidden"
        data-fold="current"
        onKeyDown={step}
      >
        <SegmentedControl
          label={t`Tools pages`}
          onValueChange={onValueChange}
          options={[current]}
          value={value}
        />
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <IconButton icon={<MoreIcon />} label={t`Other Tools pages`} />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-40">
            <DropdownMenuRadioGroup
              onValueChange={(next) => onValueChange(next as ToolsTab)}
              value={value}
            >
              {TABS.map((row) => (
                <DropdownMenuRadioItem key={row.value} value={row.value}>
                  {row.label}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </>
  );
}
