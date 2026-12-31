import type { McpSignIn } from '@clio/core/v3';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { useRepository } from '@/hooks/use-repository';
import { useAuthSubject } from '@/hooks/use-auth-subject';
import { useConnectionSettings } from '@/providers/connection-provider';
import { queryKeys } from '@/lib/query-keys';
import { connectionScope } from '@/lib/connection-scope';
import { inTauri } from '@/lib/transport/tauri-runtime';
import { receiveBrowserSignIn } from '@/tauri/oauth';
import { formatSignInError } from '@/lib/credential-location';
import { type PreparedLink, prepareLink } from '@/lib/open-link';
import { useConnector } from '@/hooks/use-connectors';
import { useSendConversationMessage } from '@/lib/conversation-message-sender';
import { ExternalLink } from '@clio/view-kit/a2ui/external-link';
import { Button } from '@clio/view-kit/react/button';
import { Input } from '@clio/view-kit/react/input';
import { Label } from '@clio/view-kit/react/label';
import { LogInIcon } from 'lucide-react';
import { ConnectCard } from './connect-card';
import { ConnectorLogo } from './connector-need-rows';
import { DialogFrame } from '@clio/view-kit/react/dialog-frame';
import { SecretStorePostureNotice } from './secret-store-posture-notice';
import { UnifiedAuthStatusBadge } from './unified-auth-control';
import { t, ph, plural } from '@lingui/core/macro';

const TERMINAL = new Set(['connected', 'denied', 'expired', 'failed', 'cancelled']);

/** One consent surface, shared by library, setup and service details. */
export function McpSignInDialog({
  name,
  title,
  onClose,
  onConnected,
}: {
  name: string;
  title?: string;
  onClose: () => void;
  onConnected?: () => void;
}) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const [initiatingScope] = useState(scope);
  const client = useQueryClient();
  const { connector } = useConnector(name);
  const sendMessage = useSendConversationMessage();
  const [started, setStarted] = useState<McpSignIn>();
  const [error, setError] = useState('');
  const [preparing, setPreparing] = useState(false);
  const [callbackUrl, setCallbackUrl] = useState('');
  const [clientId, setClientId] = useState('');
  const [clientSecret, setClientSecret] = useState('');
  const [metadataUrl, setMetadataUrl] = useState('');
  const controller = useRef<AbortController | null>(null);
  const active = useRef<McpSignIn | undefined>(undefined);
  const browser = useRef<PreparedLink | null>(null);
  const finished = useRef(false);
  const completing = useRef(false);
  const state = useQuery({
    queryKey: ['mcp-sign-in', scope, name, started?.flow_id],
    queryFn: ({ signal }) => repository.mcpSignIn(name, started!.flow_id, signal),
    enabled: Boolean(started?.flow_id) && scope === initiatingScope,
    retry: false,
    refetchInterval: (query) =>
      query.state.data && TERMINAL.has(query.state.data.state) ? false : 1000,
  });
  const flow = state.data ?? started;
  active.current = flow;
  useEffect(() => {
    if (scope !== initiatingScope) onClose();
  }, [scope, initiatingScope, onClose]);

  useEffect(
    () => () => {
      controller.current?.abort();
      browser.current?.cancel();
      const current = active.current;
      if (current && !TERMINAL.has(current.state))
        void repository.cancelMcpSignIn(name, current.flow_id).catch(() => undefined);
    },
    [name, repository],
  );

  const complete = async (url: string) => {
    const current = active.current;
    if (!current || current.state !== 'authorizing' || completing.current) return;
    completing.current = true;
    try {
      const result = await repository.completeMcpSignIn(name, current.flow_id, url);
      setStarted(result);
      client.setQueryData(['mcp-sign-in', scope, name, current.flow_id], result);
      setCallbackUrl('');
    } catch (reason) {
      setError(formatSignInError(reason, t`Could not finish signing in`) ?? t`Could not finish signing in`);
    } finally {
      completing.current = false;
    }
  };

  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const channel = new BroadcastChannel('clio-mcp-sign-in');
    channel.onmessage = (event) => {
      const current = active.current;
      if (
        event.data?.type !== 'mcp-return' ||
        typeof event.data.callback_url !== 'string' ||
        !current?.authorization_url
      )
        return;
      try {
        const returned = new URL(event.data.callback_url);
        const expected = new URL(current.authorization_url).searchParams.get('state');
        if (
          returned.origin === location.origin &&
          returned.pathname === '/oauth/mcp' &&
          expected &&
          returned.searchParams.get('state') === expected
        )
          void complete(returned.href);
      } catch {
        /* Unrelated messages cannot consume this attempt. */
      }
    };
    return () => channel.close();
    // The captured repository/connection owns this exact pending sign-in.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, repository, settings.endpoint]);

  useEffect(() => {
    if (flow?.state !== 'connected' || finished.current) return;
    finished.current = true;
    browser.current?.cancel();
    void Promise.all(
      (['mcp-configurations', 'mcp-servers', 'tools'] as const).map((key) =>
        client.invalidateQueries({ queryKey: queryKeys.key(key, settings.endpoint) }),
      ),
    );
    toast.success(t`Connected ${ph({ name: title || name })}`, {
      description: plural(flow.tools.length, {
        one: '# tool available',
        other: '# tools available',
      }),
    });
    onConnected?.();
  }, [flow, client, settings.endpoint, name, title, onConnected]);

  async function start(options?: { external?: boolean }) {
    if (scope !== initiatingScope) return;
    const external = Boolean(options?.external);
    setError('');
    setPreparing(true);
    finished.current = false;
    controller.current?.abort();
    const abort = new AbortController();
    controller.current = abort;
    browser.current?.cancel();
    // Plain click opens in CLIO's built-in browser; Shift-click opens in the person's own
    // system browser where saved passwords and password managers live.
    const reserved = inTauri() ? null : prepareLink({ external });
    browser.current = reserved;
    const begin = async (redirectUri: string) => {
      const result = await repository.startMcpSignIn(
        name,
        {
          redirect_uri: redirectUri,
          client_id: clientId || undefined,
          client_secret: clientSecret || undefined,
          client_metadata_url: metadataUrl || undefined,
        },
        abort.signal,
      );
      setClientSecret('');
      if (abort.signal.aborted) {
        void repository.cancelMcpSignIn(name, result.flow_id).catch(() => undefined);
        throw new DOMException(t`Sign-in cancelled`, 'AbortError');
      }
      setStarted(result);
      active.current = result;
      return result;
    };
    try {
      if (inTauri()) {
        await receiveBrowserSignIn({
          provider: 'mcp',
          external,
          signal: abort.signal,
          start: begin,
          complete: async (result, url) => {
            setStarted(await repository.completeMcpSignIn(name, result.flow_id, url, abort.signal));
          },
        });
      } else {
        const result = await begin(`${location.origin}/oauth/mcp`);
        if (result.authorization_url) await reserved?.open(result.authorization_url);
        else reserved?.cancel();
      }
    } catch (reason) {
      if (!abort.signal.aborted)
        setError(
          formatSignInError(reason, t`Could not start signing in`) ?? t`Could not start signing in`,
        );
      reserved?.cancel();
    } finally {
      setClientSecret('');
      setPreparing(false);
    }
  }

  const { subject: unifiedMcp } = useAuthSubject(`mcp:oauth:${name}`, {
    enabled: scope === initiatingScope,
  });
  const pending =
    preparing ||
    unifiedMcp?.state === 'checking' ||
    Boolean(flow && !TERMINAL.has(flow.state));
  const isConnected = flow?.state === 'connected' || unifiedMcp?.state === 'ready';
  const canStart = !pending && !isConnected;
  const displayName = title || connector?.name || name;
  return (
    <DialogFrame
      cancelLabel={isConnected ? t`Done` : t`Cancel`}
      description={t`Sign in with the service. Your credentials stay with this connection.`}
      icon={<LogInIcon />}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      open={scope === initiatingScope}
      title={t`Connect ${ph({ name: displayName })}`}
    >
      <div className="grid gap-3">
        {unifiedMcp ? (
          <div className="flex items-center justify-between gap-2">
            <UnifiedAuthStatusBadge state={unifiedMcp.state} />
          </div>
        ) : null}
        <SecretStorePostureNotice onOpenSettings={onClose} />
        <ConnectCard
          items={[
            {
              id: name,
              name: displayName,
              icon: (
                <ConnectorLogo
                  className="size-6"
                  connector={connector ?? { id: name, name: displayName, logo_url: null }}
                />
              ),
              description: connector?.description || t`Remote MCP connector`,
              connected: isConnected,
              connectedLabel: isConnected
                ? flow
                  ? plural(flow.tools.length, {
                      one: 'Connected, # tool available',
                      other: 'Connected, # tools available',
                    })
                  : t`Connected`
                : undefined,
              connecting: pending,
              connectLabel: flow ? t`Try signing in again` : t`Connect`,
              onConnect: (clickOptions) => void start(clickOptions),
              onUse: sendMessage
                ? () => {
                    sendMessage(t`Use ${ph({ name: displayName })}.`);
                    onClose();
                  }
                : undefined,
              detail:
                pending || flow?.authorization_url || error || flow?.error || state.error ? (
                  <div className="grid gap-2 text-xs">
                    {pending ? (
                      <p className="text-muted-foreground" role="status">
                        {flow?.state === 'authorizing'
                          ? t`Finish signing in in the browser window.`
                          : flow?.state === 'connecting'
                            ? t`Checking the MCP connection…`
                            : t`Preparing sign-in…`}
                      </p>
                    ) : null}
                    {flow?.authorization_url ? (
                      <ExternalLink
                        className="w-fit text-xs underline"
                        href={flow.authorization_url}
                        signIn
                      >
                        {t`Continue signing in`}
                      </ExternalLink>
                    ) : null}
                    {error || flow?.error || state.error ? (
                      <p className="text-destructive" role="alert">
                        {error || flow?.error || state.error?.message}
                      </p>
                    ) : null}
                  </div>
                ) : undefined,
            },
          ]}
          title={null}
        />
        {canStart ? (
          <details>
            <summary className="cursor-pointer text-muted-foreground">
              {t`Advanced sign-in settings`}
            </summary>
            <div className="grid gap-3 pt-3">
              <p className="text-muted-foreground">
                {t`Automatic registration is used when the server supports it. Enter a registered client or a published client metadata URL only if your server requires one.`}
              </p>
              <Label>
                {t`Client ID`}
                <Input
                  value={clientId}
                  onChange={(event) => setClientId(event.target.value)}
                  autoComplete="off"
                />
              </Label>
              <Label>
                {t`Client secret`}
                <Input
                  type="password"
                  value={clientSecret}
                  onChange={(event) => setClientSecret(event.target.value)}
                  autoComplete="new-password"
                />
              </Label>
              <Label>
                {t`Published client metadata URL`}
                <Input
                  type="url"
                  value={metadataUrl}
                  onChange={(event) => setMetadataUrl(event.target.value)}
                />
              </Label>
            </div>
          </details>
        ) : null}
        {flow?.state === 'authorizing' && !inTauri() ? (
          <details>
            <summary className="cursor-pointer text-muted-foreground">
              {t`Finish with a return URL`}
            </summary>
            <div className="grid gap-2 pt-2">
              <Label htmlFor="mcp-return-url">{t`Browser return URL`}</Label>
              <Input
                id="mcp-return-url"
                value={callbackUrl}
                onChange={(event) => setCallbackUrl(event.target.value)}
                autoComplete="off"
              />
              <Button
                className="w-fit"
                disabled={!callbackUrl.trim()}
                onClick={() => void complete(callbackUrl)}
              >
                {t`Finish signing in`}
              </Button>
            </div>
          </details>
        ) : null}
      </div>
    </DialogFrame>
  );
}
