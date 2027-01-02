import type { PendingInteraction } from '@clio/core/v3';
import { ShieldAlertIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import type { secretsQuestion } from '@/lib/workspace-limits';
import { AskBody, AskCard, AskError, AskSection } from './ask-card';
import { BinaryAsk } from './ask-binary';
import { pendingInteractionDomId } from './interaction-control';
import type { ClioPendingInteractionsProps } from './pending-interactions';
import { WorkspaceRemedies } from './workspace-refusal';
import { t } from '@lingui/core/macro';

/**
 * A command waits, since the service's own secrets would be open to it. No answer opens them: the
 * person does one of the remedies and has the same call tried again, or runs it themselves.
 */
export function SecretsOpenCard({
  alsoAsked,
  asked,
  askedBy,
  disabled,
  interaction,
  onResponse,
  responseError,
}: {
  /** That other conversations wait for the same answer. */
  alsoAsked?: ReactNode;
  asked: NonNullable<ReturnType<typeof secretsQuestion>>;
  /** Who asked, when it is not the conversation on screen. */
  askedBy?: string;
  disabled?: boolean;
  interaction: PendingInteraction;
  onResponse: ClioPendingInteractionsProps['onResponse'];
  responseError?: Error;
}) {
  return (
    <AskCard
      data-interaction-kind="permission"
      data-question="secrets-open"
      icon={ShieldAlertIcon}
      id={pendingInteractionDomId(interaction.id)}
      kind="permission"
      title={asked.headline}
      titleText={asked.headline}
      wrapTitle
    >
      <AskBody>
        <AskSection className="mt-1 grid gap-3 text-menu [overflow-wrap:anywhere]">
          {asked.again ? (
            <p className="text-warning" role="status">{t`They are still open. Nothing was run.`}</p>
          ) : null}
          <p>{asked.text}</p>
          {alsoAsked ? <p className="text-muted-foreground">{alsoAsked}</p> : null}
          {askedBy ? <p className="text-muted-foreground">{t`Asked by ${askedBy}`}</p> : null}
          <WorkspaceRemedies command={asked.command} refusal={asked} />
        </AskSection>
      </AskBody>
      <AskError error={responseError} />
      <BinaryAsk
        accept={{
          label: t`Try again`,
          onChoose: () => onResponse(interaction, { action: 'allow' }),
        }}
        decline={{
          label: t`Go on without it`,
          onChoose: () => onResponse(interaction, { action: 'deny' }),
        }}
        disabled={disabled}
        label={asked.headline}
      />
    </AskCard>
  );
}
