import { createComponentImplementation } from '@a2ui/react/v0_9';
import { CommonSchemas } from '@a2ui/web_core/v0_9';
import type { LanguageModelPreset, SourceProviderId } from '@clio/core/v3';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { ModelSelectorLogo } from '@/components/ai-elements/model-selector';
import { useConnectors } from '@/hooks/use-connectors';
import { useRepository } from '@/hooks/use-repository';
import { useSourceSignIn, useSourceSignInWorkspace } from '@/lib/a2ui/source-sign-in-context';
import { connectionScope } from '@/lib/connection-scope';
import { useSendConversationMessage } from '@/lib/conversation-message-sender';
import { providerDisplayName, providerLogoId } from '@/lib/provider-presentation';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { ConnectCard, ConnectCardRow, type ConnectCardItem } from './connect-card';
import { ConnectorLogo } from './connector-need-rows';
import { McpSignInDialog } from './mcp-sign-in';
import { providerActionStageLabel, useProviderActions } from './provider-actions';
import { ProviderAuthPanel } from './provider-auth-panel';
import { providerActionError } from './provider-setup-state';
import { sourceProviderTagline } from './a2ui-source-sign-in';
import { SecretStorePostureNotice } from './secret-store-posture-notice';
import { SourceProviderLogo } from './source-provider-logo';
import { ph, t } from '@lingui/core/macro';

const KNOWN_SOURCE_PROVIDERS = new Set<string>([
  'local',
  'sftp',
  'google_drive',
  'globus',
  'github',
  'obsidian',
  'ndp',
  's3',
]);

const SIGN_IN_PROVIDERS = new Set(['google_drive', 'globus', 'github', 'ndp'] as const);
type SignInProvider = 'google_drive' | 'globus' | 'github' | 'ndp';
function isSignInProvider(id: string): id is SignInProvider {
  return SIGN_IN_PROVIDERS.has(id as SignInProvider);
}

const connectCardItemSchema = z
  .object({
    id: z
      .string()
      .min(1)
      .describe(
        // i18n-ignore: agent-facing A2UI schema description
        'Storage provider ID (e.g. "google_drive", "github"), model provider ID (e.g. "copilot"), or remote MCP connector ID.',
      ),
    kind: z
      .enum(['source', 'mcp', 'provider'])
      .optional()
      .describe(
        // i18n-ignore: agent-facing A2UI schema description
        'Whether this item is a storage source, a model provider, or a remote MCP server.',
      ),
    // i18n-ignore: agent-facing A2UI schema description
    name: z.string().min(1).optional().describe('Human-readable app or connector name.'),
    // i18n-ignore: agent-facing A2UI schema description
    description: z.string().optional().describe('Short one-line description shown when not yet connected.'),
    // i18n-ignore: agent-facing A2UI schema description
    connected: z.boolean().optional().describe('Fallback connected state when live status is unavailable.'),
  })
  .strict();

// oxlint-disable-next-line react/only-export-components
export const connectCardSchema = z
  .object({
    title: CommonSchemas.DynamicString.optional().describe(
      // i18n-ignore: agent-facing A2UI schema description
      'Optional heading above the connector rows (defaults to "Connectors that could help").',
    ),
    items: z
      .array(connectCardItemSchema)
      .min(1)
      .max(20)
      // i18n-ignore: agent-facing A2UI schema description
      .describe('Connectors or storage sources to offer with Connect / Use actions.'),
    accessibility: CommonSchemas.AccessibilityAttributes.optional(),
    weight: z.number().optional(),
  })
  .strict()
  .describe(
    // i18n-ignore: agent-facing A2UI schema description
    'Card listing remote MCP servers or storage sources with real app icons, human names, descriptions or Connected status, and Connect (click for the in-app browser, Shift-click for system browser) or Use buttons.',
  );

/**
 * One model-provider row inside the shared `ConnectCard`: real provider icon,
 * name, live status, in-place sign-in (with inline device code and click /
 * Shift-click links), flipping to Connected with an optional follow-up action
 * such as Resend or Manage.
 */
export function ProviderConnectRow({
  providerId,
  providerLabel,
  preset: presetProp,
  description,
  onResend,
  resending = false,
  connectedActionLabel,
  onConnectedAction,
}: {
  providerId: string;
  providerLabel?: string;
  preset?: LanguageModelPreset;
  description?: string;
  onResend?: () => void;
  resending?: boolean;
  connectedActionLabel?: string;
  onConnectedAction?: () => void;
}) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const configuration = useQuery({
    queryKey: queryKeys.languageModelConfiguration(settings.endpoint, connectionScope(settings)),
    queryFn: ({ signal }) => repository.languageModelConfiguration(signal),
    enabled: Boolean(settings.endpoint) && !presetProp,
  });
  const preset =
    presetProp ?? configuration.data?.presets.find((row) => row.id === providerId);
  const displayName =
    providerLabel ?? (preset ? providerDisplayName(preset, preset.label) : providerId);
  const actions = useProviderActions({
    presetId: providerId,
    apiBase: preset?.api_base ?? '',
    preset,
  });
  const [signedInHere, setSignedInHere] = useState(false);
  const wasWaiting = useRef(false);
  const isOauthOrSubscription =
    !preset || preset.auth_method === 'subscription' || preset.auth_method === 'oauth';
  const authState = actions.authStatus.data?.state;
  const isWaiting = Boolean(actions.authFlow || actions.stage);

  useEffect(() => {
    if (isWaiting) {
      wasWaiting.current = true;
    }
    if (
      authState === 'complete' ||
      authState === 'signed_in' ||
      (wasWaiting.current && !isWaiting && preset?.is_authenticated)
    ) {
      setSignedInHere(true);
    }
  }, [authState, isWaiting, preset?.is_authenticated]);

  const connected = Boolean(preset?.is_authenticated) || signedInHere;
  const failure = actions.stage ? undefined : providerActionError(actions, { name: displayName });
  const stageLine = actions.stage
    ? providerActionStageLabel(actions.stage)
    : actions.authFlow
      ? t`Waiting for you to sign in…`
      : undefined;

  const detail =
    actions.authFlow || failure ? (
      <div className="flex flex-col gap-2">
        {actions.authFlow ? (
          <ProviderAuthPanel
            authFlow={actions.authFlow}
            authPaste={actions.authPaste}
            completeError={actions.completeAuthentication.error?.message}
            completePending={actions.completeAuthentication.isPending}
            launchError={actions.authLaunchError}
            onComplete={() => actions.completeAuthentication.mutate()}
            onLaunchError={actions.setAuthLaunchError}
            onPasteChange={actions.setAuthPaste}
            onStartOver={(options) => {
              actions.setAuthPaste('');
              actions.completeAuthentication.reset();
              actions.authenticate.mutate({
                method:
                  actions.authFlow?.device && !actions.authFlow.browser ? 'device' : 'browser',
                external: options?.external,
              });
            }}
            pollingState={authState}
            providerLabel={displayName}
            startOverPending={actions.authenticate.isPending}
          />
        ) : null}
        {failure ? (
          <p className="text-xs text-destructive" role="alert">
            {failure}
          </p>
        ) : null}
      </div>
    ) : undefined;

  const useHandler = onResend ?? onConnectedAction;
  const useLabel = connectedActionLabel ?? (onResend ? t`Retry` : undefined);

  const item: ConnectCardItem = {
    id: providerId,
    name: displayName,
    icon: (
      <ModelSelectorLogo
        className="size-5 rounded-none bg-transparent"
        provider={providerLogoId(providerId)}
      />
    ),
    description: stageLine ?? description ?? t`Sign in to use this model provider`,
    connected,
    connectedLabel: t`Connected`,
    connecting: isWaiting,
    connectingLabel: actions.authFlow ? t`Waiting…` : t`Signing in…`,
    connectLabel: isOauthOrSubscription ? t`Sign in` : t({ message: 'Check', context: 'verb' }),
    onConnect: ({ external }) => {
      if (isOauthOrSubscription) {
        if (actions.authenticate.isPending) return;
        actions.authenticate.mutate({ method: 'browser', external });
      } else {
        if (actions.handshake.isPending) return;
        actions.handshake.mutate();
      }
    },
    showUse: Boolean(useHandler),
    useLabel,
    useDisabled: Boolean(onResend && resending),
    onUse: useHandler,
    detail,
  };

  return <ConnectCardRow item={item} />;
}

/**
 * Shared Connect Card for one or more model providers (failed replies,
 * composer model chip, and Your profile).
 */
export function ProviderConnectCard({
  providers,
  title = null,
  className,
}: {
  providers: ReadonlyArray<{
    id: string;
    label?: string;
    preset?: LanguageModelPreset;
    description?: string;
    onResend?: () => void;
    resending?: boolean;
    connectedActionLabel?: string;
    onConnectedAction?: () => void;
  }>;
  title?: string | null;
  className?: string;
}) {
  return (
    <div className="grid gap-2">
      <SecretStorePostureNotice />
      <ConnectCard className={className} title={title}>
        {providers.map((entry) => (
          <ProviderConnectRow
            connectedActionLabel={entry.connectedActionLabel}
            description={entry.description}
            key={entry.id}
            onConnectedAction={entry.onConnectedAction}
            onResend={entry.onResend}
            preset={entry.preset}
            providerId={entry.id}
            providerLabel={entry.label}
            resending={entry.resending}
          />
        ))}
      </ConnectCard>
    </div>
  );
}

const ClioConnectCardApi = {
  name: 'clio.connect-card.v1',
  schema: connectCardSchema,
} as const;

// oxlint-disable-next-line react/only-export-components
export const ClioConnectCardCatalogComponent = createComponentImplementation(
  ClioConnectCardApi,
  ({ props }) => {
    const repository = useRepository();
    const { settings } = useConnectionSettings();
    const scope = connectionScope(settings);
    const queryClient = useQueryClient();
    const openSourceSignIn = useSourceSignIn();
    const workspaceId = useSourceSignInWorkspace();
    const sendMessage = useSendConversationMessage();
    const connectorsQuery = useConnectors();
    const connectors = connectorsQuery.data ?? [];
    const [dismissed, setDismissed] = useState(false);
    const [activeMcp, setActiveMcp] = useState<{ id: string; name: string } | null>(null);

    const hasSource = props.items.some(
      (item) => item.kind === 'source' || (!item.kind && KNOWN_SOURCE_PROVIDERS.has(item.id)),
    );
    const storageProviders = useQuery({
      queryKey: ['a2ui-connect-card-providers', scope],
      queryFn: ({ signal }) => repository.storageProviders(signal),
      enabled: hasSource,
      staleTime: 10_000,
    });

    if (dismissed) return null;

    const providerItems = props.items.filter((item) => item.kind === 'provider');
    const nonProviderItems = props.items.filter((item) => item.kind !== 'provider');

    const rows: ConnectCardItem[] = nonProviderItems.map((item) => {
      const isSource =
        item.kind === 'source' || (!item.kind && KNOWN_SOURCE_PROVIDERS.has(item.id));
      if (isSource) {
        const provider = storageProviders.data?.providers.find((row) => row.id === item.id);
        const displayName = item.name ?? provider?.name ?? item.id;
        const connected =
          provider?.authenticated !== undefined ? provider.authenticated : Boolean(item.connected);
        return {
          id: item.id,
          name: displayName,
          icon: <SourceProviderLogo provider={item.id as SourceProviderId} size="card" />,
          description: item.description ?? sourceProviderTagline(item.id),
          connected,
          connectedLabel: provider?.account_name
            ? t`Connected as ${ph({ account: provider.account_name })}`
            : undefined,
          onConnect: isSignInProvider(item.id)
            ? () => {
                if (openSourceSignIn && storageProviders.data?.clio_id && workspaceId) {
                  openSourceSignIn({
                    clioId: storageProviders.data.clio_id,
                    workspaceId,
                    provider: item.id as SignInProvider,
                  });
                }
              }
            : undefined,
          onUse: sendMessage
            ? () => sendMessage(t`Use ${ph({ name: displayName })}.`)
            : undefined,
        };
      }

      const connector = connectors.find((row) => row.id === item.id || row.name === item.id);
      const displayName = item.name ?? connector?.name ?? item.id;
      const connected =
        connector !== undefined ? connector.state.status === 'ready' : Boolean(item.connected);
      return {
        id: item.id,
        name: displayName,
        icon: (
          <ConnectorLogo
            className="size-6"
            connector={connector ?? { id: item.id, name: displayName, logo_url: null }}
          />
        ),
        description: item.description ?? connector?.description ?? t`Remote MCP connector`,
        connected,
        onConnect: () => setActiveMcp({ id: connector?.id ?? item.id, name: displayName }),
        onUse: sendMessage
          ? () => sendMessage(t`Use ${ph({ name: displayName })}.`)
          : undefined,
      };
    });

    const title = typeof props.title === 'string' ? props.title : undefined;
    const hasPendingSignIn = rows.some((row) => !row.connected) || providerItems.length > 0;

    return (
      <div
        className="grid w-full min-w-0 gap-2"
        style={typeof props.weight === 'number' ? { flex: props.weight, minWidth: 0 } : undefined}
      >
        {hasPendingSignIn ? <SecretStorePostureNotice /> : null}
        <ConnectCard items={rows} onDismiss={() => setDismissed(true)} title={title}>
          {providerItems.map((item) => (
            <ProviderConnectRow
              description={item.description}
              key={item.id}
              providerId={item.id}
              providerLabel={item.name}
            />
          ))}
        </ConnectCard>
        {activeMcp ? (
          <McpSignInDialog
            name={activeMcp.id}
            onClose={() => setActiveMcp(null)}
            onConnected={() => {
              void queryClient.invalidateQueries({ queryKey: ['a2ui-connect-card-providers', scope] });
            }}
            title={activeMcp.name}
          />
        ) : null}
      </div>
    );
  },
);
