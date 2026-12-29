import { GlobeIcon, TerminalIcon } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { DeleteIcon, EditIcon, InfoIcon, MoreIcon } from '@/lib/icon-vocabulary';
import { peerKindLabel, peerProblem, type Peer, type PeerField } from '@/lib/peers';
import { IconButton } from './primitives/icon-button';
import { ItemRow, ItemRowTrigger } from './primitives/item-row';
import { StatusIndicator, type StatusTone } from './primitives/status-indicator';
import { MetaGap } from './settings-schedule-fields';
import { ph, t } from '@lingui/core/macro';

const STATUS_WIDTH = 158;
const ACTIONS_WIDTH = 84;

/** Where a peer comes from, in words. */
export function peerSourceLabel(peer: Peer, pluginName: (id: string) => string): string {
  if (peer.source === 'person') return t`Added by you`;
  if (peer.source === 'script')
    return t`From the script of agent ${ph({ agentId: peer.agent.replace(/^script\//u, '') })}`;
  return t`From the plugin ${ph({ plugin: pluginName(peer.pluginId) })}`;
}

/** Whether a peer can be used now, as one status word or two. */
export function peerStatus(peer: Peer): { tone: StatusTone; label: string } {
  const { available, reason, details } = peer.availability;
  if (!available)
    return reason === 'a2a_url_missing'
      ? { tone: 'warning', label: t`Needs an address` }
      : { tone: 'warning', label: t`Can’t be used` };
  if (details?.checked === false) return { tone: 'idle', label: t`Not checked` };
  return { tone: 'success', label: t`Ready` };
}

/**
 * One peer: its name, what it is and where it comes from, and whether it can be used. A
 * peer that can't says why on the lines under it, beside the control that puts it right.
 */
export function PeerRow({
  peer,
  pluginName,
  locked,
  onOpen,
  onEdit,
  onRemove,
}: {
  peer: Peer;
  pluginName: (id: string) => string;
  /** The page is read-only. */
  locked: boolean;
  onOpen: () => void;
  onEdit: (field?: PeerField) => void;
  onRemove: () => void;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  const editable = !locked && peer.editable.size > 0;
  const removable = !locked && peer.removable;
  const status = peerStatus(peer);
  const problem = peerProblem(peer);
  const remedy =
    problem?.remedy && !locked && peer.editable.has(problem.remedy.field)
      ? problem.remedy
      : undefined;
  return (
    <div className="border-b border-border/70" data-peer={peer.key} data-slot="peer-row">
      <ItemRow
        actions={
          <>
            {editable ? (
              <IconButton
                icon={<EditIcon />}
                label={t`Change ${ph({ peer: peer.title })}`}
                onClick={() => onEdit()}
                size="sm"
              />
            ) : null}
            {removable ? (
              <IconButton
                icon={<DeleteIcon />}
                label={t`Remove ${ph({ peer: peer.title })}`}
                onClick={onRemove}
                size="sm"
              />
            ) : null}
            <DropdownMenu modal={false} onOpenChange={setMenuOpen} open={menuOpen}>
              <DropdownMenuTrigger asChild>
                <IconButton
                  icon={<MoreIcon />}
                  label={t`More for ${ph({ label: peer.title })}`}
                  size="sm"
                />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="min-w-44">
                <DropdownMenuItem onSelect={onOpen}>
                  <InfoIcon aria-hidden="true" />
                  {t`Details`}
                </DropdownMenuItem>
                {editable ? (
                  <DropdownMenuItem onSelect={() => onEdit()}>
                    <EditIcon aria-hidden="true" />
                    {t({ message: 'Change', context: 'verb: change a peer' })}
                  </DropdownMenuItem>
                ) : null}
                {removable ? (
                  <>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={onRemove} variant="destructive">
                      <DeleteIcon aria-hidden="true" />
                      {t`Remove`}
                    </DropdownMenuItem>
                  </>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
        actionsVisible={menuOpen}
        actionsWidth={ACTIONS_WIDTH}
        aria-label={`${peer.title}, ${status.label}`}
        className="border-b-0"
        foldActions
        icon={peer.protocol === 'acp' ? <TerminalIcon /> : <GlobeIcon />}
        meta={
          <>
            {peerKindLabel(peer.protocol)}
            <MetaGap />
            {peerSourceLabel(peer, pluginName)}
          </>
        }
        role="group"
        status={<StatusIndicator label={status.label} tone={status.tone} />}
        statusWidth={STATUS_WIDTH}
        title={<ItemRowTrigger onClick={onOpen}>{peer.title}</ItemRowTrigger>}
        wrapMeta
        wrapTitle
      />
      {problem ? (
        <div
          className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1.5 pr-2 pb-2.5 pl-[2.375rem] text-xs"
          data-slot="peer-problem"
        >
          <div className="min-w-0 flex-[1_1_16rem] text-pretty [overflow-wrap:anywhere]">
            <p>{problem.text}</p>
            {problem.fix ? <p className="text-muted-foreground">{problem.fix}</p> : null}
            {problem.detail ? <p className="text-muted-foreground">{problem.detail}</p> : null}
          </div>
          {remedy ? (
            <Button
              aria-label={t`${ph({ action: remedy.label })}: ${ph({ peer: peer.title })}`}
              onClick={() => onEdit(remedy.field)}
              size="sm"
              type="button"
              variant="outline"
            >
              {remedy.label}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
