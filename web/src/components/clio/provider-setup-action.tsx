import type { LanguageModelPreset } from '@clio/core/v3';
import { DownloadIcon } from 'lucide-react';
import { RefreshButton } from './refresh-button';
import { useState } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { Input } from '@clio/view-kit/react/input';
import { useAuthPosture } from '@/hooks/use-auth-posture';
import { formatSignInError, isVaultLockedError } from '@/lib/credential-location';
import { usePracticeLayer } from '@/lib/school/practice/practice-layer-context';
import { cn } from '@clio/view-kit/react/cn';
import type { ProviderActionFlow } from './provider-action-flows';
import { ProviderActionSteps } from './provider-action-steps';
import { ProviderAuthPanel } from './provider-auth-panel';
import { ProviderLoginButton } from './provider-login-button';
import { SecretStorePostureNotice } from './secret-store-posture-notice';
import type { ProviderActions } from './provider-setup-state';
import { ph, t } from '@lingui/core/macro';

interface ProviderSetupActionProps {
  flow: ProviderActionFlow;
  preset: LanguageModelPreset | undefined;
  providerLabel: string;
  actions: ProviderActions;
  /** Offer logging in with a one-time code as the Log in button's second choice. */
  offerCode?: boolean;
  /** "Log in again" for a session the provider itself refuses. */
  loginLabel?: string;
  /** `center`: an empty state; `start`: under a section heading. */
  align?: 'center' | 'start';
  /** The provider was checked and failed: the check is offered "again". */
  failed?: boolean;
}

/**
 * The control for one setup flow -- key field + Connect, Log in, Install or
 * Check -- replaced by that flow's live steps while it runs, then by the
 * sign-in hand-off (browser, code, paste) while a log in waits for the
 * person. Every action goes through the shared action hook the rest of the
 * picker uses; nothing here starts on its own.
 */
export function ProviderSetupAction({
  flow,
  preset,
  providerLabel,
  actions,
  offerCode = false,
  loginLabel,
  align = 'center',
  failed = false,
}: ProviderSetupActionProps) {
  const inPractice = usePracticeLayer();
  const posture = useAuthPosture();
  const [apiKey, setApiKey] = useState(() => (inPractice ? 'sk-practice-demo-key' : ''));
  const busy = Boolean(actions.stage);
  const waitingForPerson = Boolean(actions.authFlow);

  const storesCredentials = flow === 'api_key' || flow === 'sign_in';
  const vaultCardShown = storesCredentials && Boolean(posture.data?.locked);
  const completeError =
    vaultCardShown && isVaultLockedError(actions.completeAuthentication.error)
      ? undefined
      : formatSignInError(actions.completeAuthentication.error);

  return (
    <div
      className={cn(
        'flex w-full flex-col gap-3',
        align === 'center' ? 'items-center' : 'items-start',
      )}
      data-slot="provider-setup-action"
    >
      {storesCredentials ? <SecretStorePostureNotice className="w-full text-left" /> : null}
      {actions.stage ? <ProviderActionSteps flow={flow} stage={actions.stage} /> : null}
      {waitingForPerson && actions.authFlow ? (
        <ProviderAuthPanel
          authFlow={actions.authFlow}
          authPaste={actions.authPaste}
          completeError={completeError}
          completePending={actions.completeAuthentication.isPending}
          launchError={actions.authLaunchError}
          onComplete={() => actions.completeAuthentication.mutate()}
          onLaunchError={actions.setAuthLaunchError}
          onPasteChange={actions.setAuthPaste}
          onStartOver={(options) => {
            actions.setAuthPaste('');
            actions.completeAuthentication.reset();
            actions.authenticate.mutate({
              method: actions.authFlow?.device && !actions.authFlow.browser ? 'device' : 'browser',
              external: options?.external,
            });
          }}
          pollingState={actions.authStatus.data?.state}
          providerLabel={providerLabel}
          startOverPending={actions.authenticate.isPending}
        />
      ) : busy ? null : flow === 'api_key' ? (
        <form
          className="flex w-full max-w-sm items-center gap-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            if (apiKey.trim()) actions.saveApiKey.mutate(apiKey);
          }}
        >
          <Input
            aria-label={t`${providerLabel} key`}
            autoComplete="off"
            className="h-8"
            onChange={(event) => setApiKey(event.target.value)}
            placeholder={t`Paste your ${ph({ provider: providerLabel.replace(/\s+API$/u, '') })} key`}
            type="password"
            value={apiKey}
          />
          <Button disabled={!apiKey.trim() || !preset} size="sm" type="submit">
            {t`Connect`}
          </Button>
        </form>
      ) : flow === 'sign_in' ? (
        <ProviderLoginButton
          label={loginLabel}
          onLogIn={(event) =>
            actions.authenticate.mutate({ method: 'browser', external: event.shiftKey })
          }
          onUseCode={offerCode ? () => actions.authenticate.mutate('device') : undefined}
        />
      ) : flow === 'install' ? (
        <Button onClick={() => actions.installProvider.mutate()} size="sm" type="button">
          <DownloadIcon data-icon="inline-start" />
          {t`Install`}
        </Button>
      ) : (
        <RefreshButton
          label={failed ? t`Check again` : t({ message: 'Check', context: 'verb' })}
          refreshing={actions.handshake.isPending}
          onRefresh={() => actions.handshake.mutateAsync()}
          size="sm"
          type="button"
          variant="outline"
        >
          {failed ? t`Check again` : t({ message: 'Check', context: 'verb' })}
        </RefreshButton>
      )}
    </div>
  );
}
