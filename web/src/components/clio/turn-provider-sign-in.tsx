import type { ComponentProps } from 'react';
import { Link } from 'react-router-dom';
import { t } from '@lingui/core/macro';
import { Button } from '@/components/ui/button';
import { lazyExport } from '@/lib/lazy-export';
import { TurnModelExhausted } from './turn-model-exhausted';

const ProviderConnectCard = lazyExport(() => import('./a2ui-connect-card'), 'ProviderConnectCard');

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

/** Shared sign-in, provider-install and model-exhausted recovery controls beneath a failed reply line. */
export function TurnFailureRecovery({
  signInProvider,
  needsProviderInstall = false,
  modelExhausted,
  sessionId,
  messageId,
  onResend,
  resendLabel,
  resending,
}: {
  signInProvider?: { id: string; label: string };
  needsProviderInstall?: boolean;
  modelExhausted?: ComponentProps<typeof TurnModelExhausted>['exhausted'];
  sessionId: string;
  messageId: string;
  onResend?: () => void;
  resendLabel?: string;
  resending?: boolean;
}) {
  if (!signInProvider && !needsProviderInstall && !modelExhausted) return null;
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
      {needsProviderInstall && !signInProvider ? (
        <div className="mt-2">
          <Button asChild size="compact" variant="outline">
            <Link to="/settings/providers">{t`Open Models`}</Link>
          </Button>
        </div>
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
