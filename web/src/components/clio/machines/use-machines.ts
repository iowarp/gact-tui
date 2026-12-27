import { useCallback, useMemo } from 'react';
import { toast } from 'sonner';
import { useSwitchConnection } from '@/hooks/use-switch-connection';
import { useClioMenuConnections } from '@/hooks/use-clio-menu-connections';
import { connectionAvailability } from '@/hooks/use-connection-availability';
import { useConnectionIndicatorState } from '@/hooks/use-connection-indicator-state';
import type { KnownConnectionSource } from '@/hooks/use-known-connections';
import type { ConnectionSettings } from '@/lib/connection';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useLiveStore } from '@/store/live-store';
import { t, plural, ph } from '@lingui/core/macro';
import {
  currentMachineStatus,
  isCurrentMachineConnection,
  machineIdentity,
  machineIdentityKey,
  machineStatus,
  type MachineIdentity,
  type MachineStatus,
} from './machine-identity';
import { useMachineAttention } from './use-machine-attention';

/** One row of Your machines. */
export interface MachineEntry {
  connection: ConnectionSettings;
  identity: MachineIdentity;
  status: MachineStatus;
  /** The status a row says: the probe's word, or "2 need you". */
  rowStatus: MachineStatus;
  current: boolean;
  /** Conversations on it that wait on the person (other machines only). */
  attention: number;
  source?: KnownConnectionSource;
}

function endpointQualifier(endpoint: string, address: string): string {
  try {
    const parsed = new URL(endpoint);
    if (parsed.port) return `:${parsed.port}`;
  } catch {
    // Fall back to the parsed host/address string.
  }
  return address;
}

function stableMachineRank(entry: MachineEntry): number {
  if (entry.source === 'managed') return 0;
  if (entry.identity.local) return 1;
  return 2;
}

/**
 * The machines the person has, in a stable order that does not jump when
 * switching, with their state in words and how many conversations on the
 * others need them. Duplicate location names (such as two local servers on
 * "This computer") are disambiguated by port/address.
 */
export function useMachines() {
  const { settings: active, isManagedConnection } = useConnectionSettings();
  const { settings, connections, connectionAvailabilities } = useClioMenuConnections(
    active.endpoint,
  );
  const stream = useConnectionIndicatorState();
  const streamError = useLiveStore((state) => (state.streamOwners > 0 ? state.error : undefined));
  const attention = useMachineAttention(connections, settings, isManagedConnection);
  const { machines, current } = useMemo(() => {
    const saved = connections.find((connection) =>
      isCurrentMachineConnection(connection, settings, isManagedConnection),
    );
    const currentConnection: ConnectionSettings = {
      ...saved,
      ...settings,
      label: settings.label ?? saved?.label,
      location: settings.location ?? saved?.location,
    };
    const currentStatus = currentMachineStatus(
      stream,
      connectionAvailability(connectionAvailabilities, settings),
    );
    const currentEntry: MachineEntry = {
      connection: currentConnection,
      identity: machineIdentity(currentConnection),
      status: currentStatus,
      rowStatus: currentStatus,
      current: true,
      attention: 0,
      source: saved?.source ?? (isManagedConnection ? 'managed' : undefined),
    };
    const others = connections
      .filter((connection) => connection !== saved)
      .map((connection): MachineEntry => {
        const status = machineStatus(connection.availability);
        const count = attention[machineIdentityKey({ connection, source: connection.source })] ?? 0;
        return {
          connection,
          identity: machineIdentity(connection),
          status,
          rowStatus: count
            ? { word: plural(count, { one: '# needs you', other: '# need you' }), tone: 'warning' }
            : status,
          current: false,
          attention: count,
          source: connection.source,
        };
      });
    const combined = [currentEntry, ...others];
    // Disambiguate machines that share the same location name (e.g. multiple local servers).
    const whereCounts = new Map<string, number>();
    for (const entry of combined) {
      whereCounts.set(entry.identity.where, (whereCounts.get(entry.identity.where) ?? 0) + 1);
    }
    const disambiguated = combined.map((entry) => {
      if ((whereCounts.get(entry.identity.where) ?? 0) <= 1) return entry;
      const qualifier = endpointQualifier(entry.identity.endpoint, entry.identity.address);
      return {
        ...entry,
        identity: {
          ...entry.identity,
          where: `${entry.identity.where} (${qualifier})`,
        },
      };
    });
    // Keep row order stable across switches (managed local -> other local -> remote, by endpoint).
    const sorted = [...disambiguated].sort((a, b) => {
      const rankDiff = stableMachineRank(a) - stableMachineRank(b);
      if (rankDiff !== 0) return rankDiff;
      const whereDiff = a.identity.where.localeCompare(b.identity.where);
      if (whereDiff !== 0) return whereDiff;
      return (
        a.identity.endpoint.localeCompare(b.identity.endpoint) ||
        machineIdentityKey(a).localeCompare(machineIdentityKey(b))
      );
    });
    const activeEntry = sorted.find((entry) => entry.current) ?? sorted[0]!;
    return { machines: sorted, current: activeEntry };
  }, [attention, connectionAvailabilities, connections, isManagedConnection, settings, stream]);
  const attentionTotal = machines.reduce((total, machine) => total + machine.attention, 0);
  return {
    machines,
    current,
    attentionTotal,
    stream,
    streamError,
  };
}

/** Moves the app to another machine, saying so in a toast either way. */
export function useSwitchToMachine() {
  const { beginSwitch } = useConnectionSettings();
  const switchConnection = useSwitchConnection();
  return useCallback(
    (machine: MachineEntry) => {
      if (machine.current) {
        beginSwitch();
        return;
      }
      const where = machine.identity.where;
      void switchConnection(machine.connection).then(
        (result) => {
          if (result.status === 'applied') toast(t`Now on ${ph({ where })}`);
        },
        (error: unknown) =>
          toast.error(t`Couldn't connect to ${ph({ where })}`, {
            description: error instanceof Error ? error.message : String(error),
          }),
      );
    },
    [beginSwitch, switchConnection],
  );
}

/** "2 conversations on other machines need you". */
export function attentionSentence(count: number): string {
  return plural(count, {
    one: '# conversation on another machine needs you',
    other: '# conversations on other machines need you',
  });
}

/** The picker's accessible name: where, which agent, its state, and what it does. */
export function pickerName(machine: MachineEntry): string {
  const { where, agent } = machine.identity;
  const status = machine.status.word;
  return t`Machine: ${where}, agent ${agent}, ${status}. Switch or connect a machine`;
}
