import type { PendingInteraction } from '@clio/core/v3';
import { KeyRoundIcon } from 'lucide-react';
import { usePluginKeys } from '@/hooks/use-plugin-keys';
import { keyGoesTo, keyQuestionTitle, type AskedKey } from '@/lib/plugin-keys';
import { AskBody, AskCard, AskError, AskSection } from './ask-card';
import { BinaryAsk } from './ask-binary';
import { askedOnPage } from './behavior-question-card';
import { pendingInteractionDomId } from './interaction-control';
import type { ClioPendingInteractionsProps } from './pending-interactions';
import { ConnectionLink, KeyField, PluginPageLink } from './plugin-key-field';
import { ph, t } from '@lingui/core/macro';

/**
 * A plugin's code needs a key nobody gave yet, and waits. The key goes to the service's vault by a
 * request of its own, which answers the question: what is kept of the question has no value.
 */
export function KeyQuestionCard({
  asked: { title, signIn, ...plugin },
  askedBy,
  disabled,
  interaction,
  onResponse,
  responseError,
}: {
  asked: AskedKey;
  /** Who asked, when it is not the conversation on screen. */
  askedBy?: string;
  disabled?: boolean;
  interaction: PendingInteraction;
  onResponse: ClioPendingInteractionsProps['onResponse'];
  responseError?: Error;
}) {
  const keys = usePluginKeys(plugin);
  const typed = Boolean(keys.values[signIn.name]?.trim());
  const heading = keyQuestionTitle(title, signIn);
  const page = askedOnPage(interaction)?.[0];
  return (
    <AskCard
      data-interaction-kind="permission"
      data-question="plugin-key"
      icon={KeyRoundIcon}
      id={pendingInteractionDomId(interaction.id)}
      kind="permission"
      title={heading}
      titleText={heading}
      wrapTitle
    >
      <AskBody>
        <AskSection className="mt-1 grid gap-2 text-menu">
          <p>{t`${ph({ plugin: title })} needs it to go on, and waits for you.`}</p>
          {askedBy ? <p className="text-muted-foreground">{t`Asked by ${askedBy}`}</p> : null}
          {page ? <div className="text-muted-foreground">{page.value}</div> : null}
          {signIn.connection ? (
            <ConnectionLink signIn={signIn} />
          ) : (
            <KeyField
              disabled={disabled || keys.saving}
              error={keys.error}
              note={keyGoesTo(signIn)}
              onChange={(value) => keys.set(signIn.name, value)}
              onEnter={() => typed && void keys.save().catch(() => undefined)}
              signIn={signIn}
              value={keys.values[signIn.name] ?? ''}
            />
          )}
        </AskSection>
      </AskBody>
      <AskError error={responseError} />
      <BinaryAsk
        accept={
          signIn.connection
            ? {
                label: t`Continue`,
                onChoose: () => onResponse(interaction, { action: 'allow' }),
              }
            : { label: t`Save and continue`, disabled: !typed, onChoose: () => keys.save() }
        }
        className="mt-2"
        decline={{
          label: t`Not now`,
          onChoose: () => onResponse(interaction, { action: 'deny' }),
        }}
        disabled={disabled || keys.saving}
        enterAccepts
        label={t`Decision`}
      >
        <PluginPageLink {...plugin} />
      </BinaryAsk>
    </AskCard>
  );
}
