import type { AgentEntry } from '@clio/core/v3';
import { BotIcon, CopyIcon, EyeIcon, FileIcon } from 'lucide-react';
import { useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Button } from '@clio/view-kit/react/button';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@clio/view-kit/react/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@clio/view-kit/react/dropdown-menu';
import type { DraftAgent } from '@/hooks/use-draft-agent-change';
import { copyText } from '@clio/view-kit/react/clipboard';
import { agentSearchTarget } from '@/lib/global-search-commands';
import { DeleteIcon, MoreIcon } from '@clio/view-kit/react/icon-vocabulary';
import { agentDisplayName } from '@/lib/plugin-presentation';
import { handleRowMenuKey, ROW_MENU_OPEN_VISIBLE } from '@clio/view-kit/a2ui/settings-row-keys';
import { cn } from '@clio/view-kit/react/cn';
import { DraftAgentCompositionView } from './agent-composition-view';
import { DetailPane } from './primitives/detail-pane';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { ItemRow } from './primitives/item-row';
import { MenuRow } from './primitives/menu-row';
import { RowConfirm } from './primitives/row-confirm';
import { Tag } from './primitives/tag';
import { plural, t } from '@lingui/core/macro';

/**
 * The muted line under an agent's name. Your agents say what they start from
 * and what they add or remove; installed agents show their description.
 */
function agentMeta(agent: AgentEntry, agents: readonly AgentEntry[]): string[] {
  const count = plural(agent.plugins.length, { one: '# package', other: '# packages' });
  if (agent.kind !== 'user') return agent.description ? [agent.description] : [count];
  const parent = agent.extends ? agentDisplayName(agent.extends, agents) : '';
  const add = agent.delta?.add ?? [];
  const remove = agent.delta?.remove ?? [];
  const added = add.join(', ');
  const removed = remove.join(', ');
  const basis = !parent
    ? agent.description || t`Yours`
    : add.length && remove.length
      ? t`Based on ${parent} and ${added}, without ${removed}`
      : add.length
        ? t`Based on ${parent} and ${added}`
        : remove.length
          ? t`Based on ${parent}, without ${removed}`
          : t`Based on ${parent}`;
  return [basis, count];
}

function MetaParts({ parts }: { parts: readonly string[] }) {
  return (
    <span className="flex min-w-0 flex-wrap gap-x-3 gap-y-0.5" data-hint={parts.join(', ')}>
      {parts.map((part, index) => (
        <span className={index ? 'shrink-0' : 'min-w-0'} key={part}>
          {part}
        </span>
      ))}
    </span>
  );
}

/**
 * One agent as an item row: bot glyph, name, what it is based on, hover
 * actions (explore, delete for yours, more) and an optional right slot (the
 * Default tag). Enter or a click on the row explores it.
 */
export function AgentRow({
  agent,
  agents,
  onPreview,
  onDelete,
  onViewSource,
  metadata,
  selected = false,
  compact = false,
  slot,
}: {
  agent: AgentEntry;
  agents: readonly AgentEntry[];
  onPreview: () => void;
  /** Deletes once the row's inline confirm says so; a promise keeps the confirm waiting. */
  onDelete?: () => unknown;
  onViewSource?: () => void;
  metadata?: ReactNode;
  selected?: boolean;
  /** Names-only compact row when a detail pane is open beside the list. */
  compact?: boolean;
  /** Right column (the Default tag). Pass `null` to keep the column empty but aligned. */
  slot?: ReactNode;
}) {
  const name = agent.name || agent.id;
  // Delete asks on the row (spec: an inline confirm, focus stays put).
  const [asking, setAsking] = useState(false);
  const confirming = asking && Boolean(onDelete);
  const open = (event: MouseEvent<HTMLDivElement>) => {
    // Buttons and menu items (portaled, but still bubbling through React) do their own thing.
    if ((event.target as Element).closest('button, a, [role="menuitem"], [role="menu"]')) return;
    if (confirming) return;
    onPreview();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.target !== event.currentTarget || confirming) return;
    if (handleRowMenuKey(event)) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      onPreview();
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && onDelete) {
      event.preventDefault();
      setAsking(true);
    }
  };
  if (compact) {
    return (
      <ItemRow
        aria-current={selected || undefined}
        className="target:bg-primary/10"
        data-agent-ref={agent.ref}
        icon={<BotIcon />}
        id={agentSearchTarget(agent.ref)}
        onClick={open}
        onKeyDown={(event) => {
          if (event.target !== event.currentTarget) return;
          if (event.key === 'Enter') {
            event.preventDefault();
            onPreview();
          }
        }}
        selected={selected}
        size="line"
        tabIndex={0}
        title={<span>{name}</span>}
      />
    );
  }
  return (
    <ItemRow
      aria-current={selected || undefined}
      className={cn('target:bg-primary/10', ROW_MENU_OPEN_VISIBLE)}
      confirm={
        confirming && onDelete ? (
          <RowConfirm
            action={t`Delete`}
            busyAction={t`Deleting…`}
            onConfirm={onDelete}
            onKeep={() => setAsking(false)}
            question={t`Delete ${name}?`}
          />
        ) : undefined
      }
      data-agent-ref={agent.ref}
      icon={<BotIcon />}
      id={agentSearchTarget(agent.ref)}
      meta={metadata ?? <MetaParts parts={agentMeta(agent, agents)} />}
      onClick={open}
      onKeyDown={onKeyDown}
      selected={selected}
      slot={slot}
      tabIndex={0}
      title={<span>{name}</span>}
      wrapMeta
      wrapTitle
      actions={
        <>
          <IconButton
            aria-pressed={selected}
            icon={<EyeIcon />}
            label={t`Explore ${name}`}
            onClick={onPreview}
          />
          {onDelete ? (
            <IconButton
              icon={<DeleteIcon />}
              label={t`Delete ${name}`}
              onClick={() => setAsking(true)}
            />
          ) : null}
          <DropdownMenu modal={false}>
            <DropdownMenuTrigger asChild>
              <IconButton icon={<MoreIcon />} label={t`More actions for ${name}`} />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="min-w-52">
              {onViewSource ? (
                <DropdownMenuItem onSelect={onViewSource}>
                  <MenuRow icon={<FileIcon />} label={t`View saved file`} />
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem
                onSelect={() =>
                  void copyText(agent.ref).then(
                    () => toast.success(t`Reference copied`, { description: agent.ref }),
                    (error: unknown) =>
                      toast.error(t`Could not copy the reference`, {
                        description: error instanceof Error ? error.message : agent.ref,
                      }),
                  )
                }
              >
                <MenuRow icon={<CopyIcon />} label={t`Copy reference`} description={agent.ref} />
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      }
    />
  );
}

function useAgentDraft(agent: AgentEntry) {
  return useState<DraftAgent>({ ref: agent.ref, delta: { add: [], remove: [] } });
}

/** An agent's resolved plugins, prompt and provenance, beside the list (detail pane). */
export function AgentPreviewPane({
  agent,
  isDefault = false,
  naming = false,
  onClose,
  onSetDefault,
  settingDefault = false,
}: {
  agent: AgentEntry;
  isDefault?: boolean;
  /** Opened by New agent: the save dialog starts open to name the variation. */
  naming?: boolean;
  onClose: () => void;
  onSetDefault?: () => void;
  settingDefault?: boolean;
}) {
  const [draft, setDraft] = useAgentDraft(agent);
  return (
    <DetailPane
      actions={
        isDefault ? (
          <Tag
            className="h-[22px] rounded-[7px] bg-hover px-2 text-xs font-normal text-foreground"
            tone="chip"
            width="auto"
          >
            {t`Default`}
          </Tag>
        ) : onSetDefault ? (
          <Button
            disabled={settingDefault}
            onClick={onSetDefault}
            size="xs"
            type="button"
            variant="outline"
          >
            {settingDefault ? t`Setting…` : t`Set as default`}
          </Button>
        ) : undefined
      }
      icon={<BotIcon />}
      onClose={onClose}
      title={agent.name || agent.id}
    >
      {agent.description ? (
        <p className="mb-3 text-ui leading-5 text-muted-foreground">{agent.description}</p>
      ) : null}
      <DraftAgentCompositionView
        draft={draft}
        embedded
        library
        naming={naming}
        onChange={setDraft}
      />
    </DetailPane>
  );
}

/**
 * The same exploration as a dialog, for hosts without room for a detail pane
 * beside their list (the private local library).
 */
export function AgentPreviewDialog({ agent, onClose }: { agent: AgentEntry; onClose: () => void }) {
  const [draft, setDraft] = useAgentDraft(agent);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="flex h-[min(48rem,calc(100dvh-var(--app-banner-offset,0px)-2rem))] flex-col gap-0 overflow-hidden p-0 sm:max-w-5xl">
        <DialogTitle className="sr-only">{agent.name || agent.ref}</DialogTitle>
        <DialogDescription className="sr-only">
          {t`Explore this agent and save a local variation.`}
        </DialogDescription>
        <DraftAgentCompositionView draft={draft} onChange={setDraft} library />
      </DialogContent>
    </Dialog>
  );
}
