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
  machineIdentity,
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

/**
 * The machines the person has, the current one first, with their state in
 * words and how many conversations on the others need them.
 */
export function useMachines() {
  const { settings: active } = useConnectionSettings();
  const { settings, connections, connectionAvailabilities } = useClioMenuConnections(
    active.endpoint,
  );
  const stream = useConnectionIndicatorState();
  const streamError = useLiveStore((state) => (state.streamOwners > 0 ? state.error : undefined));
  const attention = useMachineAttention(connections, settings.endpoint);
  const machines = useMemo(() => {
    const saved = connections.find((connection) => connection.endpoint === settings.endpoint);
    const currentConnection: ConnectionSettings = {
      ...saved,
      ...settings,
      label: settings.label ?? saved?.label,
      location: settings.location ?? saved?.location,
    };
    const currentStatus = currentMachineStatus(
      stream,
      connectionAvailability(connectionAvailabilities, settings.endpoint),
    );
    const current: MachineEntry = {
      connection: currentConnection,
      identity: machineIdentity(currentConnection),
      status: currentStatus,
      rowStatus: currentStatus,
      current: true,
      attention: 0,
      source: saved?.source,
    };
    const others = connections
      .filter((connection) => connection.endpoint !== settings.endpoint)
      .map((connection): MachineEntry => {
        const status = machineStatus(connection.availability);
        const count = attention[connection.endpoint] ?? 0;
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
    return [current, ...others];
  }, [attention, connectionAvailabilities, connections, settings, stream]);
  const attentionTotal = machines.reduce((total, machine) => total + machine.attention, 0);
  return {
    machines,
    current: machines[0]!,
    attentionTotal,
    stream,
    streamError,
  };
}

/** Moves the app to another machine, saying so in a toast either way. */
export function useSwitchToMachine() {
  const switchConnection = useSwitchConnection();
  return useCallback(
    (machine: MachineEntry) => {
      if (machine.current) return;
      const where = machine.identity.where;
      void switchConnection(machine.connection).then(
        () => toast(t`Now on ${ph({ where })}`),
        (error: unknown) =>
          toast.error(t`Couldn't connect to ${ph({ where })}`, {
            description: error instanceof Error ? error.message : String(error),
          }),
      );
    },
    [switchConnection],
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
