import { useEffect, useRef, useState, type ComponentProps } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Button } from '@/components/ui/button';
import { useRepository } from '@/hooks/use-repository';
import { RetryIcon } from '@/lib/icon-vocabulary';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useProviderActions } from './provider-actions';
import type { ProviderActionFlow } from './provider-action-flows';
import { ProviderSetupAction } from './provider-setup-action';
import { providerActionError } from './provider-setup-state';
import { TurnModelExhausted } from './turn-model-exhausted';
import { ph, t } from '@lingui/core/macro';

interface TurnProviderSignInProps {
  providerId: string;
  providerLabel: string;
  onResend?: () => void;
  resending?: boolean;
}

/**
 * The failed turn's own way back in: the SAME provider action the model
 * picker offers (shared action hook + setup control). A subscription or OAuth
 * provider -- Copilot, Codex, ALCF, and Claude Code, whose own CLI sign-in
 * the service drives -- gets "Sign in" (or "Sign in again" when already
 * signed in); anything else gets the provider check. Once sign-in finishes,
 * offers Resend directly.
 */
export function TurnProviderSignIn({
  providerId,
  providerLabel,
  onResend,
  resending = false,
}: TurnProviderSignInProps) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const configuration = useQuery({
    queryKey: queryKeys.key('language-model-configuration', settings.endpoint),
    queryFn: ({ signal }) => repository.languageModelConfiguration(signal),
  });
  const preset = configuration.data?.presets.find((row) => row.id === providerId);
  const actions = useProviderActions({
    presetId: providerId,
    apiBase: preset?.api_base ?? '',
    preset,
  });
  const [signedInHere, setSignedInHere] = useState(false);
  const wasWaiting = useRef(false);
  const flow: ProviderActionFlow =
    preset?.auth_method === 'subscription' || preset?.auth_method === 'oauth' ? 'sign_in' : 'check';
  const authState = actions.authStatus.data?.state;
  const isWaiting = Boolean(actions.authFlow || actions.stage);

  useEffect(() => {
    if (isWaiting) {
      wasWaiting.current = true;
    }
    if (
      authState === 'complete' ||
      (wasWaiting.current && !isWaiting && preset?.is_authenticated)
    ) {
      setSignedInHere(true);
    }
  }, [authState, isWaiting, preset?.is_authenticated]);

  // No catalog row here: the provider is named, and its failure stands.
  const failure = actions.stage ? undefined : providerActionError(actions, { name: providerLabel });
  const loginLabel = preset?.is_authenticated ? t`Sign in again` : t`Sign in`;

  return (
    <div className="mt-2 flex flex-col gap-1.5" data-slot="turn-provider-sign-in">
      {signedInHere && onResend ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-foreground">
            {t`Signed in to ${ph({ provider: providerLabel })}.`}
          </span>
          <Button
            disabled={resending}
            onClick={onResend}
            size="sm"
            type="button"
            variant="default"
          >
            <RetryIcon aria-hidden="true" className="size-3.5" />
            {t`Resend`}
          </Button>
        </div>
      ) : (
        <ProviderSetupAction
          actions={actions}
          align="start"
          failed={Boolean(failure)}
          flow={flow}
          loginLabel={loginLabel}
          offerCode={preset?.provider === 'codex'}
          preset={preset}
          providerLabel={providerLabel}
        />
      )}
      {failure ? (
        <p className="text-sm text-destructive" role="alert">
          {failure}
        </p>
      ) : null}
    </div>
  );
}

/** Shared sign-in and model-exhausted recovery controls beneath a failed reply line. */
export function TurnFailureRecovery({
  signInProvider,
  modelExhausted,
  sessionId,
  messageId,
  onResend,
  resending,
}: {
  signInProvider?: { id: string; label: string };
  modelExhausted?: ComponentProps<typeof TurnModelExhausted>['exhausted'];
  sessionId: string;
  messageId: string;
  onResend?: () => void;
  resending?: boolean;
}) {
  if (!signInProvider && !modelExhausted) return null;
  return (
    <div className="-mt-1 pl-[30px]">
      {signInProvider ? (
        <TurnProviderSignIn
          onResend={onResend}
          providerId={signInProvider.id}
          providerLabel={signInProvider.label}
          resending={resending}
        />
      ) : null}
      {modelExhausted ? (
        <TurnModelExhausted
          exhausted={modelExhausted}
          messageId={messageId}
          sessionId={sessionId}
        />
      ) : null}
    </div>
  );
}
