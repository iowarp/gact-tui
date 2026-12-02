import { GlobeIcon, LaptopIcon, ServerIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { DropdownMenuItem } from '@/components/ui/dropdown-menu';
import { MenuRow } from '@/components/clio/primitives/menu-row';
import type { StatusTone } from '@/components/clio/primitives/status-indicator';
import type { ConnectionAvailability } from '@/hooks/use-connection-availability';
import type { ConnectionSettings } from '@/lib/connection';
import {
  AGENT_AVAILABILITY_TONE,
  agentAvailabilityLabel,
  agentIdentity,
  type AgentIdentity,
} from './connection-names';
import { t } from '@lingui/core/macro';

/** A short state word for the status column; the full sentence is on hover. */
function availabilityStatus(
  availability: ConnectionAvailability,
  active: boolean,
): { label: string; tone: StatusTone } {
  const tone = AGENT_AVAILABILITY_TONE[availability.state];
  switch (availability.state) {
    case 'healthy':
    case 'unavailable':
      return { label: agentAvailabilityLabel(availability, active), tone };
    case 'degraded':
      return { label: t`Limited`, tone };
    default:
      return { label: t`Checking`, tone };
  }
}

const KIND_ICON: Record<AgentIdentity['kind'], ReactNode> = {
  local: <LaptopIcon />,
  ip: <ServerIcon />,
  host: <GlobeIcon />,
};

/** A saved agent to switch to: its name, address and state, in the desktop title bar's Agent menu. */
export function SwitchAgentItem({
  availability,
  connection,
  onConnect,
}: {
  availability: ConnectionAvailability;
  connection: ConnectionSettings;
  onConnect: (connection: ConnectionSettings) => void | Promise<void>;
}) {
  const saved = agentIdentity(connection.endpoint, connection.label, connection.location);
  const unavailable = availability.state === 'unavailable';
  return (
    <DropdownMenuItem
      className="min-h-[30px] py-[3px] text-menu data-disabled:opacity-100 [&_svg:not([class*='size-'])]:size-[15px]"
      disabled={unavailable}
      onSelect={() => void onConnect(connection)}
      title={`${connection.endpoint}. ${agentAvailabilityLabel(availability, false)}: ${availability.detail}`}
    >
      <MenuRow
        className="gap-[9px]"
        detail={saved.address}
        icon={KIND_ICON[saved.kind]}
        label={saved.name}
        muted={unavailable}
        status={availabilityStatus(availability, false)}
      />
    </DropdownMenuItem>
  );
}
