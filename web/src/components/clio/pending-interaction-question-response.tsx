import type { PendingInteraction, PendingInteractionResponse } from '@clio/core/v3';
import {
  embedsQuestionSurface,
  usesSurfaceQuestionNotice,
} from '@clio/view-kit/a2ui/question-navigation';
import { answerWord, binaryPair } from '@/lib/binary-answers';
import { AskButton, AskError, AskOptions, AskSubject } from './ask-card';
import { BinaryAsk } from './ask-binary';
import { AskComment } from './ask-comment';
import { respondFromControl } from './interaction-control';
import { useComposerAnswer } from './question-card-model';
import { useQuestionAnswer, useQuestionDraftValue } from './question-answer-context';
import { QuestionBundleResponse } from './question-bundle-response';
import { bundleQuestions } from './question-bundle';
import { QuestionChoiceRows, QuestionWriteIn } from './question-choice-card';
import { StructuredQuestionResponse, UrlConsentResponse } from './question-interaction-forms';
import { QuestionResponseFrame, type QuestionFrameCard } from './question-response-frame';
import { QuestionSurface } from './question-surface';
import { SurfaceQuestionNotice } from './surface-question-notice';
import { t } from '@lingui/core/macro';

const QUESTION_ACTIONS = new Set(['answer', 'cancel']);

/**
 * One question on the ask card. A single choice answers on click or its
 * number; several choices are checked and submitted together; a written
 * answer goes in the card's field, or in the composer when it can carry it.
 */
export function QuestionResponse(props: {
  interaction: PendingInteraction;
  disabled?: boolean;
  ownerLabel?: string;
  responseError?: Error;
  showOwner: boolean;
  showFullPrompt?: boolean;
  card?: QuestionFrameCard;
  onResponse: (
    interaction: PendingInteraction,
    response: PendingInteractionResponse,
  ) => Promise<void>;
}) {
  const { interaction, disabled, onResponse, responseError } = props;
  const answerState = useQuestionAnswer();
  const [answer, setAnswer] = useQuestionDraftValue(interaction.id, 'answer', '');
  const [comment, setComment] = useQuestionDraftValue(interaction.id, 'comment', '');
  const [multiSelection, setMultiSelection] = useQuestionDraftValue(
    interaction.id,
    'multiSelection',
    [],
  );
  const composer = useComposerAnswer(interaction);
  const surfaceId = interaction.source.surface_id;
  const surface = surfaceId
    ? (answerState?.surfaces?.[`${interaction.owner_session_id}:${surfaceId}`] ??
      answerState?.surfaces?.[surfaceId])
    : undefined;
  if (bundleQuestions(interaction).length) return <QuestionBundleResponse {...props} />;
  if (usesSurfaceQuestionNotice(interaction, surface))
    return <SurfaceQuestionNotice {...props} rawSurface={surface} />;
  if (interaction.payload?.mode === 'url') return <UrlConsentResponse {...props} />;
  if (interaction.payload?.mode === 'form' && interaction.payload.fields?.length)
    return <StructuredQuestionResponse {...props} />;

  const choices = (interaction.payload?.options ?? []).map((option) => ({
    value: option.value || option.label,
    label: option.label,
    description: option.description,
    recommended: option.recommended,
  }));
  const multi = interaction.payload?.question_kind === 'multi_choice';
  const actions = interaction.actions ?? [];
  const canAnswer = actions.includes('answer');
  const allowsWriting = choices.length === 0 || interaction.payload?.allow_freeform === true;
  // A written answer goes in the composer; the card keeps its own field only
  // where no composer can carry it.
  const writesHere = allowsWriting && !composer.available;
  const unknown = actions.filter((action) => !QUESTION_ACTIONS.has(action));
  const respond = (response: PendingInteractionResponse) =>
    respondFromControl(onResponse(interaction, response));
  const note = comment.trim();
  const withNote = (selectedOptions: string[]): PendingInteractionResponse => ({
    action: 'answer',
    selected_options: selectedOptions,
    ...(note ? { answer: note } : {}),
  });
  const label = interaction.prompt ?? interaction.title;
  // Two choices where one is the way out (Yes/No, Approve/Decline) are the buttons themselves,
  // unless they say what they mean or one is recommended: then the choice rows show it.
  const explained = choices.some((choice) => choice.description?.trim() || choice.recommended);
  const pair = canAnswer && !multi && !explained ? binaryPair(choices) : undefined;
  return (
    <QuestionResponseFrame
      {...props}
      allowsComposer={canAnswer && allowsWriting}
      composerOnly={choices.length === 0}
      formDeclines={Boolean(pair)}
    >
      {embedsQuestionSurface(interaction) ? <QuestionSurface interaction={interaction} /> : null}
      <AskError error={responseError} />
      {!canAnswer ? (
        <AskSubject>{t`Input controls are not available yet.`}</AskSubject>
      ) : pair ? (
        <BinaryAsk
          accept={{
            label: answerWord(pair.accept.label),
            onChoose: () => onResponse(interaction, withNote([pair.accept.value])),
            title: pair.accept.description,
          }}
          decline={{
            label: answerWord(pair.decline.label),
            onChoose: () => onResponse(interaction, withNote([pair.decline.value])),
            title: pair.decline.description,
          }}
          disabled={disabled}
          label={label ?? t`Answer`}
        />
      ) : choices.length ? (
        <QuestionChoiceRows
          choices={choices}
          disabled={disabled}
          label={label}
          mode={multi ? 'multi' : 'answer'}
          onChoose={(value) =>
            multi
              ? setMultiSelection((current) =>
                  current.includes(value)
                    ? current.filter((item) => item !== value)
                    : [...current, value],
                )
              : respond(withNote([value]))
          }
          selected={multiSelection}
        />
      ) : null}
      {canAnswer && choices.length ? (
        <AskComment disabled={disabled} onValueChange={setComment} value={comment} />
      ) : null}
      {canAnswer && writesHere ? (
        <QuestionWriteIn
          disabled={disabled}
          enterKey={choices.length === 0}
          id={`${interaction.id}-answer`}
          onChange={setAnswer}
          onSubmit={() => respond({ action: 'answer', answer: answer.trim() })}
          placeholder={choices.length ? t`Or type your own answer` : t`Type your answer`}
          value={answer}
        />
      ) : null}
      {(canAnswer && multi && choices.length) || unknown.length ? (
        <AskOptions aria-label={t`Answer`}>
          {canAnswer && multi && choices.length ? (
            <AskButton
              disabled={disabled || multiSelection.length === 0}
              // i18n-ignore: key name
              hint="Enter"
              onClick={() => respond(withNote(multiSelection))}
              primary
            >
              {t`Submit`}
            </AskButton>
          ) : null}
          {unknown.map((action) => (
            <AskButton
              disabled
              key={action}
              data-hint={t`This client cannot offer "${action}" yet.`}
            >
              {action}
            </AskButton>
          ))}
        </AskOptions>
      ) : null}
    </QuestionResponseFrame>
  );
}
