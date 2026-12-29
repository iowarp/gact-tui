import { HandshakeIcon } from 'lucide-react';
import { peerKindLabel, peerProblem, type Peer } from '@/lib/peers';
import { DialogFrame } from './primitives/dialog-frame';
import { KeyValueGrid, type KeyValueItem } from './primitives/key-value-grid';
import { peerSourceLabel, peerStatus } from './settings-peer-row';
import { t } from '@lingui/core/macro';

/** Everything the service says of one peer, with a way to change what may be changed. */
export function PeerDetailsDialog({
  peer,
  pluginName,
  onChange,
  onClose,
}: {
  peer: Peer;
  pluginName: (id: string) => string;
  /** Absent for a peer with nothing to change. */
  onChange?: () => void;
  onClose: () => void;
}) {
  const problem = peerProblem(peer);
  const items: KeyValueItem[] = [
    { label: t`Kind`, value: peerKindLabel(peer.protocol), wrap: true },
    { label: t`Comes from`, value: peerSourceLabel(peer, pluginName), wrap: true },
    { label: t`State`, value: problem?.text ?? peerStatus(peer).label, wrap: true },
  ];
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
        peer.description && peer.description !== peer.title ? peer.description : undefined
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
      <div className="@container">
        <KeyValueGrid items={items} variant="facts" />
      </div>
    </DialogFrame>
  );
}
