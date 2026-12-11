import { ChevronDownIcon, LaptopIcon, ServerIcon } from 'lucide-react';
import { useState } from 'react';
import { PopoverTrigger } from '@/components/ui/popover';
import { useSidebar } from '@/components/ui/sidebar';
import { settingsWindowOpen } from '@/lib/settings-window-route';
import { cn } from '@/lib/utils';
import { NamedTooltip } from '../primitives/icon-button';
import { HeldKeyBadge } from '../primitives/key-chip';
import { MachineDot, MachineStatusWord } from './machine-status';
import { MachinesPopover } from './machines-menu';
import { useMachinesMenuState } from './use-machines-menu-state';
import { attentionSentence, pickerName, useMachines } from './use-machines';
import { t } from '@lingui/core/macro';

/**
 * The left bar's machine picker: which machine this is, its agent, its state
 * as a dot (the word is in the tooltip and the name), and how many
 * conversations on other machines need the person. It opens the machines menu.
 */
export function MachinePicker() {
  const { current, attentionTotal, stream, streamError } = useMachines();
  const menu = useMachinesMenuState(settingsWindowOpen);
  const { state: sidebarState, isMobile } = useSidebar();
  const collapsed = sidebarState === 'collapsed' && !isMobile;
  const [badgeHovered, setBadgeHovered] = useState(false);
  const { where, agent, local } = current.identity;
  const KindIcon = local ? LaptopIcon : ServerIcon;
  const statusLine = streamError ? t`${current.status.word}: ${streamError}` : current.status.word;
  return (
    <MachinesPopover
      align="start"
      onOpenChange={menu.onOpenChange}
      open={menu.open}
      request={menu.request}
      requestKey={menu.requestKey}
      side={collapsed ? 'right' : 'bottom'}
    >
      <NamedTooltip
        label={collapsed ? t`${where}, agent ${agent}: ${statusLine}` : statusLine}
        quiet={menu.open || badgeHovered}
        shortcut="app-menu"
        side={collapsed ? 'right' : 'bottom'}
      >
        <PopoverTrigger asChild>
          <button
            aria-label={pickerName(current)}
            className={cn(
              'group/picker relative flex min-w-0 items-center gap-2 rounded-md border border-input bg-input/30 px-2.5 text-left text-ui outline-none transition-[border-color,box-shadow] hover:border-muted-foreground focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 data-[state=open]:border-ring data-[state=open]:ring-[3px] data-[state=open]:ring-ring/50',
              collapsed ? 'mx-auto size-8 justify-center gap-0 px-0' : 'mx-2 mt-2.5 mb-0.5 py-1.5',
            )}
            data-connection-state={stream}
            data-slot="machine-picker"
            data-hint={collapsed ? t`${where}, agent ${agent}: ${statusLine}` : undefined}
            type="button"
          >
            <KindIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            {collapsed ? (
              <MachineDot
                className="absolute right-0.5 bottom-0.5 size-2 ring-2 ring-sidebar"
                status={current.status}
              />
            ) : (
              <>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="truncate leading-tight font-medium text-foreground">
                    {where}
                  </span>
                  <span className="flex min-w-0 items-center justify-between gap-2 text-caption leading-tight text-muted-foreground">
                    <span className="min-w-0 truncate">{agent}</span>
                    <MachineStatusWord status={current.status} />
                  </span>
                </span>
                {attentionTotal ? (
                  <NamedTooltip label={attentionSentence(attentionTotal)}>
                    <span
                      className="h-[0.9375rem] min-w-[0.9375rem] shrink-0 rounded-full bg-warning px-1 text-center text-[0.59375rem] leading-[0.9375rem] font-bold text-background tabular-nums"
                      data-slot="machine-attention"
                      onPointerEnter={() => setBadgeHovered(true)}
                      onPointerLeave={() => setBadgeHovered(false)}
                    >
                      {attentionTotal}
                    </span>
                  </NamedTooltip>
                ) : null}
                <ChevronDownIcon
                  aria-hidden="true"
                  className="size-4 shrink-0 text-muted-foreground"
                />
              </>
            )}
            <HeldKeyBadge id="app-menu" />
          </button>
        </PopoverTrigger>
      </NamedTooltip>
    </MachinesPopover>
  );
}
