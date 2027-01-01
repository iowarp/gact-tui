import { HandshakeIcon } from 'lucide-react';
import { useEffect, useRef, type ReactNode } from 'react';
import { usePeerCardCheck, type usePeerActions } from '@/hooks/use-peer-actions';
import {
  peerCheckFailure,
  peerFailure,
  peerKindLabel,
  peerProblem,
  peerSourceLabel,
  peerStatus,
  type Peer,
} from '@/lib/peers';
import { cn } from '@clio/view-kit/react/cn';
import { DialogFrame } from '@clio/view-kit/react/dialog-frame';
import { KeyValueGrid, type KeyValueItem } from './primitives/key-value-grid';
import { PeerKeptCard } from './settings-peer-kept-card';
import { t } from '@lingui/core/macro';

/** A value and whose words it is: the person's, or the card's. */
function Sourced({ fromCard, children }: { fromCard: boolean; children: ReactNode }) {
  return (
    <span className="grid gap-0.5">
      <span className="whitespace-pre-line">{children}</span>
      <span className="text-label text-muted-foreground">
        {fromCard ? t`From its card` : t`Written by you`}
      </span>
    </span>
  );
}

/** Everything the service says of one peer, with a way to change what may be changed. */
export function PeerDetailsDialog({
  peer,
  pluginName,
  actions,
  locked,
  onChange,
  onLocked,
  onClose,
}: {
  peer: Peer;
  pluginName: (id: string) => string;
  actions: ReturnType<typeof usePeerActions>;
  /** The page is read-only. */
  locked: boolean;
  onLocked: (reason: string) => void;
  /** Absent for a peer with nothing to change. */
  onChange?: () => void;
  onClose: () => void;
}) {
  const problem = peerProblem(peer);
  const check = usePeerCardCheck();
  const { change } = actions;
  const ownA2a = peer.protocol === 'a2a' && peer.source === 'person';
  const readsCard = peer.protocol === 'a2a' && peer.source !== 'script' && Boolean(peer.card);
  const read = () => {
    change.reset();
    check.mutate({ id: peer.name });
  };
  // The list says the card changed: what is new shows without being asked for.
  const readOnOpen = useRef(readsCard && peer.cardChanged);
  useEffect(() => {
    if (!readOnOpen.current) return;
    readOnOpen.current = false;
    read();
  });
  const failure = check.error
    ? peerCheckFailure(check.error)
    : change.error
      ? peerFailure(change.error)
      : undefined;
  const items: KeyValueItem[] = [];
  // The card shows its own name and whether the agent can be used.
  const hasCard = peer.protocol === 'a2a' && Boolean(peer.keptCard ?? check.data);
  if (ownA2a && !(hasCard && peer.titleFromCard))
    items.push({
      label: t`Name`,
      value: peer.unnamed ? (
        t`Not said`
      ) : (
        <Sourced fromCard={peer.titleFromCard}>{peer.title}</Sourced>
      ),
      wrap: true,
    });
  if (ownA2a)
    items.push({
      label: t`When to use it`,
      value:
        peer.descriptionFromCard || peer.description ? (
          <Sourced fromCard={peer.descriptionFromCard}>
            {peer.descriptionFromCard ? t`What it says it does, and its skills` : peer.description}
          </Sourced>
        ) : (
          t`Not said`
        ),
      wrap: true,
    });
  items.push(
    { label: t`Kind`, value: peerKindLabel(peer.protocol), wrap: true },
    { label: t`Comes from`, value: peerSourceLabel(peer, pluginName), wrap: true },
  );
  if (!hasCard)
    items.push({ label: t`State`, value: problem?.text ?? peerStatus(peer).label, wrap: true });
  if (peer.availability.reason === 'token_given_with_run')
    items.push({ label: t`Token`, value: t`Its script gives the token with each run`, wrap: true });
  else if (peer.protocol === 'a2a')
    items.push({
      label: t`Token`,
      value: peer.tokenSet ? t`A token is saved` : t`No token`,
      wrap: true,
    });
  if (peer.protocol === 'a2a')
    items.push({
      label: t`Address`,
      value: peer.card || t`Not set`,
      mono: Boolean(peer.card),
      wrap: true,
    });
  if (peer.requiredSkills.length)
    items.push({
      label: t`Skills it must offer`,
      value: peer.requiredSkills.join(', '),
      mono: true,
      wrap: true,
    });
  if (peer.command)
    items.push({
      label: t`Program`,
      value: [peer.command, ...peer.args].join(' '),
      mono: true,
      wrap: true,
    });
  if (peer.protocol === 'acp')
    items.push({
      label: t`Works in`,
      value: peer.workspaceMode === 'worktree' ? t`A checkout of its own` : t`The folder`,
      wrap: true,
    });
  items.push(
    { label: t`Id`, value: peer.id, mono: true, wrap: true },
    // i18n-ignore: protocol names, identical in every language
    { label: t`Protocol`, value: peer.protocol.toUpperCase() },
  );
  return (
    <DialogFrame
      cancelLabel={t`Close`}
      confirm={
        onChange
          ? { label: t({ message: 'Change', context: 'verb: change a peer' }), onConfirm: onChange }
          : undefined
      }
      description={
        !ownA2a && peer.description && peer.description !== peer.title
          ? peer.description
          : undefined
      }
      icon={<HandshakeIcon className="size-4" />}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      open
      title={peer.title}
    >
      {peer.source === 'script' ? (
        <p className="mb-2 text-muted-foreground">
          {t`Only the conversations of its script can use this peer. Change it in the script.`}
        </p>
      ) : null}
      {peer.protocol === 'a2a' ? (
        <PeerKeptCard
          checking={check.isPending}
          failure={failure?.text}
          live={check.data}
          onCheck={readsCard ? read : undefined}
          peer={peer}
          take={
            ownA2a && !locked
              ? {
                  pending: change.isPending,
                  onTake: () =>
                    change.mutate(
                      { name: peer.name, changes: { refresh_card: true } },
                      {
                        // What it now keeps is what the list says: the comparison is over.
                        onSuccess: () => check.reset(),
                        onError: (error) => {
                          const refused = peerFailure(error);
                          if (refused.locked) onLocked(refused.text);
                        },
                      },
                    ),
                }
              : undefined
          }
        />
      ) : null}
      <div className={cn('@container', hasCard && 'mt-4')}>
        <KeyValueGrid items={items} variant="facts" />
      </div>
    </DialogFrame>
  );
}
