import type {
  McpServerDefinition,
  McpUserConfiguration,
  SavedMcpService,
  StructuredError,
} from '@clio/core/v3';
import {
  FolderIcon,
  GlobeIcon,
  PencilIcon,
  ServerIcon,
  TerminalIcon,
  UnplugIcon,
  type LucideIcon,
} from 'lucide-react';
import { useState, type KeyboardEvent, type MouseEvent } from 'react';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { DeleteIcon, InfoIcon, MoreIcon, RefreshIcon } from '@/lib/icon-vocabulary';
import type { McpServiceEntry } from '@/lib/mcp-service-entries';
import {
  serviceEntryTitle,
  serviceKind,
  serviceOrigin,
  serviceStatus,
  serviceTarget,
  type McpServiceKind,
} from '@/lib/mcp-service-presentation';
import { reconnectableNamespace } from '@/lib/mcp-preparation';
import { handleRowMenuKey, ROW_MENU_OPEN_VISIBLE } from '@/lib/settings-row-keys';
import { IconButton } from './primitives/icon-button';
import { ItemList, ItemRow } from './primitives/item-row';
import { ShortcutKeys } from './primitives/key-chip';
import { MenuRow } from './primitives/menu-row';
import { RowConfirm } from './primitives/row-confirm';
import { StatusIndicator } from './primitives/status-indicator';
import { useConnector, useConnectorActions, useConnectors } from '@/hooks/use-connectors';
import { ConnectorLogo } from './connector-need-rows';
import { SlotButton } from './extension-parts';
import { RefreshIndicator } from './refresh-button';
import { formatStructuredError } from './settings-tools-section';
import { ph, plural, t } from '@lingui/core/macro';

const KIND_ICONS: Record<McpServiceKind, LucideIcon> = {
  files: FolderIcon,
  commands: TerminalIcon,
  plugin: ServerIcon,
  remote: GlobeIcon,
  local: TerminalIcon,
};

export function McpServiceIcon({
  entry,
}: {
  entry: Pick<McpServiceEntry, 'server' | 'saved'> & { name?: string };
}) {
  // A service a connector starts carries that connector's logo (its id is the service name).
  const { connector } = useConnector(entry.name);
  if (connector) return <ConnectorLogo className="size-4 text-[8px]" connector={connector} />;
  const Icon = KIND_ICONS[serviceKind(entry)];
  return <Icon aria-hidden="true" />;
}

/** How many tools the entry is known to bring, or undefined while that is unknown. */
function serviceToolTotal(entry: McpServiceEntry): number | undefined {
  const server = entry.server;
  if (!server) return undefined;
  const count = Math.max(entry.tools.length, server.tools.length, server.tools_count ?? 0);
  return server.status === 'ready' || count > 0 ? count : undefined;
}

function countWords(count: number): string {
  return plural(count, { one: '# tool', other: '# tools' });
}

/**
 * The meta line: where the service comes from, its tools, and the remote host (mono).
 * Commands stay in the details pane's Connection view.
 */
export function McpServiceMeta({
  entry,
  error,
  errorReason,
}: {
  entry: McpServiceEntry;
  error?: StructuredError;
  errorReason?: string;
}) {
  const origin = serviceOrigin(entry);
  const total = serviceToolTotal(entry);
  const address = serviceTarget(entry);
  const target = address?.kind === 'url' ? address : undefined;
  const parsedError = error || errorReason ? formatStructuredError(error, errorReason) : undefined;
  const words = [
    origin,
    total === undefined ? '' : countWords(total),
    target?.short ?? '',
    parsedError?.text ?? '',
  ]
    .filter(Boolean)
    .join(', ');
  return (
    // Parts wrap onto their own lines on a narrow row, so the name keeps the width.
    <span className="flex min-w-0 flex-wrap gap-x-2.5" title={words}>
      <span className="min-w-0 break-words whitespace-normal">{origin}</span>
      {total === undefined ? null : <span className="shrink-0">{countWords(total)}</span>}
      {target ? (
        <span className="max-w-full min-w-0 truncate font-mono text-label">{target.short}</span>
      ) : null}
      {parsedError?.text ? (
        <span
          className="min-w-0 break-words whitespace-normal text-destructive"
          title={parsedError.technical ?? parsedError.text}
        >
          {parsedError.text}
        </span>
      ) : null}
    </span>
  );
}

/** A runtime-installed server (the backend names those `mcp_ext_…`) can be reconnected and disconnected. */
function runtimeServer(server: McpServerDefinition | undefined): server is McpServerDefinition {
  return Boolean(server?.id.startsWith('mcp_ext_'));
}

/**
 * Every MCP service a conversation in the chosen workspace gets — built in, from
 * the agent's plugins, and the person's own — one item row each: what it is,
 * where it comes from, its state in words, and its actions on hover.
 */
export function McpServiceList({
  entries,
  label = t`MCP servers`,
  reconnecting,
  checking,
  checkedByName,
  selectedKey,
  onDetails,
  onCheck,
  onEdit,
  onReconnect,
  onReconnectSession,
  onDisconnect,
  onRemoveSaved,
}: {
  entries: McpServiceEntry[];
  label?: string;
  /** The id of the server whose reconnect is in flight. */
  reconnecting?: string;
  /** The saved service name currently being checked. */
  checking?: string;
  /** Live probe results keyed by saved service name. */
  checkedByName?: Record<string, McpUserConfiguration>;
  /** The entry whose details are open beside the list. */
  selectedKey?: string;
  onDetails?: (entry: McpServiceEntry) => void;
  onCheck?: (service: SavedMcpService) => void;
  onEdit?: (service: SavedMcpService) => void;
  onReconnect: (server: McpServerDefinition) => void;
  /** Prepares a conversation's own server again (see `reconnectableNamespace`). */
  onReconnectSession?: (server: McpServerDefinition) => unknown | Promise<unknown>;
  /** Disconnects once the row's inline confirm says so; a promise keeps the confirm waiting. */
  onDisconnect: (server: McpServerDefinition) => unknown;
  /** Removes the saved service once the row's inline confirm says so. */
  onRemoveSaved: (service: SavedMcpService) => unknown;
}) {
  const connectors = useConnectors();
  const connectorActions = useConnectorActions();
  const connectorsById = new Map((connectors.data ?? []).map((row) => [row.id, row]));
  const rows = entries.map((entry) => {
    const server = entry.server;
    const connector = connectorsById.get(entry.name);
    const savedName = entry.saved?.name;
    const isChecking = Boolean(savedName && checking === savedName);
    const checked = savedName ? checkedByName?.[savedName] : undefined;
    const baseStatus = serviceStatus(server, connector);
    const status = isChecking
      ? { label: t`Checking…`, tone: 'running' as const }
      : !server && checked?.status === 'ready'
        ? { label: t`Ready`, tone: 'success' as const }
        : !server && checked?.error
          ? { label: t`Couldn’t start`, tone: 'error' as const, reason: checked.error }
          : baseStatus;
    const retryConnector =
      connector && connector.state.status === 'unreachable'
        ? () => connectorActions.enable.mutate(connector.id)
        : undefined;
    const reconnect =
      status.tone === 'running'
        ? undefined
        : runtimeServer(server)
          ? () => onReconnect(server)
          : server && onReconnectSession && reconnectableNamespace(server)
            ? () => void onReconnectSession(server)
            : retryConnector;
    const retrying =
      Boolean(entry.server && reconnecting === entry.server.id) ||
      (connectorActions.enable.isPending && connectorActions.enable.variables === connector?.id);
    return {
      entry,
      status,
      reconnect,
      retrying,
      failed: status.tone === 'error' && Boolean(reconnect),
    };
  });
  const anySlot = rows.some((row) => row.failed);
  return (
    <ItemList className="border-t border-border/70" label={label}>
      {rows.map(({ entry, status, reconnect, retrying, failed }) => (
        <McpServiceRow
          checking={Boolean(entry.saved && checking === entry.saved.name)}
          entry={entry}
          key={entry.key}
          onCheck={entry.saved && onCheck ? () => onCheck(entry.saved!) : undefined}
          onDetails={onDetails ? () => onDetails(entry) : undefined}
          onDisconnect={runtimeServer(entry.server) ? () => onDisconnect(entry.server!) : undefined}
          onEdit={entry.saved && onEdit ? () => onEdit(entry.saved!) : undefined}
          onReconnect={reconnect}
          onRemoveSaved={entry.saved ? () => onRemoveSaved(entry.saved!) : undefined}
          reconnecting={retrying}
          selected={selectedKey === entry.key}
          showSlot={anySlot}
          failed={failed}
          status={status}
        />
      ))}
    </ItemList>
  );
}

function McpServiceRow({
  entry,
  status,
  reconnecting,
  checking,
  selected,
  showSlot,
  failed,
  onDetails,
  onCheck,
  onEdit,
  onReconnect,
  onDisconnect,
  onRemoveSaved,
}: {
  entry: McpServiceEntry;
  status: ReturnType<typeof serviceStatus>;
  reconnecting: boolean;
  checking: boolean;
  selected: boolean;
  showSlot: boolean;
  failed: boolean;
  onDetails?: () => void;
  onCheck?: () => void;
  onEdit?: () => void;
  onReconnect?: () => void;
  onDisconnect?: () => unknown;
  onRemoveSaved?: () => unknown;
}) {
  const title = serviceEntryTitle(entry);
  // Disconnect and Remove saved ask on the row (spec: an inline confirm, focus stays put).
  const [asking, setAsking] = useState<'disconnect' | 'remove'>();
  const keep = () => setAsking(undefined);
  const askDisconnect = onDisconnect ? () => setAsking('disconnect') : undefined;
  const askRemove = onRemoveSaved ? () => setAsking('remove') : undefined;
  const confirm =
    asking === 'disconnect' && onDisconnect ? (
      <RowConfirm
        action={t`Disconnect`}
        busyAction={t`Disconnecting…`}
        onConfirm={onDisconnect}
        onKeep={keep}
        question={t`Disconnect ${ph({ name: title })}?`}
      />
    ) : asking === 'remove' && onRemoveSaved ? (
      <RowConfirm
        action={t`Remove`}
        busyAction={t`Removing…`}
        onConfirm={onRemoveSaved}
        onKeep={keep}
        question={t`Remove ${ph({ name: title })}?`}
      />
    ) : undefined;
  const open = (event: MouseEvent<HTMLDivElement>) => {
    // Buttons and menu items (portaled, but still bubbling through React) do their own thing.
    if ((event.target as Element).closest('button, a, [role="menuitem"], [role="menu"]')) return;
    if (confirm) return;
    onDetails?.();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || confirm) return;
    if (handleRowMenuKey(event)) return;
    if (event.key === 'Enter' && onDetails) {
      event.preventDefault();
      onDetails();
    } else if (event.key === 'Delete' || event.key === 'Backspace') {
      const ask = askRemove ?? askDisconnect;
      if (!ask) return;
      event.preventDefault();
      ask();
    }
  };
  const hasMenu = Boolean(
    onDetails || onCheck || onEdit || onReconnect || onDisconnect || onRemoveSaved,
  );
  const slot =
    showSlot && failed && onReconnect ? (
      <SlotButton disabled={reconnecting} label={t`Retry ${title}`} onClick={onReconnect}>
        {t`Retry`}
      </SlotButton>
    ) : null;
  return (
    <ItemRow
      actions={
        hasMenu ? (
          <>
            {onDetails ? (
              <IconButton
                aria-pressed={selected}
                icon={<InfoIcon />}
                label={t`Details for ${title}`}
                onClick={onDetails}
              />
            ) : null}
            {onReconnect && !slot ? (
              <IconButton
                aria-busy={reconnecting}
                disabled={reconnecting}
                icon={<RefreshIndicator refreshing={reconnecting} />}
                label={t`Reconnect ${title}`}
                onClick={onReconnect}
              />
            ) : null}
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <IconButton icon={<MoreIcon />} label={t`Actions for ${title}`} />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-52">
                {onDetails ? (
                  <DropdownMenuItem onSelect={onDetails}>
                    <MenuRow icon={<InfoIcon />} label={t`Details`} />
                    <ShortcutKeys className="pl-2" keys={['Enter']} variant="menu" />
                  </DropdownMenuItem>
                ) : null}
                {onReconnect ? (
                  <DropdownMenuItem disabled={reconnecting} onSelect={onReconnect}>
                    <MenuRow
                      icon={<RefreshIcon />}
                      label={failed ? t`Retry` : t`Reconnect`}
                    />
                  </DropdownMenuItem>
                ) : onCheck ? (
                  <DropdownMenuItem disabled={checking} onSelect={onCheck}>
                    <MenuRow
                      icon={<RefreshIcon />}
                      label={checking ? t`Checking…` : t`Check server`}
                    />
                  </DropdownMenuItem>
                ) : null}
                {onEdit ? (
                  <DropdownMenuItem onSelect={onEdit}>
                    <MenuRow icon={<PencilIcon />} label={t`Edit`} />
                  </DropdownMenuItem>
                ) : null}
                {askDisconnect ? (
                  <DropdownMenuItem onSelect={askDisconnect}>
                    <MenuRow icon={<UnplugIcon />} label={t`Disconnect`} />
                  </DropdownMenuItem>
                ) : null}
                {onRemoveSaved &&
                (onDetails || onCheck || onEdit || onReconnect || onDisconnect) ? (
                  <DropdownMenuSeparator />
                ) : null}
                {askRemove ? (
                  <DropdownMenuItem onSelect={askRemove}>
                    <MenuRow icon={<DeleteIcon />} label={t`Remove server`} />
                    <ShortcutKeys
                      className="shrink-0 pl-2"
                      keys={['Delete']}
                      mac={['Backspace']}
                      variant="text"
                    />
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        ) : null
      }
      actionsVisible={reconnecting || selected}
      actionsWidth={60}
      aria-current={selected || undefined}
      className={ROW_MENU_OPEN_VISIBLE}
      data-mcp-service={entry.key}
      icon={<McpServiceIcon entry={entry} />}
      meta={<McpServiceMeta entry={entry} error={status.error} errorReason={status.reason} />}
      confirm={confirm}
      onClick={onDetails ? open : undefined}
      onKeyDown={onKeyDown}
      selected={selected}
      // The slot column exists only while some row needs it, so names get the width.
      slot={showSlot ? slot : undefined}
      slotWidth={92}
      status={<StatusIndicator label={status.label} tone={status.tone} />}
      statusWidth={152}
      tabIndex={0}
      title={<span title={title}>{title}</span>}
      wrapMeta
      wrapTitle
    />
  );
}
