import { createComponentImplementation } from '@a2ui/react/v0_9';
import { CommonSchemas } from '@a2ui/web_core/v0_9';
import type { SourceProviderId } from '@clio/core/v3';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { z } from 'zod';
import { useConnectors } from '@/hooks/use-connectors';
import { useRepository } from '@/hooks/use-repository';
import { useSourceSignIn, useSourceSignInWorkspace } from '@/lib/a2ui/source-sign-in-context';
import { connectionScope } from '@/lib/connection-scope';
import { useSendConversationMessage } from '@/lib/conversation-message-sender';
import { useConnectionSettings } from '@/providers/connection-provider';
import { ConnectCard, type ConnectCardItem } from './connect-card';
import { ConnectorLogo } from './connector-need-rows';
import { McpSignInDialog } from './mcp-sign-in';
import { sourceProviderTagline } from './a2ui-source-sign-in';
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
    id: z.string().min(1).describe('Storage provider ID (e.g. "google_drive", "github") or remote MCP connector ID.'),
    kind: z.enum(['source', 'mcp']).optional().describe('Whether this item is a storage source or a remote MCP server.'),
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
    'Card listing remote MCP servers or storage sources with real app icons, human names, descriptions or Connected status, and Connect (click for CLIO browser, Shift-click for system browser) or Use buttons.',
  );

const ClioConnectCardApi = {
  name: 'clio.connect-card.v1',
  schema: connectCardSchema,
} as const;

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

    const rows: ConnectCardItem[] = props.items.map((item) => {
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
            ? t`Connected · ${ph({ account: provider.account_name })}`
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

    return (
      <div
        className="w-full min-w-0"
        style={typeof props.weight === 'number' ? { flex: props.weight, minWidth: 0 } : undefined}
      >
        <ConnectCard items={rows} onDismiss={() => setDismissed(true)} title={title} />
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
