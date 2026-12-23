import type { PendingInteraction, PendingInteractionResponse } from '@clio/core/v3';
import { useState } from 'react';
import { AskButton, AskError, AskOptions } from './ask-card';
import { AskComment } from './ask-comment';
import { useAttentionDraft } from './attention-drafts';
import { bundleQuestions, type BundleQuestion } from './question-bundle';
import { QuestionChoiceRows, QuestionWriteIn } from './question-choice-card';
import { QuestionResponseFrame } from './question-response-frame';
import { t } from '@lingui/core/macro';

interface BundleAnswer {
  answer: string;
  comment?: string;
  selected_options: string[];
  other?: boolean;
  freeform?: string;
}
const emptyAnswer: BundleAnswer = { answer: '', selected_options: [] };

/** Several questions asked together: one page each, answers kept until the bundle is sent once. */
export function QuestionBundleResponse(props: {
  interaction: PendingInteraction;
  disabled?: boolean;
  ownerLabel?: string;
  responseError?: Error;
  showOwner: boolean;
  showFullPrompt?: boolean;
  onResponse: (
    interaction: PendingInteraction,
    response: PendingInteractionResponse,
  ) => Promise<void>;
}) {
  const questions = bundleQuestions(props.interaction);
  const [index, setIndex] = useAttentionDraft(`${props.interaction.id}:bundle-page`, 0);
  const [answers, setAnswers] = useAttentionDraft<Record<string, BundleAnswer>>(
    `${props.interaction.id}:bundle-answers`,
    () => ({}),
  );
  const [sending, setSending] = useState(false);
  const question = questions[index];
  if (!question) return null;
  const value = Object.hasOwn(answers, question.id) ? answers[question.id]! : emptyAnswer;
  const isComplete = (question: BundleQuestion) => {
    const answer = Object.hasOwn(answers, question.id) ? answers[question.id] : undefined;
    return Boolean(answer && (answer.selected_options.length > 0 || answer.answer.trim()));
  };
  const complete = questions.filter(isComplete).length;
  const disabled =
    props.disabled || sending || !(props.interaction.actions ?? []).includes('answer');
  let otherValue = '__clio_other__';
  while (question.options.some((option) => option.value === otherValue)) otherValue += '_';
  const other = value.other || (!value.selected_options.length && Boolean(value.answer));
  const selection = value.selected_options[0] ?? (other ? otherValue : '');
  const setValue = (value: BundleAnswer) =>
    setAnswers((answers) => ({ ...answers, [question.id]: value }));
  const last = index === questions.length - 1;
  const submit = async () => {
    if (complete !== questions.length || disabled) return;
    setSending(true);
    try {
      await props.onResponse(props.interaction, {
        action: 'answer',
        metadata: {
          answers: Object.fromEntries(
            Object.entries(answers).map(([id, answer]) => [
              id,
              {
                answer: answer.selected_options.length
                  ? (answer.comment ?? '').trim()
                  : answer.answer.trim(),
                selected_options: answer.selected_options,
              },
            ]),
          ),
        },
      });
    } catch {
      // The tray owns the response error; answers stay editable for a retry.
    } finally {
      setSending(false);
    }
  };
  const choices = [
    ...question.options,
    ...(question.allow_freeform && question.options.length
      ? [{ value: otherValue, label: t`Other answer` }]
      : []),
  ];
  const writesFreeform =
    !question.options.length || (question.allow_freeform && selection === otherValue);
  return (
    <QuestionResponseFrame
      {...props}
      disabled={disabled}
      heading={question.question}
      pager={{
        index,
        total: questions.length,
        onPrevious: () => setIndex(Math.max(0, index - 1)),
        onNext: () => setIndex(Math.min(questions.length - 1, index + 1)),
      }}
    >
      {choices.length ? (
        <QuestionChoiceRows
          choices={choices}
          disabled={disabled}
          label={question.question}
          mode="pick"
          onChoose={(next) =>
            setValue({
              ...value,
              answer: next === otherValue ? (value.freeform ?? '') : '',
              selected_options: next === otherValue ? [] : [next],
              other: next === otherValue,
            })
          }
          selected={[selection]}
        />
      ) : null}
      {question.options.length && !writesFreeform ? (
        <AskComment
          disabled={disabled}
          key={question.id}
          onValueChange={(text) => setValue({ ...value, comment: text })}
          value={value.comment ?? ''}
        />
      ) : null}
      {writesFreeform ? (
        <QuestionWriteIn
          disabled={disabled}
          label={question.question}
          onChange={(text) =>
            setValue({ ...value, answer: text, freeform: text, selected_options: [], other: true })
          }
          value={value.answer}
        />
      ) : null}
      <AskError error={props.responseError} />
      <AskOptions aria-label={t`Answers`}>
        {last ? (
          <AskButton
            disabled={disabled || complete !== questions.length}
            // i18n-ignore: key name
            hint="Enter"
            onClick={() => void submit()}
            primary
          >
            {sending ? t`Sending…` : t`Submit all answers`}
          </AskButton>
        ) : (
          // Filled, and on ↵, once this page has an answer; before that it only skips ahead.
          <AskButton
            disabled={disabled}
            // i18n-ignore: key name
            hint={isComplete(question) ? 'Enter' : undefined}
            onClick={() => setIndex(index + 1)}
            primary={isComplete(question)}
          >
            {t`Next question`}
          </AskButton>
        )}
        {index > 0 ? (
          <AskButton disabled={disabled} onClick={() => setIndex(index - 1)}>
            {t`Back`}
          </AskButton>
        ) : null}
      </AskOptions>
    </QuestionResponseFrame>
  );
}
