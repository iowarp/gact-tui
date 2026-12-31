import type { BehaviorAsk, BehaviorQuestion, PendingInteraction } from '@clio/core/v3';
import {
  PanelTopIcon,
  PencilLineIcon,
  PlugIcon,
  RepeatIcon,
  ShieldQuestionIcon,
} from 'lucide-react';
import { useState } from 'react';
import { usePluginNames } from '@/hooks/use-plugin-names';
import { behaviorName } from '@/lib/plugin-card-text';
import {
  AskBody,
  AskButton,
  AskCard,
  AskError,
  AskFacts,
  AskOptions,
  AskSection,
  type AskFact,
} from './ask-card';
import { APPROVE_TONE } from './approval-decision';
import { AskCode } from './ask-code';
import { AskComment } from './ask-comment';
import { pendingInteractionDomId, respondFromControl } from './interaction-control';
import type { ClioPendingInteractionsProps } from './pending-interactions';
import { PermissionOperationDetails } from './permission-operation-details';
import { permissionTitle } from './permission-operation-labels';
import { TechnicalDetails } from '@clio/view-kit/react/technical-details';
import { ph, t } from '@lingui/core/macro';

/** The two answers of a question that names none, as the service writes them. */
// i18n-ignore: protocol values, shown through PLAIN
const YES = 'Yes';
// i18n-ignore: protocol values, shown through PLAIN
const NO = 'No';
const PLAIN: Record<string, string> = {
  [YES]: t({ message: 'Yes', context: 'answer to an ask' }),
  [NO]: t({ message: 'No', context: 'answer to an ask' }),
};

/** An option in the author's words, or a plain Yes or No in the person's language. */
function optionText({ options }: BehaviorAsk, option: string): string {
  const plain = options.length === 2 && options.includes(YES) && options.includes(NO);
  return (plain && PLAIN[option]) || option;
}

const text = (value: unknown): string =>
  typeof value === 'string' ? value : JSON.stringify(value, null, 2);

/** The arguments a behavior changed, by name, with what they were. */
function changedArguments({ original_input: before }: BehaviorQuestion, input: unknown) {
  if (!before) return [];
  const after = (input ?? {}) as Record<string, unknown>;
  return [...new Set([...Object.keys(before), ...Object.keys(after)])]
    .filter((key) => !key.startsWith('_clio_'))
    .filter((key) => JSON.stringify(before[key]) !== JSON.stringify(after[key]))
    .map((key) => ({
      key,
      before: key in before ? text(before[key]) : undefined,
      after: key in after ? text(after[key]) : undefined,
    }));
}

/**
 * What plugins' behaviors ask about one call: each question with its own answers, who asks,
 * and what a behavior changed of the call before. The call runs only when every answer means
 * yes, and the agent reads the answer that was chosen.
 */
export function BehaviorQuestionCard({
  asked,
  askedBy,
  disabled,
  interaction,
  onResponse,
  responseError,
}: {
  asked: BehaviorQuestion;
  /** Who asked, when it is not the conversation on screen. */
  askedBy?: string;
  disabled?: boolean;
  interaction: PendingInteraction;
  onResponse: ClioPendingInteractionsProps['onResponse'];
  responseError?: Error;
}) {
  const { nameOf } = usePluginNames();
  const [comment, setComment] = useState('');
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const { questions } = asked;
  const [only] = questions;
  const single = questions.length === 1 ? only : undefined;
  const call = interaction.payload?.tool_call;
  const operation = permissionTitle(interaction, call?.tool_name);
  const by = ({ title, hook, plugin }: { title: string; hook: string; plugin: string }) => {
    const behavior = behaviorName({ title, name: hook });
    if (!plugin) return t`${behavior}, from your own settings`;
    const from = nameOf(plugin);
    return t`${behavior}, a behavior of the plugin ${from}`;
  };
  const title = single?.question || t`Your plugins ask about: ${operation}`;
  const facts: AskFact[] = [
    ...(single ? [{ label: t`Asked by`, icon: <PlugIcon />, value: by(single), wrap: true }] : []),
    ...(askedBy ? [{ label: t`In`, icon: <PlugIcon />, value: askedBy }] : []),
    ...(askedOnPage(interaction) ?? []),
    ...(replacedBy(interaction, nameOf) ?? []),
  ];
  const answer = (choices: Record<string, string>) => {
    const yes = questions.every(({ hook, approves }) => approves.includes(choices[hook]!));
    return respondFromControl(
      Promise.resolve(
        onResponse(interaction, {
          action: yes ? 'allow' : 'deny',
          ...(comment.trim() ? { answer: comment.trim() } : {}),
          metadata: { choices },
        }),
      ),
    );
  };
  const changes = changedArguments(asked, call?.input);
  const changedBy = asked.changed_by.filter(({ did }) => did === 'change');
  const answeredBy = asked.changed_by.filter(({ did }) => did === 'answer');
  return (
    <AskCard
      data-interaction-kind="permission"
      data-question="behavior"
      icon={ShieldQuestionIcon}
      id={pendingInteractionDomId(interaction.id)}
      kind="permission"
      title={title}
      titleText={title}
      wrapTitle
    >
      <AskBody>
        <AskFacts facts={facts} />
        <PermissionOperationDetails
          interaction={interaction}
          pathsInline={false}
          title={single ? undefined : operation}
        />
        {changes.length ? (
          <AskSection className="grid gap-1.5" data-slot="behavior-change">
            <p className="flex items-start gap-2">
              <PencilLineIcon
                aria-hidden="true"
                className="mt-0.5 size-4 shrink-0 text-muted-foreground"
              />
              <span className="min-w-0">
                {changedBy.length
                  ? t`Changed before it was asked, by ${changedBy.map(by).join('; ')}`
                  : t`Changed before it was asked`}
              </span>
            </p>
            {changes.map(({ key, before, after }) => (
              <dl
                className="grid min-w-0 grid-cols-[auto_minmax(0,1fr)] gap-x-2.5 gap-y-0.5"
                key={key}
              >
                <dt className="col-span-2 font-mono text-meta text-muted-foreground">{key}</dt>
                <dt className="text-muted-foreground">{t`Before`}</dt>
                <dd className="font-mono text-meta whitespace-pre-wrap [overflow-wrap:anywhere]">
                  {before ?? t`Not given`}
                </dd>
                <dt className="text-muted-foreground">{t`Now`}</dt>
                <dd className="font-mono text-meta whitespace-pre-wrap [overflow-wrap:anywhere]">
                  {after ?? t`Left out`}
                </dd>
              </dl>
            ))}
          </AskSection>
        ) : null}
        {asked.answered ? (
          <AskSection className="grid gap-1" data-slot="behavior-answer">
            <p>
              {answeredBy.length
                ? t`The tool does not run. The agent would read this in its place, from ${answeredBy.map(by).join('; ')}:`
                : t`The tool does not run. The agent would read this in its place:`}
            </p>
            <AskCode className="mt-1 ml-0" code={text(asked.result)} label={t`Answer`} />
          </AskSection>
        ) : null}
        {call?.input !== undefined ? (
          <AskSection>
            <TechnicalDetails className="text-label" title={t`Technical details`}>
              <AskCode
                className="mt-1 ml-0"
                code={JSON.stringify(call.input, null, 2)}
                copyLabel={t`Copy arguments`}
                label={t`Arguments`}
                language="json"
                name={call.tool_name ?? t`Arguments`}
              />
            </TechnicalDetails>
          </AskSection>
        ) : null}
      </AskBody>
      <AskError error={responseError} />
      <AskComment disabled={disabled} onValueChange={setComment} value={comment} />
      {single ? (
        <Options
          ask={single}
          disabled={disabled}
          numbered
          onChoose={(option) => answer({ [single.hook]: option })}
        />
      ) : (
        <>
          {questions.map((ask) => (
            <AskSection aria-label={ask.question} key={ask.hook} role="group">
              <p className="font-medium">{ask.question}</p>
              <p className="text-label text-muted-foreground">{by(ask)}</p>
              <Options
                ask={ask}
                chosen={chosen[ask.hook]}
                disabled={disabled}
                onChoose={(option) => setChosen((held) => ({ ...held, [ask.hook]: option }))}
              />
            </AskSection>
          ))}
          <AskOptions className="justify-end">
            <AskButton
              className={APPROVE_TONE}
              disabled={disabled || questions.some(({ hook }) => !chosen[hook])}
              onClick={() => answer(chosen)}
              primary
            >
              {t`Send answers`}
            </AskButton>
          </AskOptions>
        </>
      )}
    </AskCard>
  );
}

function Options({
  ask,
  chosen,
  disabled,
  numbered = false,
  onChoose,
}: {
  ask: BehaviorAsk;
  /** The answer picked so far, when several questions are sent together. */
  chosen?: string;
  disabled?: boolean;
  /** One press answers, so each has a number key. */
  numbered?: boolean;
  onChoose: (option: string) => void;
}) {
  return (
    <AskOptions aria-label={t`Answers`} className={numbered ? undefined : 'mt-1.5 ml-0'}>
      {ask.options.map((option, index) => (
        <AskButton
          aria-pressed={numbered ? undefined : chosen === option}
          className={chosen === option ? 'border-primary bg-primary/10 text-foreground' : undefined}
          disabled={disabled}
          key={option}
          number={numbered ? index + 1 : undefined}
          onClick={() => onChoose(option)}
        >
          {optionText(ask, option)}
        </AskButton>
      ))}
    </AskOptions>
  );
}

/** The plugin's tool that runs under the name of another, as a fact of any permission card. */
// oxlint-disable-next-line react/only-export-components
export function replacedBy(
  interaction: PendingInteraction,
  nameOf: (id: string) => string,
): AskFact[] | undefined {
  const other = interaction.payload?.replaced_by;
  if (!other) return undefined;
  const plugin = nameOf(other.plugin);
  const { tool } = other;
  return [
    {
      label: t`Runs instead`,
      icon: <RepeatIcon />,
      value: t`The tool ${tool} of the plugin ${plugin}`,
      wrap: true,
    },
  ];
}

/** The plugin's page the person used, when that made the call: why the card is there. */
// oxlint-disable-next-line react/only-export-components
export function askedOnPage(interaction: PendingInteraction): AskFact[] | undefined {
  const page = interaction.payload?.asked_by;
  if (!page) return undefined;
  const { title, plugin_title: plugin } = page;
  return [
    {
      label: t`Asked by`,
      icon: <PanelTopIcon />,
      value: t`The page ${ph({ title })} of the plugin ${ph({ plugin })}`,
      wrap: true,
    },
  ];
}
