import { useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@clio/view-kit/react/button';
import { usePeerActions } from '@/hooks/use-peer-actions';
import { usePluginCatalog } from '@/hooks/use-session-agent';
import { vocab } from '@/lib/brand-vocabulary';
import {
  ExternalAgentRequestError,
  useExternalAgents,
  useExternalAgentsLock,
} from '@/lib/external-agents';
import { AddIcon, DeleteIcon, RefreshIcon } from '@clio/view-kit/react/icon-vocabulary';
import { listedPeers, lockedSentence, peerFailure, type Peer, type PeerField } from '@/lib/peers';
import { pluginNameResolver } from '@/lib/plugin-presentation';
import { ROW_STATE_WRAP } from '@/lib/settings-fold';
import { DialogFrame } from '@clio/view-kit/react/dialog-frame';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { ItemList } from './primitives/item-row';
import { StateView } from '@clio/view-kit/react/state-view';
import { PeerDetailsDialog } from './settings-peer-details';
import { PeerDialog } from './settings-peer-dialog';
import { PeerRow } from './settings-peer-row';
import { SettingsGroupLabel } from './settings-row';
import { SettingsSectionHeading } from './settings-section-heading';
import { ph, t } from '@lingui/core/macro';

const { agent } = vocab;

type Open =
  | { kind: 'add' }
  | { kind: 'details'; peer: Peer }
  | { kind: 'change'; peer: Peer; field?: PeerField }
  | { kind: 'remove'; peer: Peer };

/** Peers: the agents outside this one that its conversations can hand work to. */
export function PeersSettings() {
  const query = useExternalAgents();
  const catalog = usePluginCatalog();
  const actions = usePeerActions();
  const [open, setOpen] = useState<Open>();
  // The list says when someone fixed the peers. A refused change says so too, for a service
  // whose list does not, and the page stays read-only from then.
  const lockSource = useExternalAgentsLock();
  const [refusedAs, setLocked] = useState<string>();
  const locked = refusedAs ?? (lockSource ? lockedSentence(lockSource) : undefined);
  const page = useRef<HTMLDivElement>(null);
  const addButton = useRef<HTMLButtonElement>(null);
  const peers = useMemo(() => listedPeers(query.data), [query.data]);
  const pluginName = useMemo(
    () => pluginNameResolver(catalog.data?.plugins, undefined),
    [catalog.data?.plugins],
  );
  const notOffered =
    query.error instanceof ExternalAgentRequestError &&
    [404, 405, 501].includes(query.error.status);
  const close = () => {
    actions.change.reset();
    setOpen(undefined);
  };
  // The open peer as the list has it now: a new card is taken with its details open.
  const openPeer =
    open && open.kind !== 'add'
      ? (peers.find((peer) => peer.key === open.peer.key) ?? open.peer)
      : undefined;
  const lock = (reason: string) => {
    setLocked(reason);
    close();
  };
  const saved = (peer: Peer | undefined, added: boolean) => {
    close();
    if (!peer) return;
    // The control that opened the form may be gone with the problem it solved.
    requestAnimationFrame(() =>
      page.current
        ?.querySelector<HTMLElement>(
          `[data-peer="${CSS.escape(peer.key)}"] [data-slot="item-row-trigger"]`,
        )
        ?.focus(),
    );
    if (!peer.availability.available)
      toast.warning(t`${ph({ peer: peer.title })} was saved, but it can’t be used yet`, {
        description: t`The list says why.`,
      });
    else if (added)
      toast.success(t`${ph({ peer: peer.title })} was added`, {
        description: t`A conversation can add it from its list of plugins.`,
      });
    else toast.success(t`${ph({ peer: peer.title })} was saved`);
  };
  const removing = open?.kind === 'remove' ? open.peer : undefined;
  const removalError = actions.remove.error ? peerFailure(actions.remove.error) : undefined;

  return (
    <div className="min-w-0" ref={page}>
      <SettingsSectionHeading
        info={t`Agents outside ${agent} that a conversation can hand work to: an agent at an address, or a program on ${agent}’s computer. Plugins bring some, scripts define some, and you can add your own. Add a peer to a conversation from its list of plugins.`}
        title={t`Peers`}
      />
      {locked ? (
        <StateView className={ROW_STATE_WRAP} kind="unavailable" size="row" title={locked} />
      ) : null}
      <SettingsGroupLabel
        actions={
          notOffered ? undefined : (
            <>
              <IconButton
                disabled={query.isFetching}
                icon={<RefreshIcon />}
                label={t`Check the peers again`}
                onClick={() => void query.refetch()}
                size="sm"
              />
              <Button
                disabled={Boolean(locked)}
                className="text-foreground"
                onClick={() => setOpen({ kind: 'add' })}
                ref={addButton}
                size="sm"
                type="button"
                variant="outline"
              >
                <AddIcon aria-hidden="true" />
                {t`Add a peer`}
              </Button>
            </>
          )
        }
      >
        {t`Agents to hand work to`}
      </SettingsGroupLabel>
      <ItemList label={t`Peers`}>
        {query.isPending ? <StateView kind="loading" size="row" title={t`Loading peers…`} /> : null}
        {notOffered ? (
          <StateView
            className={ROW_STATE_WRAP}
            kind="unavailable"
            size="row"
            title={t`This service doesn’t offer peers.`}
          />
        ) : query.error ? (
          <StateView
            action={{ label: t`Retry`, onClick: () => void query.refetch() }}
            className={ROW_STATE_WRAP}
            kind="error"
            size="row"
            title={t`Peers could not be loaded`}
          />
        ) : null}
        {query.data && !peers.length ? (
          <StateView kind="empty" size="row" title={t`No peers yet`} />
        ) : null}
        {peers.map((peer) => (
          <PeerRow
            key={peer.key}
            locked={Boolean(locked)}
            onEdit={(field) => setOpen({ kind: 'change', peer, field })}
            onOpen={() => setOpen({ kind: 'details', peer })}
            onRemove={() => {
              actions.remove.reset();
              setOpen({ kind: 'remove', peer });
            }}
            peer={peer}
            pluginName={pluginName}
          />
        ))}
      </ItemList>
      {open?.kind === 'details' && openPeer ? (
        <PeerDetailsDialog
          actions={actions}
          locked={Boolean(locked)}
          onLocked={lock}
          onChange={
            !locked && openPeer.editable.size
              ? () => setOpen({ kind: 'change', peer: openPeer })
              : undefined
          }
          onClose={close}
          peer={openPeer}
          pluginName={pluginName}
        />
      ) : null}
      {open?.kind === 'add' || open?.kind === 'change' ? (
        <PeerDialog
          actions={actions}
          focusField={open.kind === 'change' ? open.field : undefined}
          onClose={close}
          onLocked={lock}
          onSaved={(peer) => saved(peer, open.kind === 'add')}
          peer={openPeer}
        />
      ) : null}
      <DialogFrame
        alert
        confirm={{
          label: t`Remove`,
          pending: actions.remove.isPending,
          pendingLabel: t`Removing…`,
          tone: 'destructive',
          disabled: actions.remove.isPending,
          onConfirm: () => {
            if (!removing) return;
            actions.remove.mutate(removing.name, {
              onSuccess: () => {
                close();
                toast.success(t`${ph({ peer: removing.title })} was removed`);
                // Its row is gone, so focus has nowhere to return to.
                requestAnimationFrame(() => addButton.current?.focus());
              },
              onError: (error) => {
                const refused = peerFailure(error);
                if (refused.locked) lock(refused.text);
              },
            });
          },
        }}
        icon={<DeleteIcon className="size-4" />}
        onOpenChange={(next) => {
          if (!next && !actions.remove.isPending) close();
        }}
        open={Boolean(removing)}
        title={t`Remove ${ph({ peer: removing?.title ?? '' })}?`}
      >
        <p className="text-pretty text-muted-foreground">
          {removing?.tokenSet
            ? t`Conversations that use this peer keep working without it. Its saved token is removed too.`
            : t`Conversations that use this peer keep working without it.`}
        </p>
        {removalError ? (
          <p className="mt-2 text-xs text-destructive" role="alert">
            {removalError.text}
          </p>
        ) : null}
      </DialogFrame>
    </div>
  );
}
