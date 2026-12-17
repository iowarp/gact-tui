import type { LanguageModelPreset } from '@clio/core/v3';
import { ModelSelectorLogo } from '@/components/ai-elements/model-selector';
import { IconTile } from '@/components/reui/icon-tile';
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
} from '@/components/ui/empty';
import { useAuthPosture } from '@/hooks/use-auth-posture';
import {
  providerNeedsReauthentication,
  translateKnownProviderErrorReason,
} from '@/lib/provider-availability';
import { providerLogoId } from '@/lib/provider-presentation';
import type { ProviderGroup } from './model-picker-model';
import { ProviderSetupAction } from './provider-setup-action';
import {
  isProviderActionVaultLockedError,
  providerActionError,
  providerSetupFlow,
  providerSetupSentence,
  type ProviderActions,
} from './provider-setup-state';
import { t, ph } from '@lingui/core/macro';

interface ProviderConnectStateProps {
  group: ProviderGroup;
  preset: LanguageModelPreset | undefined;
  actions: ProviderActions;
}

/**
 * A provider that is not usable yet, in the picker's model column: its logo,
 * ONE plain sentence (its reason, or what to do), and the ONE action that
 * fixes it -- with the action's live steps while it runs and, if it fails,
 * the failure in place of the sentence.
 */
export function ProviderConnectState({ group, preset, actions }: ProviderConnectStateProps) {
  const posture = useAuthPosture();
  const flow = providerSetupFlow(group, preset);
  const storesCredentials = flow === 'api_key' || flow === 'sign_in';
  const vaultCardShown = storesCredentials && Boolean(posture.data?.locked);
  const rawFailure = actions.stage ? undefined : providerActionError(actions, group);
  // Keep the picker's locked-vault notice card as the single locked prompt instead of repeating it in red.
  const failure =
    rawFailure && vaultCardShown && isProviderActionVaultLockedError(actions)
      ? undefined
      : rawFailure;
  const refused = providerNeedsReauthentication(preset, group.failure);
  const signedIn = actions.stage
    ? actions.stage.startsWith('verifying:') || actions.stage === 'loading-models'
    : false;
  // After a finished install the provider is checked; the sentence follows the same stage as its row.
  const installed =
    flow === 'install' && (actions.stage === 'checking' || actions.stage === 'finding-models');
  return (
    <Empty className="h-full gap-4 border-0 p-6" data-slot="provider-connect-state">
      <EmptyHeader>
        <EmptyMedia>
          <IconTile aria-hidden="true" size="xl" variant="frame">
            <ModelSelectorLogo className="size-7" provider={providerLogoId(group.id)} />
          </IconTile>
        </EmptyMedia>
        <EmptyDescription
          className={failure ? 'text-destructive' : 'text-foreground'}
          data-slot="provider-connect-sentence"
          role={failure ? 'alert' : undefined}
        >
          {failure ??
            (signedIn
              ? t`Signed in to ${ph({ name: group.name })}.`
              : installed
                ? t`${ph({ name: group.name })} is installed.`
                : refused
                  ? translateKnownProviderErrorReason(
                      group.failure || preset?.status_message || '',
                      group.name,
                    )
                  : (flow === 'sign_in' ? actions.signedOutNotice : undefined) ||
                    providerSetupSentence(group, flow))}
        </EmptyDescription>
      </EmptyHeader>
      <EmptyContent className="max-w-sm">
        <ProviderSetupAction
          actions={actions}
          failed={
            group.health === 'degraded' ||
            group.health === 'unavailable' ||
            group.setupNeed === 'start'
          }
          flow={flow}
          loginLabel={refused ? t`Sign in again` : undefined}
          offerCode={preset?.provider === 'codex'}
          preset={preset}
          providerLabel={group.name}
        />
      </EmptyContent>
    </Empty>
  );
}
