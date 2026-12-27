import type { StreamState } from '@clio/core/v3';
import type { ConnectionAvailability } from '@/hooks/use-connection-availability';
import type { KnownConnectionSource } from '@/hooks/use-known-connections';
import type { ConnectionSettings } from '@/lib/connection';
import { connectionIdentityKey } from '@/lib/connection-scope';
import { vocab } from '@/lib/brand-vocabulary';
import { connectionAgentName, connectionLocation } from '../connection-names';
import { t } from '@lingui/core/macro';

/**
 * Stable identity for one machine row across switches and relabels.
 * Uses connectionIdentityKey (endpoint, credential hash, infrastructure target/service)
 * plus managed-local provenance so distinct SSH targets or local services reusing
 * an endpoint never collide, while renaming the same target keeps the same key.
 */
export function machineIdentityKey(entry: {
  connection: Pick<ConnectionSettings, 'endpoint' | 'token' | 'infrastructure'>;
  source?: KnownConnectionSource;
}): string {
  const scope = connectionIdentityKey(entry.connection);
  return entry.source === 'managed' ? `managed:${scope}` : scope;
}

/** Whether a known connection row represents the active connection. */
export function isCurrentMachineConnection(
  connection: Pick<ConnectionSettings, 'endpoint' | 'infrastructure'> & {
    source?: KnownConnectionSource;
  },
  current: Pick<ConnectionSettings, 'endpoint' | 'infrastructure'>,
  isManagedConnection: boolean,
): boolean {
  if (connection.source === 'managed') return isManagedConnection;
  if (isManagedConnection) return false;
  if (connection.endpoint !== current.endpoint) return false;
  return (
    connection.infrastructure?.targetId === current.infrastructure?.targetId &&
    connection.infrastructure?.serviceId === current.infrastructure?.serviceId
  );
}

/** A machine: a computer CLIO runs on, named by where it lives and the agent on it. */
export interface MachineIdentity {
  endpoint: string;
  /** Where it lives: "This computer", "Polaris login node, ALCF", a host name. */
  where: string;
  /** The agent's name: the person's own, else the product's agent ("CLIO"). */
  agent: string;
  /** host[:port], the scheme left out. */
  address: string;
  /** The tile's two letters for a remote machine ("Ar"). */
  initials: string;
  local: boolean;
}

/** The name a narrow place shows ("Polaris" for "Polaris login node, ALCF"); the rest goes in a tooltip. */
export function machineShortName(identity: Pick<MachineIdentity, 'where' | 'local'>): string {
  if (identity.local) return identity.where;
  const short = identity.where.split(',')[0]!.replace(/\s+(login|compute) node$/iu, '').trim();
  return short || identity.where;
}

export function machineIdentity(
  connection: Pick<ConnectionSettings, 'endpoint' | 'label' | 'location'>,
): MachineIdentity {
  let address = connection.endpoint;
  try {
    address = new URL(connection.endpoint).host || connection.endpoint;
  } catch {
    // An unparsable address is shown as typed.
  }
  const location = connectionLocation(connection.endpoint, connection.location);
  // An SSH tunnel is a loopback address too, so the recorded place outranks the host name.
  const local = location === 'Local';
  const where = local ? t`This computer` : location;
  const agent = connectionAgentName(connection.label, location);
  return {
    endpoint: connection.endpoint,
    where,
    agent: agent || vocab.agent,
    address,
    initials: initialsOf(where),
    local,
  };
}

function initialsOf(where: string): string {
  const letters = [...where.replace(/[^\p{L}\p{N}]/gu, '')];
  const first = letters[0]?.toLocaleUpperCase() ?? '?';
  return `${first}${letters[1]?.toLocaleLowerCase() ?? ''}`;
}

export type MachineTone = 'success' | 'running' | 'warning' | 'error' | 'idle';

/** A machine's state in words, with the tone of its dot. */
export interface MachineStatus {
  word: string;
  tone: MachineTone;
  /** A longer sentence for the tooltip, when the probe gave one. */
  detail?: string;
}

/** What a probe says about a machine, in the four words the menu uses. */
export function machineStatus(availability: ConnectionAvailability): MachineStatus {
  if (availability.starting && !availability.startFailed) {
    return { word: t`Connecting`, tone: 'running', detail: availability.detail };
  }
  switch (availability.state) {
    case 'healthy':
      return { word: t`Connected`, tone: 'success' };
    case 'checking':
      return { word: t`Connecting`, tone: 'running', detail: availability.detail };
    case 'degraded':
      return { word: availability.label, tone: 'warning', detail: availability.detail };
    default:
      return { word: t`Couldn't connect`, tone: 'error', detail: availability.detail };
  }
}

/**
 * The machine you are on: its live stream outranks a probe that is still
 * checking or timed out on a slow agent.
 */
export function currentMachineStatus(
  stream: StreamState,
  availability: ConnectionAvailability,
): MachineStatus {
  if (stream === 'offline') return { word: t`Couldn't connect`, tone: 'error' };
  if (stream === 'connecting' || stream === 'reconnecting' || stream === 'gapped') {
    return { word: t`Connecting`, tone: 'running' };
  }
  if (availability.state === 'degraded') return machineStatus(availability);
  return { word: t`Connected`, tone: 'success' };
}
