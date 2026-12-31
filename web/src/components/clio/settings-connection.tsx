import { TransportError } from '@clio/core/v3';
import { useMutation } from '@tanstack/react-query';
import { CopyIcon, LaptopIcon, ServerIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { IconButton, NamedTooltip } from '@clio/view-kit/react/icon-button';
import { ItemList, ItemRow } from '@/components/clio/primitives/item-row';
import { JumpLabel, menuAcceleratorKeyDown } from '@/components/clio/primitives/menu-row';
import { SaveBar } from '@/components/clio/primitives/save-bar';
import { StatusIndicator, type StatusTone } from '@clio/view-kit/react/status-indicator';
import { SettingsGroupLabel, SettingsRow } from '@/components/clio/settings-row';
import { SettingsSectionHeading } from '@/components/clio/settings-section-heading';
import { Button } from '@clio/view-kit/react/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@clio/view-kit/react/dropdown-menu';
import { Input } from '@clio/view-kit/react/input';
import { Popover, PopoverContent, PopoverTrigger } from '@clio/view-kit/react/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@clio/view-kit/react/select';
import {
  ServiceTimeoutError,
  type ConnectionAvailability,
} from '@/hooks/use-connection-availability';
import {
  knownConnectionKey,
  matchesKnownConnection,
  useKnownConnections,
  type KnownConnection,
} from '@/hooks/use-known-connections';
import { useSwitchConnection } from '@/hooks/use-switch-connection';
import { vocab } from '@/lib/brand-vocabulary';
import { AFTER_DIALOG, announce } from '@/lib/announce';
import { copyText } from '@clio/view-kit/react/clipboard';
import {
  ConnectionUserFacingError,
  InfrastructureTargetGoneError,
  normalizeEndpoint,
  safeConnectionRemovalError,
  type ConnectionSettings,
} from '@/lib/connection';
import { serviceUnreachable } from '@/lib/connection-attempt';
import { DeleteIcon, EditIcon, ManageIcon, MoreIcon } from '@clio/view-kit/react/icon-vocabulary';
import { isLoopbackAddress } from '@/lib/local-servers';
import { ServiceVersionError } from '@/lib/service-version-error';
import { SETTINGS_COLUMN } from '@/lib/settings-fold';
import { cn } from '@clio/view-kit/react/cn';
import { useConnectionSettings } from '@/providers/connection-provider';
import { agentAvailabilityLabel } from './connection-names';
import { rowArrowKeyDown } from '@/lib/row-arrow-keys';
import {
  AddAgentDialog,
  RemoveAgentDialog,
  RenameAgentDialog,
} from './settings-connection-dialogs';
import {
  CONNECTION_FIELD,
  connectionTransport,
  endpointError,
  interfaceVersion,
  useConnectionRuntime,
} from './settings-connection-runtime';
import { plural, t, ph } from '@lingui/core/macro';

const { agent } = vocab;

const SELECT_TRIGGER =
  'w-[150px] min-w-0 px-[9px] text-menu data-[size=default]:h-[1.875rem] data-[size=default]:rounded-md';

const TRANSPORTS = [
  {
    value: 'Direct',
    label: t({ message: 'Direct', context: 'connection transport' }),
    detail: t`A browser talks to the agent over HTTP.`,
  },
  {
    value: 'Bridge',
    label: t({ message: 'Bridge', context: 'connection transport' }),
    detail: t`The desktop app carries every request.`,
  },
  // i18n-ignore: protocol name
  { value: 'SSH', label: 'SSH', detail: t`Reached through an Infrastructure route.` },
] as const;

const AVAILABILITY: Record<ConnectionAvailability['state'], { label: string; tone: StatusTone }> = {
  healthy: { label: t`Online`, tone: 'success' },
  degraded: { label: t`Limited`, tone: 'warning' },
  unavailable: { label: t`Offline`, tone: 'idle' },
  checking: { label: t`Checking`, tone: 'running' },
};

function hostOf(endpoint: string): string {
  try {
    return new URL(endpoint).host;
  } catch {
    return endpoint;
  }
}

/** A saved label, or the agent's name; the address stays on the meta line. */
function connectionName(connection: { label?: string }): string {
  return connection.label?.trim() || vocab.agent;
}

type SettingsSwitchOrigin = 'known' | 'address';

interface SettingsSwitchRequest {
  connection: ConnectionSettings;
  origin: SettingsSwitchOrigin;
}

/**
 * Safe localized reason for a failed Settings connection switch. Preserves
 * unreachable wording for actual network/timeout failures and surfaces only
 * explicit user-facing errors without leaking raw internal messages or secrets.
 */
function switchConnectionErrorMessage(error: unknown, origin: SettingsSwitchOrigin): string {
  if (
    error instanceof ConnectionUserFacingError ||
    error instanceof InfrastructureTargetGoneError ||
    error instanceof ServiceVersionError
  ) {
    return error.message;
  }
  if (
    serviceUnreachable(error instanceof Error ? error : undefined) ||
    error instanceof ServiceTimeoutError ||
    (error instanceof Error && error.name === 'AbortError')
  ) {
    return origin === 'address'
      ? t`Could not switch. Nothing answered at this address.`
      : t`Could not switch. That agent did not answer.`;
  }
  if (error instanceof TransportError && (error.status === 401 || error.status === 403)) {
    return t`The connected service did not accept this viewer’s access token.`;
  }
  return t`Could not switch agent service`;
}

/** Where this app talks to the agent, its versions, and the other agents to switch to. */
export function ConnectionsSettings() {
  const navigate = useNavigate();
  const { settings, managedConnection, managedConnectionReady, forget, rename, readOnly } =
    useConnectionSettings();
  const knownConnections = useKnownConnections();
  const managedContext = useMemo(
    () => ({ managedConnection, managedConnectionReady }),
    [managedConnection, managedConnectionReady],
  );
  const switchConnection = useSwitchConnection();
  const runtime = useConnectionRuntime();
  const [address, setAddress] = useState<string>();
  const [adding, setAdding] = useState(false);
  const [renaming, setRenaming] = useState<KnownConnection>();
  const [removing, setRemoving] = useState<KnownConnection>();
  const removeAgent = useMutation({
    mutationFn: async (connection: KnownConnection) => {
      const removed = await forget(connection);
      return { connection, removed };
    },
    onSuccess: ({ connection, removed }) => {
      const removedKey = knownConnectionKey(connection);
      setRemoving((current) =>
        current && knownConnectionKey(current) === removedKey ? undefined : current,
      );
      if (removed) {
        announce(t`Removed ${ph({ name: connectionName(connection) })}`, AFTER_DIALOG);
      }
    },
  });
  const connectionSwitch = useMutation({
    mutationFn: ({ connection }: SettingsSwitchRequest) =>
      switchConnection(connection, { navigateToWorkspace: false }),
    onSuccess: (result, { connection }) => {
      if (result.status !== 'applied') return;
      announce(
        t`Switched to ${ph({ name: connection.label?.trim() || hostOf(connection.endpoint) })}`,
      );
    },
  });

  const draft = address ?? settings.endpoint;
  const addressDirty = address !== undefined && address.trim() !== settings.endpoint;
  const addressError = addressDirty ? endpointError(draft) : undefined;
  const others = knownConnections.filter(
    (connection) => !matchesKnownConnection(connection, settings, managedContext),
  );
  const transport = connectionTransport(Boolean(settings.infrastructure?.route));
  const pendingTarget = connectionSwitch.isPending
    ? connectionSwitch.variables?.connection
    : undefined;

  const saveAddress = () => {
    if (addressError) return;
    connectionSwitch.mutate(
      { connection: { endpoint: normalizeEndpoint(draft.trim()) }, origin: 'address' },
      {
        onSuccess: (result) => {
          if (result.status === 'applied') setAddress(undefined);
        },
      },
    );
  };
  const manageAgents = () => void navigate('/?intent=connect');

  return (
    <div>
      <SettingsSectionHeading
        title={t`Connection`}
        info={t`Where this app reaches ${agent}. It reconnects to the last address when it opens.`}
      />
      <SettingsRow
        title={t`Address`}
        htmlFor="connection-address"
        dirty={addressDirty}
        error={addressError}
      >
        <Input
          aria-invalid={Boolean(addressError) || undefined}
          autoCapitalize="off"
          autoCorrect="off"
          className={cn(CONNECTION_FIELD, 'font-mono text-ellipsis')}
          disabled={readOnly || connectionSwitch.isPending}
          id="connection-address"
          inputMode="url"
          onChange={(event) => {
            if (connectionSwitch.error && connectionSwitch.variables?.origin === 'address') {
              connectionSwitch.reset();
            }
            setAddress(event.target.value);
          }}
          spellCheck={false}
          data-hint={draft}
          value={draft}
        />
      </SettingsRow>
      <SettingsRow
        title={t`Transport`}
        htmlFor="connection-transport"
        info={t`How the app reaches the agent. Set by where the app runs: Direct in a browser, Bridge in the desktop app, SSH for an Infrastructure route.`}
      >
        <Select value={transport}>
          <SelectTrigger className={SELECT_TRIGGER} id="connection-transport">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end">
            {TRANSPORTS.map((option) => (
              <SelectItem
                disabled={option.value !== transport}
                key={option.value}
                data-hint={option.detail}
                value={option.value}
              >
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </SettingsRow>
      <SettingsRow title={t`Interface`}>
        <span className="font-mono text-menu font-medium">
          {interfaceVersion() ? `v${interfaceVersion()}` : t`Unknown`}
        </span>
      </SettingsRow>
      <SettingsRow
        title={t`Runtime`}
        error={runtime.unreachable ? t`${agent} did not answer.` : undefined}
      >
        <span className="min-w-0 truncate text-xs" data-hint={runtime.status.detail}>
          <StatusIndicator label={runtime.status.label} tone={runtime.status.tone} />
        </span>
        {runtime.version ? (
          <span className="mr-1 ml-0.5 font-mono text-menu font-medium">v{runtime.version}</span>
        ) : null}
        {runtime.unreachable ? (
          <Button
            className="h-auto shrink-0 p-0 text-xs"
            disabled={runtime.checking}
            onClick={runtime.recheck}
            size="xs"
            variant="link"
          >
            {runtime.checking ? t`Retrying` : t`Retry`}
          </Button>
        ) : (
          <Button disabled={runtime.checking} onClick={runtime.recheck} size="sm" variant="outline">
            {t`Check again`}
          </Button>
        )}
      </SettingsRow>
      {runtime.degradations.length ? (
        <SettingsRow
          title={t`Unavailable features`}
          info={t`What this agent cannot do on this connection.`}
        >
          <Popover>
            <PopoverTrigger asChild>
              <Button size="sm" variant="outline">
                {plural(runtime.degradations.length, { one: '# feature', other: '# features' })}
              </Button>
            </PopoverTrigger>
            <PopoverContent
              align="start"
              aria-label={t`Not available on this agent`}
              className="w-72 max-w-(--radix-popover-content-available-width) p-0 text-xs"
              collisionPadding={16}
            >
              <p className="px-3 pt-2.5 pb-1.5 font-medium text-foreground">
                {t`Not available on this agent`}
              </p>
              <ul className="grid pb-1.5">
                {runtime.degradations.map((feature) => (
                  <li className="truncate px-3 py-1 text-muted-foreground" key={feature}>
                    {feature}
                  </li>
                ))}
              </ul>
            </PopoverContent>
          </Popover>
        </SettingsRow>
      ) : null}

      <div className={cn('w-full', SETTINGS_COLUMN)} data-row-keys="" onKeyDown={rowArrowKeyDown}>
        <SettingsGroupLabel
          actions={
            <IconButton
              icon={<ManageIcon />}
              label={t`Manage agents…`}
              onClick={manageAgents}
              size="sm"
            />
          }
          addLabel={t`Add an agent…`}
          onAdd={readOnly ? undefined : () => setAdding(true)}
        >
          {t`Switch to`}
        </SettingsGroupLabel>
        <ItemList label={t`Agents to switch to`}>
          {others.map((connection) => {
            const rowKey = knownConnectionKey(connection);
            const name = connectionName(connection);
            const host = hostOf(connection.endpoint);
            const availability = AVAILABILITY[connection.availability.state];
            const local =
              connection.source === 'managed' ||
              connection.infrastructure?.targetId === 'local' ||
              (connection.infrastructure === undefined && isLoopbackAddress(connection.endpoint));
            const pending = matchesKnownConnection(connection, pendingTarget, managedContext);
            return (
              <ItemRow
                actions={
                  <>
                    <IconButton
                      icon={<EditIcon />}
                      label={t`Rename ${name}`}
                      onClick={() => setRenaming(connection)}
                      size="sm"
                    />
                    {!readOnly && connection.source === 'recent' ? (
                      <IconButton
                        icon={<DeleteIcon />}
                        label={t`Remove ${name}`}
                        onClick={() => {
                          removeAgent.reset();
                          setRemoving(connection);
                        }}
                        size="sm"
                      />
                    ) : null}
                    <DropdownMenu modal={false}>
                      <NamedTooltip label={t`More for ${name}`}>
                        <DropdownMenuTrigger asChild>
                          <IconButton
                            icon={<MoreIcon />}
                            label={t`More for ${name}`}
                            size="sm"
                            tooltip={false}
                          />
                        </DropdownMenuTrigger>
                      </NamedTooltip>
                      <DropdownMenuContent
                        align="end"
                        className="min-w-48"
                        onKeyDown={menuAcceleratorKeyDown}
                      >
                        <DropdownMenuItem
                          data-accelerator="C"
                          onSelect={() =>
                            void copyText(connection.endpoint).then(
                              () => toast.success(t`Address copied`),
                              () => toast.error(t`Could not copy the address`),
                            )
                          }
                        >
                          <CopyIcon aria-hidden="true" />
                          <JumpLabel label={t`Copy address`} letter="C" />
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem data-accelerator="M" onSelect={manageAgents}>
                          <ManageIcon aria-hidden="true" />
                          <JumpLabel label={t`Manage agents…`} letter="M" />
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </>
                }
                icon={
                  local ? (
                    <LaptopIcon className="size-[0.9375rem]" />
                  ) : (
                    <ServerIcon className="size-[0.9375rem]" />
                  )
                }
                key={rowKey}
                meta={
                  <span className="font-mono" data-hint={connection.endpoint}>
                    {host}
                  </span>
                }
                slot={
                  <Button
                    aria-label={t`Switch to ${name}`}
                    disabled={
                      readOnly ||
                      connectionSwitch.isPending ||
                      connection.availability.state === 'unavailable'
                    }
                    onClick={() =>
                      connectionSwitch.mutate({
                        connection: {
                          endpoint: connection.endpoint,
                          label: connection.label,
                          location: connection.location,
                          infrastructure: connection.infrastructure,
                          token: connection.token,
                        },
                        origin: 'known',
                      })
                    }
                    size="sm"
                    data-hint={
                      connection.availability.state === 'unavailable'
                        ? t`${name} is offline`
                        : undefined
                    }
                    variant="outline"
                  >
                    {pending ? t`Switching…` : t({ message: 'Switch', context: 'verb' })}
                  </Button>
                }
                status={
                  <span
                    className="min-w-0 truncate text-xs"
                    data-hint={`${agentAvailabilityLabel(connection.availability, false)}: ${connection.availability.detail}`}
                  >
                    <StatusIndicator label={availability.label} tone={availability.tone} />
                  </span>
                }
                title={<span>{name}</span>}
              />
            );
          })}
          {others.length === 0 ? (
            <p className="flex h-11 items-center border-b border-border/70 px-2 text-xs text-muted-foreground">
              {t`No other agents saved. Add one to switch between them.`}
            </p>
          ) : null}
        </ItemList>
        {connectionSwitch.error && connectionSwitch.variables?.origin === 'known' ? (
          <div
            className="mt-2 flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 text-xs"
            role="alert"
          >
            <span className="min-w-0 leading-snug whitespace-normal break-words text-destructive">
              {switchConnectionErrorMessage(connectionSwitch.error, 'known')}
            </span>
            <Button
              className="h-auto shrink-0 p-0 text-xs"
              disabled={connectionSwitch.isPending}
              onClick={() => connectionSwitch.mutate(connectionSwitch.variables!)}
              size="xs"
              variant="link"
            >
              {t`Retry`}
            </Button>
          </div>
        ) : null}
      </div>

      <SaveBar
        count={addressDirty ? 1 : 0}
        invalid={Boolean(addressError)}
        error={
          addressDirty &&
          connectionSwitch.error &&
          connectionSwitch.variables?.origin === 'address'
            ? switchConnectionErrorMessage(connectionSwitch.error, 'address')
            : undefined
        }
        label={t`New address, saving switches to it`}
        onDiscard={() => {
          setAddress(undefined);
          if (connectionSwitch.variables?.origin === 'address') {
            connectionSwitch.reset();
          }
        }}
        onSave={saveAddress}
        saving={connectionSwitch.isPending && connectionSwitch.variables?.origin === 'address'}
      />
      <AddAgentDialog
        known={knownConnections}
        onAdd={(connection, name) => {
          const result = rename(connection, name);
          if (result.ok) announce(t`Added ${ph({ name: name.trim() })}`, AFTER_DIALOG);
          return result;
        }}
        onOpenChange={setAdding}
        open={adding}
      />
      <RenameAgentDialog
        connection={renaming}
        known={knownConnections}
        onOpenChange={(open) => {
          if (!open) setRenaming(undefined);
        }}
        onRename={(name) => {
          if (!renaming) return;
          const result = rename(renaming, name);
          if (result.ok) announce(t`Renamed to ${ph({ name: name.trim() })}`, AFTER_DIALOG);
          return result;
        }}
      />
      <RemoveAgentDialog
        connection={
          removing ? { endpoint: removing.endpoint, name: connectionName(removing) } : undefined
        }
        error={
          removeAgent.error
            ? safeConnectionRemovalError(
                removeAgent.error,
                t`Could not remove ${ph({
                  target: removing ? connectionName(removing) : vocab.agent,
                })}`,
              )
            : undefined
        }
        onOpenChange={(open) => {
          if (!open && !removeAgent.isPending) {
            setRemoving(undefined);
            removeAgent.reset();
          }
        }}
        onRemove={() => {
          if (!removing || removeAgent.isPending) return;
          removeAgent.mutate(removing);
        }}
        pending={removeAgent.isPending}
      />
    </div>
  );
}
