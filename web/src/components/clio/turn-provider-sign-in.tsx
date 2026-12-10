import type { ComponentProps } from 'react';
import { ProviderConnectCard } from './a2ui-connect-card';
import { TurnModelExhausted } from './turn-model-exhausted';

interface TurnProviderSignInProps {
  providerId: string;
  providerLabel: string;
  onResend?: () => void;
  resendLabel?: string;
  resending?: boolean;
}

/**
 * The failed turn's own way back in: the one shared Connect Card
 * (`a2ui-connect-card.tsx`), showing the provider's icon, name and live
 * status, running sign-in in place (inline device code, click/Shift-click
 * links), flipping to Connected, and offering Resend.
 */
export function TurnProviderSignIn({
  providerId,
  providerLabel,
  onResend,
  resendLabel,
  resending = false,
}: TurnProviderSignInProps) {
  return (
    <div className="mt-2 max-w-lg" data-slot="turn-provider-sign-in">
      <ProviderConnectCard
        providers={[
          {
            id: providerId,
            label: providerLabel,
            onResend,
            connectedActionLabel: resendLabel,
            resending,
          },
        ]}
      />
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
  resendLabel,
  resending,
}: {
  signInProvider?: { id: string; label: string };
  modelExhausted?: ComponentProps<typeof TurnModelExhausted>['exhausted'];
  sessionId: string;
  messageId: string;
  onResend?: () => void;
  resendLabel?: string;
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
          resendLabel={resendLabel}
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
