import { CodeXmlIcon, FlaskConicalIcon } from 'lucide-react';
import { useEffect } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useShortcut, useShortcutPresentation } from '@/lib/shortcuts/hooks';
import { defineShortcuts } from '@/lib/shortcuts/registry';
import { cn } from '@/lib/utils';
import { returnRouteFromState } from '@/lib/workspace-route-memory';
import { useConnectionSettings } from '@/providers/connection-provider';
import { t } from '@lingui/core/macro';
import { NamedTooltip } from '../primitives/icon-button';

const SWITCH_SURFACE = 'switch-surface';

// Both the surface change and the redirect to a remembered thread remount the header.
let focusNextTab = false;

function focusSelectedTab(tab: HTMLButtonElement | null) {
  if (!tab) return;
  if (focusNextTab) tab.focus({ preventScroll: true });
  return () => {
    focusNextTab = document.activeElement === tab;
  };
}

/** Switch surfaces without changing the conversation or its defaults. */
export function PocketModeToggle({ className }: { className?: string }) {
  const { settings } = useConnectionSettings();
  const { endpoint } = settings;
  const navigate = useNavigate();
  const { pathname, search, hash, state } = useLocation();
  const inCode = pathname === '/code' || pathname.startsWith('/code/');
  const toggle = () => {
    if (inCode) return navigate(returnRouteFromState(state, endpoint, '/'));
    const from = pathname.startsWith('/workspaces/') ? pathname + search + hash : undefined;
    return navigate('/code', { state: { endpoint, from } });
  };
  useEffect(
    () =>
      defineShortcuts([
        {
          id: SWITCH_SURFACE,
          group: 'anywhere',
          name: t`Switch between Agent and Code`,
          keys: ['Ctrl+Alt+C'],
        },
      ]),
    [],
  );
  const shortcut = useShortcutPresentation(SWITCH_SURFACE);
  useShortcut(SWITCH_SURFACE, toggle, { allowInTextField: true });
  const tabs = [
    [t`Agent`, FlaskConicalIcon, !inCode],
    [t`Code`, CodeXmlIcon, inCode],
  ] as const;
  return (
    <div
      aria-label={t`Surface mode`}
      className={cn('inline-flex shrink-0 rounded-[8px] bg-muted', className)}
      role="tablist"
      onKeyDown={(event) => {
        if (event.altKey || event.ctrlKey || event.metaKey) return;
        if (['ArrowLeft', 'ArrowRight', inCode ? 'Home' : 'End'].includes(event.key)) {
          event.preventDefault();
          toggle();
        }
      }}
    >
      {tabs.map(([label, Icon, selected]) => (
        <NamedTooltip key={label} label={label} shortcut={selected ? undefined : SWITCH_SURFACE}>
          <button
            aria-keyshortcuts={selected ? undefined : shortcut?.aria}
            aria-label={label}
            aria-selected={selected}
            className={cn(
              'grid h-5 w-[30px] place-items-center rounded-[8px] outline-none focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:size-9',
              selected
                ? 'bg-menu-highlight shadow-[inset_0_0_0_1px_var(--input)]'
                : 'text-muted-foreground hover:bg-hover hover:text-foreground',
              selected && (inCode ? 'text-action' : 'text-primary'),
            )}
            onClick={selected ? undefined : toggle}
            ref={selected ? focusSelectedTab : undefined}
            role="tab"
            tabIndex={selected ? 0 : -1}
            type="button"
          >
            <Icon aria-hidden="true" className="size-[15px]" />
          </button>
        </NamedTooltip>
      ))}
    </div>
  );
}
