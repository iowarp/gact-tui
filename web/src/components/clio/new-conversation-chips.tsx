import type { AgentEntry } from '@clio/core/v3';
import {
  BotIcon,
  CheckIcon,
  ChevronDownIcon,
  LaptopIcon,
  MessageSquareIcon,
  ServerIcon,
} from 'lucide-react';
import { useId, useRef, type ComponentProps, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '@clio/view-kit/react/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@clio/view-kit/react/dropdown-menu';
import { AddIcon, ConfigureIcon } from '@clio/view-kit/react/icon-vocabulary';
import { NEW_WORKSPACE_EVENT, openMachinesMenu } from '@/lib/clio-menu-request';
import { NamedTooltip } from '@clio/view-kit/react/icon-button';
import { agentDisplayName } from '@/lib/plugin-presentation';
import { cn } from '@clio/view-kit/react/cn';
import { DEFAULT_WORKSPACE_ID, workspaceName } from '@/lib/workspace-labels';
import { ListGroupLabel } from './primitives/list-row';
import { MenuRow } from './primitives/menu-row';
import { WorkspaceMark } from './workspace-mark';
import { machineShortName } from './machines/machine-identity';
import { MachineStatusWord, MachineTile } from './machines/machine-status';
import { useMachines, useSwitchToMachine } from './machines/use-machines';
import { ph, plural, t } from '@lingui/core/macro';

const chipClass =
  'h-6 min-w-0 gap-1.5 rounded-md px-1.5 text-ui font-normal text-foreground hover:bg-hover aria-expanded:bg-hover';

/** A compact menu trigger: icon, a truncating name, an optional note and a chevron. */
function ChipTrigger({
  icon,
  label,
  note,
  className,
  ...props
}: Omit<ComponentProps<typeof Button>, 'children'> & {
  icon: ReactNode;
  label: string;
  note?: ReactNode;
}) {
  return (
    <Button className={cn(chipClass, className)} size="sm" variant="ghost" {...props}>
      <span aria-hidden="true" className="[&_svg]:size-3.5">
        {icon}
      </span>
      <span className="min-w-0 truncate">{label}</span>
      {note}
      <ChevronDownIcon aria-hidden="true" className="size-3 text-muted-foreground" />
    </Button>
  );
}

export interface DraftWorkspaceOption {
  id: string;
  display_name: string;
}

/** The same mark the left bar shows: a chat bubble for Conversations. */
function draftWorkspaceIcon(id: string) {
  return id === DEFAULT_WORKSPACE_ID ? <MessageSquareIcon /> : <WorkspaceMark id={id} />;
}

/** Where the draft will be created; choosing another workspace moves the draft there. */
export function DraftWorkspaceChip({
  workspaces,
  workspaceId,
  disabled,
  onSelect,
}: {
  workspaces: readonly DraftWorkspaceOption[];
  workspaceId: string;
  disabled?: boolean;
  onSelect: (workspaceId: string) => void;
}) {
  const current = workspaces.find((item) => item.id === workspaceId);
  const label = current ? workspaceName(current) : workspaceId;
  const groupId = useId();
  return (
    <DropdownMenu modal={false}>
      <NamedTooltip label={label}>
        <DropdownMenuTrigger asChild>
          <ChipTrigger
            aria-label={t`Conversation workspace: ${label}`}
            className="max-w-44 shrink"
            disabled={disabled}
            icon={draftWorkspaceIcon(workspaceId)}
            label={label}
          />
        </DropdownMenuTrigger>
      </NamedTooltip>
      <DropdownMenuContent align="start" className="clio-scrollbar [scrollbar-gutter:auto]! w-64">
        <DropdownMenuGroup aria-labelledby={groupId}>
          <ListGroupLabel id={groupId}>{t`Workspaces`}</ListGroupLabel>
          <DropdownMenuRadioGroup
            value={workspaceId}
            onValueChange={(id) => {
              if (id !== workspaceId) onSelect(id);
            }}
          >
            {workspaces.map((item) => (
              <DropdownMenuRadioItem key={item.id} value={item.id}>
                <MenuRow icon={draftWorkspaceIcon(item.id)} label={workspaceName(item)} />
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => window.dispatchEvent(new Event(NEW_WORKSPACE_EVENT))}>
          <MenuRow icon={<AddIcon />} label={t`New workspace…`} />
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function changeCount(changes: number) {
  return plural(changes, { one: '# change', other: '# changes' });
}

function AgentGroup({
  title,
  agents,
  defaultRef,
}: {
  title: string;
  agents: readonly AgentEntry[];
  defaultRef?: string;
}) {
  const id = useId();
  if (!agents.length) return null;
  return (
    <DropdownMenuGroup aria-labelledby={id}>
      <ListGroupLabel id={id}>{title}</ListGroupLabel>
      {agents.map((agent) => (
        <DropdownMenuRadioItem key={agent.ref} value={agent.ref}>
          <MenuRow
            icon={<BotIcon />}
            label={agent.name || agent.id}
            description={agent.description || undefined}
            tag={agent.ref === defaultRef ? { text: t`Default` } : undefined}
          />
        </DropdownMenuRadioItem>
      ))}
    </DropdownMenuGroup>
  );
}

/**
 * The agent the draft will run, chosen from installed agents and the user's
 * own; changes made in the Agent window show beside its name.
 */
export function DraftAgentChip({
  agents,
  agentsError,
  pending = agents === undefined,
  agentRef,
  defaultRef,
  changes = 0,
  disabled,
  onSelect,
}: {
  agents?: readonly AgentEntry[];
  agentsError?: string;
  pending?: boolean;
  agentRef: string;
  defaultRef?: string;
  changes?: number;
  disabled?: boolean;
  onSelect: (ref: string) => void;
}) {
  const navigate = useNavigate();
  const installed = agents?.filter((agent) => agent.kind !== 'user') ?? [];
  const own = agents?.filter((agent) => agent.kind === 'user') ?? [];
  const label = agentRef
    ? agentDisplayName(agentRef, agents)
    : pending
      ? t`Loading agents…`
      : agentsError
        ? t`Agents unavailable`
        : t`Default agent`;
  const unavailable = pending || Boolean(agentsError && !agents?.length);
  const changed = changes > 0 ? changeCount(changes) : undefined;
  return (
    <DropdownMenu modal={false}>
      <NamedTooltip label={agentsError || label}>
        <DropdownMenuTrigger asChild>
          <ChipTrigger
            aria-label={
              changed
                ? t`Conversation agent: ${label}, ${changed}`
                : t`Conversation agent: ${label}`
            }
            // On a narrow row the agent's name truncates before anything else.
            className="max-w-56 shrink-[100]"
            disabled={disabled || unavailable}
            icon={<BotIcon />}
            label={label}
            note={
              changed ? (
                <span className="shrink-0 text-meta text-primary">{changed}</span>
              ) : undefined
            }
          />
        </DropdownMenuTrigger>
      </NamedTooltip>
      <DropdownMenuContent align="start" className="clio-scrollbar [scrollbar-gutter:auto]! w-80">
        <DropdownMenuRadioGroup
          value={agentRef}
          onValueChange={(ref) => {
            if (ref !== agentRef) onSelect(ref);
          }}
        >
          <AgentGroup title={t`Installed agents`} agents={installed} defaultRef={defaultRef} />
          {installed.length && own.length ? <DropdownMenuSeparator /> : null}
          <AgentGroup title={t`Your agents`} agents={own} defaultRef={defaultRef} />
        </DropdownMenuRadioGroup>
        {installed.length || own.length ? <DropdownMenuSeparator /> : null}
        <DropdownMenuItem onSelect={() => void navigate('/settings/plugins')}>
          <MenuRow icon={<AddIcon />} label={t`Browse the marketplace…`} />
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * Opens the Agent window, where plugins, prompt and tools are
 * changed. On a narrow draft it folds to its gear, named by its tooltip.
 */
export function DraftCustomizeChip({
  changes = 0,
  disabled,
  onCustomize,
}: {
  changes?: number;
  disabled?: boolean;
  onCustomize: () => void;
}) {
  return (
    <NamedTooltip label={t`Customize the agent`}>
      <Button
        aria-label={
          changes
            ? t`Customize the agent (${ph({ changes: changeCount(changes) })})`
            : t`Customize the agent`
        }
        className="h-6 gap-1.5 px-1.5 text-ui font-normal text-muted-foreground hover:text-foreground [&_svg]:size-3.5"
        disabled={disabled}
        onClick={onCustomize}
        size="sm"
        variant="ghost"
      >
        <ConfigureIcon aria-hidden="true" />
        <span className="hidden @min-[30rem]/draft:inline">{t`Customize`}</span>
      </Button>
    </NamedTooltip>
  );
}

/**
 * The machine the draft runs on: the machines the person has, each with its
 * short name, agent and state, and a way to connect another. Choosing one
 * moves the app to it.
 */
export function DraftMachineChip({ disabled }: { disabled?: boolean }) {
  const { machines, current } = useMachines();
  const switchToMachine = useSwitchToMachine();
  const groupId = useId();
  // The connect view opens once this menu has closed and let go of focus.
  const connectNext = useRef(false);
  const label = machineShortName(current.identity);
  const status = current.status.word;
  return (
    <DropdownMenu modal={false}>
      <NamedTooltip label={current.identity.where}>
        <DropdownMenuTrigger asChild>
          <ChipTrigger
            aria-label={t`Runs on: ${label}, ${status}`}
            className="max-w-44 shrink"
            disabled={disabled}
            icon={current.identity.local ? <LaptopIcon /> : <ServerIcon />}
            label={label}
          />
        </DropdownMenuTrigger>
      </NamedTooltip>
      <DropdownMenuContent
        align="start"
        className="clio-scrollbar [scrollbar-gutter:auto]! w-80 max-w-[calc(100vw-16px)]"
        onCloseAutoFocus={(event) => {
          if (!connectNext.current) return;
          connectNext.current = false;
          event.preventDefault();
          openMachinesMenu({ view: 'connect' });
        }}
      >
        <DropdownMenuGroup aria-labelledby={groupId}>
          <ListGroupLabel id={groupId}>{t`Run this conversation on`}</ListGroupLabel>
          {machines.map((machine) => (
            <NamedTooltip
              align="start"
              key={machine.identity.endpoint}
              label={machine.identity.where}
              side="left"
            >
              <DropdownMenuItem
                aria-checked={machine.current}
                className="gap-2.5 py-1.5"
                onSelect={() => switchToMachine(machine)}
                role="menuitemradio"
              >
                <MachineTile machine={machine.identity} />
                <span className="grid min-w-0 flex-1">
                  <span className="truncate text-ui">{machineShortName(machine.identity)}</span>
                  <span className="truncate text-caption text-muted-foreground">
                    {machine.identity.agent}
                  </span>
                </span>
                <MachineStatusWord status={machine.rowStatus} />
                <CheckIcon
                  aria-hidden="true"
                  className={cn('size-3.5 shrink-0', !machine.current && 'invisible')}
                />
              </DropdownMenuItem>
            </NamedTooltip>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => {
            connectNext.current = true;
          }}
        >
          <MenuRow icon={<AddIcon />} label={t`Connect a machine…`} />
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
