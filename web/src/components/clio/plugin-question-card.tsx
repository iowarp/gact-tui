import type {
  PendingInteraction,
  PluginQuestion,
  PluginQuestionAnswer,
  PluginQuestionReview,
} from '@clio/core/v3';
import { useMutation } from '@tanstack/react-query';
import { BotIcon, CircleAlertIcon, CodeIcon, ShieldQuestionIcon, SparklesIcon } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/spinner';
import { usePluginQuestion } from '@/hooks/use-plugin-question';
import { useRepository } from '@/hooks/use-repository';
import { vocab } from '@/lib/brand-vocabulary';
import {
  appliesToSentence,
  pluginOrigin,
  pluginQuestionTitle,
  problemSentences,
  type AskedPlugin,
} from '@/lib/plugin-question';
import { AskBody, AskButton, AskCard, AskError, AskOptions, AskSection } from './ask-card';
import { APPROVE_TONE } from './approval-decision';
import { AskComment } from './ask-comment';
import { GroundedMessageResponse } from './grounded-message-response';
import { pendingInteractionDomId, respondFromControl } from './interaction-control';
import type { ClioPendingInteractionsProps } from './pending-interactions';
import { PluginCard } from './plugin-card';
import { hasPluginCode, PluginCodeDialog } from './plugin-review-dialog';
import { TechnicalDetails } from './technical-details';
import { t } from '@lingui/core/macro';

const { agent } = vocab;

interface PluginQuestionCardProps {
  disabled?: boolean;
  interaction: PendingInteraction;
  onResponse: ClioPendingInteractionsProps['onResponse'];
  /** Who asked, when it is not the conversation on screen. */
  askedBy?: string;
  responseError?: Error;
}

/** The question whether to use a plugin: its card, and the person's answers. */
export function PluginQuestionCard({
  asked,
  ...props
}: PluginQuestionCardProps & { asked: AskedPlugin }) {
  return asked.question ? (
    <ReadQuestion {...props} asked={asked.question} />
  ) : (
    <UnreadQuestion {...props} asked={asked} />
  );
}

function Frame({
  children,
  interaction,
  title,
}: {
  children: ReactNode;
  interaction: PendingInteraction;
  title: string;
}) {
  return (
    <AskCard
      // What the person has to read before a yes gets the room of the dock, not the usual cap.
      className="max-h-(--ask-card-ceiling)"
      data-interaction-kind="permission"
      data-question="plugin"
      icon={ShieldQuestionIcon}
      id={pendingInteractionDomId(interaction.id)}
      kind="permission"
      title={title}
      titleText={title}
      wrapTitle
    >
      {children}
    </AskCard>
  );
}

function ReadQuestion({
  asked,
  disabled,
  interaction,
  onResponse,
  askedBy,
  responseError,
}: PluginQuestionCardProps & { asked: PluginQuestion }) {
  const { question, containmentUnknown, refresh, review } = usePluginQuestion(asked);
  const [codeOpen, setCodeOpen] = useState(false);
  const code = hasPluginCode(question);
  return (
    <>
      <Frame interaction={interaction} title={pluginQuestionTitle(question)}>
        <AskBody>
          <AskSection className="mt-1 grid gap-3 text-menu">
            <div className="grid gap-0.5 text-muted-foreground">
              <p>{pluginOrigin(question)}</p>
              <p>{appliesToSentence(question)}</p>
              {question.path ? (
                <p className="truncate" data-hint={question.path}>
                  {t`Its file: ${question.path}`}
                </p>
              ) : null}
              {askedBy ? <p>{t`Asked by ${askedBy}`}</p> : null}
            </div>
            {question.problem ? <Problem problem={question.problem} question={question} /> : null}
            <PluginCard
              approvedHosts={question.approved_hosts}
              card={question.card}
              codeChanged={question.code_changed}
              containment={question.containment}
              containmentUnknown={containmentUnknown}
              difference={question.difference}
              marketplace={question.marketplace}
              onChanged={refresh}
              packages={question.packages}
              packagesBytes={question.packages_bytes}
              plugin={question.plugin}
              signIns={question.sign_in_states}
            />
            <InView by={review.isIdle ? undefined : question.review?.state}>
              <Review
                error={review.error}
                onStart={() => review.mutate()}
                review={question.review}
                starting={review.isPending}
              />
            </InView>
          </AskSection>
        </AskBody>
        <AskSection className="flex shrink-0 flex-wrap items-center gap-1.5">
          {code ? (
            <Button onClick={() => setCodeOpen(true)} size="xs" type="button" variant="ghost">
              <CodeIcon aria-hidden="true" />
              {question.difference ? t`See what changed` : t`See its code`}
            </Button>
          ) : null}
          {question.review && question.review.state !== 'failed' ? null : (
            <Button
              disabled={review.isPending}
              onClick={() => review.mutate()}
              size="xs"
              type="button"
              variant="ghost"
            >
              <SparklesIcon aria-hidden="true" />
              {t`Have ${agent} review it`}
            </Button>
          )}
        </AskSection>
        <AskError error={responseError} />
        <Answers
          answers={question.answers}
          disabled={disabled}
          onAnswer={({ action, input }, comment) =>
            onResponse(interaction, {
              action,
              ...(comment ? { answer: comment } : {}),
              ...(input ? { metadata: { input } } : {}),
            })
          }
        />
      </Frame>
      {code ? (
        <PluginCodeDialog onOpenChange={setCodeOpen} open={codeOpen} question={question} />
      ) : null}
    </>
  );
}

/** Its lines cannot be read by this version of the app: the service's own text is shown. */
function UnreadQuestion({
  asked,
  disabled,
  interaction,
  onResponse,
  responseError,
}: PluginQuestionCardProps & { asked: Exclude<AskedPlugin, { question: PluginQuestion }> }) {
  const { plugin, text, error } = asked;
  return (
    <Frame interaction={interaction} title={t`Use the plugin ${plugin}?`}>
      <AskBody>
        <AskSection className="mt-1 grid gap-2 text-menu">
          <p className="text-destructive" role="alert">
            {t`This version of the app cannot read all of this question. Update the app, or decide by what the service says:`}
          </p>
          <ul className="grid gap-0.5">
            {text.map((line, index) => (
              <li key={index}>{line}</li>
            ))}
          </ul>
          <TechnicalDetails title={t`Technical details`}>
            <p className="break-words text-xs">{error.message}</p>
          </TechnicalDetails>
        </AskSection>
      </AskBody>
      <AskError error={responseError} />
      <Answers
        answers={[
          { id: 'accept', action: 'allow', input: null },
          { id: 'decline', action: 'deny', input: null },
        ]}
        disabled={disabled}
        onAnswer={({ action }, comment) =>
          onResponse(interaction, { action, ...(comment ? { answer: comment } : {}) })
        }
      />
    </Frame>
  );
}

const ANSWERS: Record<string, string> = {
  accept: t({ message: 'Accept', context: 'answer to an ask' }),
  keep_applying: t`Keep applying my changes`,
  decline: t({ message: 'Decline', context: 'answer to an ask' }),
};

/** The buttons the service offers, the yes last and filled. A comment goes with any of them. */
function Answers({
  answers,
  disabled,
  onAnswer,
}: {
  answers: readonly PluginQuestionAnswer[];
  disabled?: boolean;
  onAnswer: (answer: PluginQuestionAnswer, comment: string) => Promise<void> | void;
}) {
  const [comment, setComment] = useState('');
  const order = [...answers].reverse();
  const keeps = answers.some(({ id }) => id === 'keep_applying');
  return (
    <>
      <AskComment disabled={disabled} onValueChange={setComment} value={comment} />
      {keeps ? (
        <AskSection className="mt-1.5 shrink-0 text-label text-muted-foreground">
          {t`Keep applying my changes accepts this and your later changes to its code. A change to anything this card says still asks.`}
        </AskSection>
      ) : null}
      <AskOptions
        aria-label={t`Decision`}
        className="sticky bottom-0 z-[1] justify-end bg-card @max-[420px]/ask:flex-col-reverse"
      >
        {order.map((answer) => (
          <AskButton
            className={answer.id === 'accept' ? APPROVE_TONE : undefined}
            disabled={disabled}
            key={answer.id}
            onClick={() => respondFromControl(Promise.resolve(onAnswer(answer, comment.trim())))}
            primary={answer.id === 'accept'}
          >
            {ANSWERS[answer.id] ?? answer.id}
          </AskButton>
        ))}
      </AskOptions>
    </>
  );
}

/** Why the last yes could not be carried out, and what to do. */
function Problem({
  problem,
  question,
}: {
  problem: { code: string; message: string };
  question: PluginQuestion;
}) {
  const repository = useRepository();
  const { ref, workspace_id: workspace } = question;
  const update = useMutation({
    mutationFn: () =>
      repository.updatePluginPackages({ ref, ...(workspace ? { workspace_id: workspace } : {}) }),
  });
  const { said, todo } = problemSentences(problem);
  return (
    <div
      className="grid min-w-0 gap-1 rounded-md border border-destructive/40 bg-destructive/5 px-2.5 py-2"
      data-slot="plugin-problem"
      role="alert"
    >
      <p className="flex items-start gap-2 font-medium">
        <CircleAlertIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-destructive" />
        {said}
      </p>
      <p className="[overflow-wrap:anywhere]">{problem.message}</p>
      <p>{todo}</p>
      {problem.code === 'package_lock_outdated' ? (
        <Button
          className="justify-self-start"
          disabled={update.isPending}
          onClick={() => update.mutate()}
          size="xs"
          type="button"
          variant="outline"
        >
          {update.isPending ? t`Updating packages…` : t`Update packages`}
        </Button>
      ) : null}
      {update.isError ? <p className="text-destructive">{update.error.message}</p> : null}
    </div>
  );
}

/** What the person asked for here, below what they were reading: shown as it moves on. */
function InView({ by, children }: { by: string | undefined; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (by) ref.current?.scrollIntoView({ block: 'nearest' });
  }, [by]);
  return (
    <div ref={ref} className="empty:hidden">
      {children}
    </div>
  );
}

/** What the model says of the plugin's code: its words, and the decision still the person's. */
function Review({
  review,
  error,
  starting,
  onStart,
}: {
  review: PluginQuestionReview | null;
  error: Error | null;
  starting: boolean;
  onStart: () => void;
}) {
  const state = starting ? 'running' : review?.state;
  if (state === 'running') {
    return (
      <p className="flex items-center gap-2 text-muted-foreground" role="status">
        <Spinner aria-hidden="true" />
        {t`${agent} is reading its code. You can decide without waiting.`}
      </p>
    );
  }
  const failed = error?.message ?? (review?.state === 'failed' ? review.error : '');
  if (failed) {
    return (
      <div className="grid gap-1" role="alert">
        <p className="text-destructive">{t`The review did not finish.`}</p>
        <p className="[overflow-wrap:anywhere]">{failed}</p>
        <Button
          className="justify-self-start"
          onClick={onStart}
          size="xs"
          type="button"
          variant="outline"
        >
          {t`Try again`}
        </Button>
      </div>
    );
  }
  if (!review) return null;
  const { model } = review;
  return (
    <section
      aria-label={t`Review`}
      className="grid min-w-0 gap-1 border-l-2 border-border pl-3"
      data-slot="plugin-review-words"
    >
      <p className="flex items-start gap-2 text-muted-foreground">
        <BotIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
        <span className="min-w-0">
          {model
            ? t`The words of the model ${model}, which read its code. It can be wrong. The decision is yours.`
            : t`The words of the model that read its code. It can be wrong. The decision is yours.`}
        </span>
      </p>
      <GroundedMessageResponse className="text-menu" mode="static">
        {review.text}
      </GroundedMessageResponse>
    </section>
  );
}
