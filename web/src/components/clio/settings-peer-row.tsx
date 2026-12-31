import { GlobeIcon, TerminalIcon } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@clio/view-kit/react/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@clio/view-kit/react/dropdown-menu';
import { DeleteIcon, EditIcon, InfoIcon, MoreIcon } from '@clio/view-kit/react/icon-vocabulary';
import {
  peerKindLabel,
  peerProblem,
  peerSourceLabel,
  peerStatus,
  type Peer,
  type PeerField,
} from '@/lib/peers';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { ItemRow, ItemRowTrigger } from './primitives/item-row';
import { StatusIndicator } from '@clio/view-kit/react/status-indicator';
import { TruncatedText } from './primitives/truncated-text';
import { ph, t } from '@lingui/core/macro';

const STATUS_WIDTH = 158;
const ACTIONS_WIDTH = 84;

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
            {peer.description && peer.description !== peer.title ? (
              <TruncatedText
                className="block text-foreground/80 [overflow-wrap:anywhere]"
                dir="auto"
                lines={2}
              >
                {peer.description}
              </TruncatedText>
            ) : null}
            <span className="flex flex-wrap gap-x-3.5">
              <span>
                {peerKindLabel(peer.protocol)}
                <span className="sr-only">, </span>
              </span>
              <span>{peerSourceLabel(peer, pluginName)}</span>
            </span>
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
      {peer.cardChanged ? (
        <div
          className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1.5 pr-2 pb-2.5 pl-[2.375rem] text-xs"
          data-slot="peer-card-changed"
        >
          <p className="min-w-0 flex-[1_1_16rem] text-pretty">{t`The agent changed its card.`}</p>
          <Button
            aria-label={t`See what changed: ${ph({ peer: peer.title })}`}
            onClick={onOpen}
            size="sm"
            type="button"
            variant="outline"
          >
            {t`See what changed`}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
