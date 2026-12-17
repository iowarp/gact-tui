import { useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { ClioRepository, SourceProvider, SourceProviderId } from '@clio/core/v3';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { ExternalLink } from '@/components/ui/external-link';
import { Input } from '@/components/ui/input';
import { useRepository } from '@/hooks/use-repository';
import { useConnectionSettings } from '@/providers/connection-provider';
import { connectionScope } from '@/lib/connection-scope';
import type { DataSourceIntent } from '@/lib/a2ui/data-source-action';
import { SourceSignInContext, SourceSignInWorkspaceContext } from '@/lib/a2ui/source-sign-in-context';
import { useSendConversationMessage } from '@/lib/conversation-message-sender';
import { formatSignInError } from '@/lib/credential-location';
import { type PreparedLink, prepareLink } from '@/lib/open-link';
import { inTauri } from '@/lib/transport/tauri-runtime';
import { signInToStorage } from '@/tauri/storage-oauth';
import { PresentationNavigation } from './presentation-navigation';
import { ConnectCard, type ConnectClickOptions } from './connect-card';
import { SecretStorePostureNotice } from './secret-store-posture-notice';
import { SourceProviderLogo } from './source-provider-logo';
import { useStorageSignInPoll } from './use-storage-sign-in-poll';
import { vocab } from '@/lib/brand-vocabulary';
import { t, ph } from '@lingui/core/macro';

// oxlint-disable-next-line react/only-export-components
export function sourceProviderTagline(providerId: string): string {
  switch (providerId) {
    case 'google_drive':
      return t`Access and read files and folders from Google Drive`;
    case 'github':
      return t`Access repositories, files, and pull requests on GitHub`;
    case 'globus':
      return t`Browse collections and transfer research data through Globus`;
    case 'ndp':
      return t`Find and download datasets from National Data Platform catalogs`;
    case 'obsidian':
      return t`Read and organize notes from an Obsidian vault`;
    case 'sftp':
      return t`Connect folders on an SSH host using SFTP`;
    default:
      return t`Connect your account to access this data source`;
  }
}

/** One-click ConnectCard row for a storage provider account sign-in (OAuth or device code). */
export function SourceProviderConnectCard({
  provider,
  onSignedIn,
  onUse,
  onOpenSettings,
}: {
  provider: SourceProvider;
  onSignedIn?: () => void;
  onUse?: () => void;
  onOpenSettings?: () => void;
}) {
  const repository = useRepository();
  const sendMessage = useSendConversationMessage();
  const [signedIn, setSignedIn] = useState(false);
  const [flow, setFlow] = useState<Awaited<ReturnType<ClioRepository['startStorageAccountSignIn']>>>();
  const [callback, setCallback] = useState('');
  const active = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => active.current?.abort(), []);

  const accountRepo = {
    cancelSourceSignIn: (_workspace: string, _source: string, flowId: string) =>
      repository.cancelStorageAccountSignIn(provider.id, flowId),
    startSourceSignIn: (_workspace: string, _source: string, redirect?: string) =>
      repository.startStorageAccountSignIn(provider.id, redirect),
    completeSourceSignIn: async (_workspace: string, _source: string, flowId: string, cb: string) => ({
      ...(await repository.completeStorageAccountSignIn(provider.id, flowId, cb)),
      source_id: '',
    }),
  };

  const handleComplete = useCallback(() => {
    setSignedIn(true);
    setFlow(undefined);
    onSignedIn?.();
  }, [onSignedIn]);

  const poll = useStorageSignInPoll({
    flow: flow?.automatic_callback || flow?.user_code ? flow : undefined,
    repository: accountRepo,
    workspaceId: '',
    sourceId: '',
    onComplete: handleComplete,
    onSettled: () => setFlow(undefined),
  });

  const start = useMutation({
    mutationFn: async ({
      browserPage,
      external,
    }: {
      browserPage?: PreparedLink;
      external?: boolean;
    }) => {
      poll.clearError();
      setFlow(undefined);
      const isDeviceFlow = provider.id === 'ndp' || provider.id === 'github';
      if (inTauri() && !isDeviceFlow) {
        active.current?.abort();
        const controller = new AbortController();
        active.current = controller;
        await signInToStorage(accountRepo, '', '', provider.id, controller.signal, { external });
        if (!controller.signal.aborted) handleComplete();
        return;
      }
      try {
        const next = await repository.startStorageAccountSignIn(provider.id);
        setFlow(next);
        await browserPage?.open(next.authorization_url);
      } catch (error) {
        browserPage?.cancel();
        throw error;
      }
    },
  });

  const completeManual = useMutation({
    mutationFn: async () => {
      if (!flow) throw new Error(t`Open the sign-in page first`);
      try {
        await repository.completeStorageAccountSignIn(provider.id, flow.flow_id, callback);
      } finally {
        setCallback('');
      }
    },
    onSuccess: handleComplete,
  });

  const isConnected = signedIn || Boolean(provider.authenticated);
  const isDeviceFlow = provider.id === 'ndp' || provider.id === 'github';

  const handleConnect = ({ external }: ConnectClickOptions) => {
    start.mutate({
      external,
      browserPage: inTauri() && !isDeviceFlow ? undefined : prepareLink({ external }),
    });
  };

  const handleCancel = () => {
    active.current?.abort();
    if (flow) {
      void repository.cancelStorageAccountSignIn(provider.id, flow.flow_id).catch(() => undefined);
    }
    setFlow(undefined);
  };

  const errorMessage =
    formatSignInError(start.error || completeManual.error) || poll.error;
  const detail =
    flow || start.isPending || errorMessage ? (
      <div className="grid gap-2 text-xs">
        {flow?.user_code ? (
          <div className="space-y-1.5">
            <p className="text-foreground">
              {t`Enter this code on ${ph({ provider: provider.name })}:`}
            </p>
            <output
              aria-label={t`Sign-in code`}
              className="block w-fit select-all rounded-md bg-muted px-3 py-1.5 font-mono text-base tracking-widest"
            >
              {flow.user_code}
            </output>
          </div>
        ) : null}
        {flow?.authorization_url ? (
          <ExternalLink
            className="w-fit text-xs underline"
            href={flow.authorization_url}
            signIn
          >
            {t`Open sign-in page`}
          </ExternalLink>
        ) : null}
        {flow && (flow.automatic_callback || flow.user_code) ? (
          <p className="text-muted-foreground" role="status">
            {t`Finish signing in with ${ph({ provider: provider.name })}. ${ph({ agent: vocab.agent })} will connect automatically when you return.`}
          </p>
        ) : null}
        {flow && !flow.automatic_callback && !flow.user_code ? (
          <div className="flex items-center gap-2">
            <Input
              aria-label={t`Authorization code or redirect URL`}
              className="h-8 text-xs"
              onChange={(event) => setCallback(event.target.value)}
              placeholder={t`Paste the code or redirect URL`}
              value={callback}
            />
            <Button
              disabled={!callback.trim() || completeManual.isPending}
              onClick={() => completeManual.mutate()}
              size="sm"
              type="button"
            >
              {t`Finish`}
            </Button>
          </div>
        ) : null}
        {start.isPending || flow ? (
          <Button className="w-fit" onClick={handleCancel} size="xs" type="button" variant="ghost">
            {t`Cancel sign-in`}
          </Button>
        ) : null}
        {errorMessage ? (
          <p className="text-destructive" role="alert">
            {errorMessage}
          </p>
        ) : null}
      </div>
    ) : undefined;

  return (
    <div className="grid gap-2.5">
      {!isConnected ? <SecretStorePostureNotice onOpenSettings={onOpenSettings} /> : null}
      <ConnectCard
        items={[
          {
            id: provider.id,
            name: provider.name,
            icon: <SourceProviderLogo provider={provider.id as SourceProviderId} size="card" />,
            description: sourceProviderTagline(provider.id),
            connected: isConnected,
            connectedLabel: provider.account_name
              ? t`Connected as ${ph({ account: provider.account_name })}`
              : undefined,
            connecting: start.isPending,
            onConnect: handleConnect,
            onUse: onUse
              ? onUse
              : sendMessage
                ? () => sendMessage(t`Use ${ph({ name: provider.name })}.`)
                : undefined,
            detail,
          },
        ]}
        title={null}
      />
    </div>
  );
}

/** Keep private authorization mounted while an accepted surface changes hosts. */
export function A2uiSourceSignInHost({
  workspaceId,
  scope,
  children,
}: {
  workspaceId: string;
  /** A pending sign-in belongs to this conversation; a new scope drops it. */
  scope?: string;
  children: ReactNode;
}) {
  const [pending, setPending] = useState<{ scope?: string; intent?: DataSourceIntent }>({ scope });
  if (pending.scope !== scope) setPending({ scope });
  const intent = pending.scope === scope ? pending.intent : undefined;
  const setIntent = useCallback(
    (next: DataSourceIntent | undefined) => setPending((current) => ({ ...current, intent: next })),
    [],
  );
  return (
    <SourceSignInContext.Provider value={setIntent}>
      <SourceSignInWorkspaceContext.Provider value={workspaceId}>{children}</SourceSignInWorkspaceContext.Provider>
      {intent ? (
        <A2uiSourceSignIn
          intent={intent}
          workspaceId={workspaceId}
          onClose={() => setIntent(undefined)}
        />
      ) : null}
    </SourceSignInContext.Provider>
  );
}

/** A normal A2UI button opens the existing private, host-bound sign-in flow. */
export function A2uiSourceSignIn({
  intent,
  onClose,
  workspaceId,
}: {
  intent: DataSourceIntent | undefined;
  onClose: () => void;
  workspaceId?: string;
}) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const navigation = useContext(PresentationNavigation);
  const sendMessage = useSendConversationMessage();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const sameWorkspace = Boolean(
    intent && (workspaceId ?? navigation?.workspaceId) === intent.workspaceId,
  );
  const owner = useQuery({
    queryKey: ['a2ui-source-login', scope, intent?.clioId, intent?.provider],
    queryFn: ({ signal }) => repository.storageProviders(signal),
    enabled: sameWorkspace,
    retry: false,
    staleTime: 0,
  });
  const provider = owner.data?.providers.find((row) => row.id === intent?.provider);
  const matches = Boolean(intent && owner.data?.clio_id === intent.clioId && sameWorkspace);
  return (
    <Dialog
      open={Boolean(intent)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>
            {provider?.name
              ? t`Sign in to ${ph({ provider: provider.name })}`
              : t`Sign in to data source`}
          </DialogTitle>
          <DialogDescription>
            {t`Sign-in stays private. The agent receives status and approved source references.`}
          </DialogDescription>
        </DialogHeader>
        {!sameWorkspace ? <p role="alert">{t`Open the original workspace to sign in.`}</p> : null}
        {sameWorkspace && owner.isFetching ? (
          <p role="status">{t`Checking this connection…`}</p>
        ) : null}
        {sameWorkspace && !owner.isFetching && (!matches || owner.error) ? (
          <p role="alert">
            {t`This sign-in action could not be checked against the connected ${ph({ agent: vocab.agent })}.`}
          </p>
        ) : null}
        {matches && !owner.isFetching && (!provider || !provider.configured) ? (
          <p role="alert">{t`Sign-in for this provider is unavailable on this ${ph({ agent: vocab.agent })}.`}</p>
        ) : null}
        {matches && provider?.configured && !owner.error ? (
          <SourceProviderConnectCard
            key={`${scope}:${intent?.clioId}:${provider.id}`}
            onOpenSettings={onClose}
            provider={provider}
            onSignedIn={() => {
              void queryClient.invalidateQueries({ queryKey: ['connected-storage', scope] });
            }}
            onUse={
              sendMessage
                ? () => {
                    sendMessage(t`Use ${ph({ name: provider.name })}.`);
                    onClose();
                  }
                : undefined
            }
          />
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
