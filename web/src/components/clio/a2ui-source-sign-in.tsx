import { useCallback, useContext, useState, type ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { SourceProvider, SourceProviderId } from '@clio/core/v3';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@clio/view-kit/react/dialog';
import { useRepository } from '@/hooks/use-repository';
import { useAuthSubject } from '@/hooks/use-auth-subject';
import { useConnectionSettings } from '@/providers/connection-provider';
import { vocab } from '@/lib/brand-vocabulary';
import { connectionScope } from '@/lib/connection-scope';
import type { DataSourceIntent } from '@/lib/a2ui/data-source-action';
import { SourceSignInContext, SourceSignInWorkspaceContext } from '@/lib/a2ui/source-sign-in-context';
import { useSendConversationMessage } from '@/lib/conversation-message-sender';
import { PresentationNavigation } from './presentation-navigation';
import { ConnectCard } from './connect-card';
import { SecretStorePostureNotice } from './secret-store-posture-notice';
import { SourceProviderLogo } from './source-provider-logo';
import { UnifiedAuthControl } from './unified-auth-control';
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

/** One-click ConnectCard row backed by the single unified auth control. */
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
  const sendMessage = useSendConversationMessage();
  const [expanded, setExpanded] = useState(false);
  const { subject } = useAuthSubject(`storage:${provider.id}`, {
    onReady: () => {
      setExpanded(false);
      onSignedIn?.();
    },
  });

  const isConnected = subject ? subject.state === 'ready' : Boolean(provider.authenticated);
  const isChecking = subject?.state === 'checking' || subject?.state === 'signing_in';
  const accountName = subject?.account_name || provider.account_name;

  const detail =
    expanded || isChecking || subject?.state === 'failed' || subject?.state === 'expired' ? (
      <UnifiedAuthControl
        fallbackLabel={provider.name}
        onReady={() => {
          setExpanded(false);
          onSignedIn?.();
        }}
        showPostureNotice={false}
        subjectId={`storage:${provider.id}`}
        variant="row"
      />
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
            connectedLabel: accountName
              ? t`Connected as ${ph({ account: accountName })}`
              : undefined,
            connecting: isChecking,
            onConnect: () => setExpanded(true),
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
