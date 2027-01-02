import type { PendingInteraction, PluginQuestion, PluginQuestionAnswer } from '@clio/core/v3';
import { useMutation } from '@tanstack/react-query';
import { CircleAlertIcon, CodeIcon, ShieldQuestionIcon, SparklesIcon } from 'lucide-react';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { usePluginQuestion } from '@/hooks/use-plugin-question';
import { lacking, usePluginKeys } from '@/hooks/use-plugin-keys';
import { useRepository } from '@/hooks/use-repository';
import { vocab } from '@/lib/brand-vocabulary';
import { RefreshIcon } from '@clio/view-kit/react/icon-vocabulary';
import { signInName } from '@/lib/plugin-keys';
import {
  appliesToSentence,
  opensSentence,
  pluginOrigin,
  pluginQuestionTitle,
  pluginTitle,
  problemSentences,
  type AskedPlugin,
} from '@/lib/plugin-question';
import { AskBody, AskCard, AskError, AskSection } from './ask-card';
import { AskComment } from './ask-comment';
import { pendingInteractionDomId } from './interaction-control';
import type { ClioPendingInteractionsProps } from './pending-interactions';
import { PluginAnswers } from './plugin-answers';
import { PluginCard } from './plugin-card';
import { hasPluginCode, PluginCodeDialog } from './plugin-review-dialog';
import { PluginReviewWords } from './plugin-review-words';
import { TechnicalDetails } from '@clio/view-kit/react/technical-details';
import { ph, t } from '@lingui/core/macro';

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
  const [changed, markRead] = useChangedSinceOpened(question);
  const [codeOpen, setCodeOpen] = useState(false);
  const [comment, setComment] = useState('');
  const [appliesTo, setAppliesTo] = useState(asked.proposed ?? asked.applies_to);
  const choices = question.applies_to_choices;
  const [opens, setOpens] = useState<readonly string[]>([]);
  const taken = question.opens.filter(({ now }) => now !== 'text');
  const opensAs = opensSentence(question);
  const code = hasPluginCode(question);
  const keys = usePluginKeys(asked);
  const lacks = lacking(question.sign_in_states).find(({ connection }) => !connection);
  const card = useRef<HTMLDivElement>(null);
  const answers = {
    answers: question.answers,
    disabled: disabled || keys.saving,
    scope: {
      choices,
      proposed: question.proposed ?? undefined,
      value: appliesTo,
      onChange: setAppliesTo,
    },
    opens: { choices: taken, value: opens, onChange: setOpens },
    onAnswer: async ({ action, input }: PluginQuestionAnswer) => {
      // A key that cannot be kept says so in its field, and the question stays.
      if (action === 'allow') await keys.save();
      const chosen =
        action === 'allow' && (choices.length || taken.length)
          ? {
              ...(choices.length ? { applies_to: appliesTo } : {}),
              ...(taken.length ? { opens } : {}),
            }
          : undefined;
      return onResponse(interaction, {
        action,
        ...(comment.trim() ? { answer: comment.trim() } : {}),
        // The service refuses a yes to a version that is not the one on the card any more.
        metadata: { input: { ...input, ...chosen, version_id: question.version_id } },
      });
    },
  };
  // What is read in a window is answered there too, with the note written on the card.
  const inWindow = (
    <>
      {changed ? <Changed onRead={markRead} /> : null}
      <AskError error={responseError} />
      <PluginAnswers {...answers} />
    </>
  );
  return (
    <>
      <Frame interaction={interaction} title={pluginQuestionTitle(question)}>
        {changed ? <Changed onRead={markRead} /> : null}
        <AskBody>
          <AskSection className="mt-1 grid gap-3 text-menu">
            <div className="grid gap-0.5 text-muted-foreground">
              <p>{pluginOrigin(question)}</p>
              {choices.length ? null : <p>{appliesToSentence(question)}</p>}
              {question.path ? (
                <p className="truncate" data-hint={question.path}>
                  {t`Its file: ${question.path}`}
                </p>
              ) : null}
              {askedBy ? <p>{t`Asked by ${askedBy}`}</p> : null}
            </div>
            {opensAs ? <p data-slot="plugin-opens-files">{opensAs}</p> : null}
            {question.problem ? <Problem problem={question.problem} question={question} /> : null}
            <div ref={card}>
              <PluginCard
                asks={{ keys, title: pluginTitle(question), disabled }}
                approvals={question}
                card={question.card}
                codeChanged={question.code_changed}
                containment={question.containment}
                containmentUnknown={containmentUnknown}
                difference={question.difference}
                marketplace={question.marketplace}
                onChanged={refresh}
                packages={question.packages}
                packagesBytes={question.packages_bytes}
                npm={question.npm}
                plugin={question.plugin}
                signIns={question.sign_in_states}
              />
            </div>
            <InView by={review.isIdle ? undefined : question.review?.state}>
              <PluginReviewWords
                error={review.error}
                footer={inWindow}
                onStart={() => review.mutate()}
                question={question}
                starting={review.isPending}
              />
            </InView>
          </AskSection>
        </AskBody>
        {lacks ? (
          // The field may be below what the card has room for.
          <AskSection className="shrink-0 pt-1.5 text-xs text-muted-foreground">
            {t`It needs your ${ph({ key: signInName(lacks) })}. Give it here, or later when ${agent} asks.`}{' '}
            <Button
              className="h-auto px-0 align-baseline"
              onClick={() => {
                const field = card.current?.querySelector<HTMLElement>(
                  '[data-slot="plugin-key"] input',
                );
                field?.scrollIntoView({ block: 'center' });
                field?.focus({ preventScroll: true });
              }}
              size="xs"
              type="button"
              variant="link"
            >
              {t`Show the field`}
            </Button>
          </AskSection>
        ) : null}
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
        <AskComment disabled={disabled} onValueChange={setComment} value={comment} />
        <PluginAnswers {...answers} className="sticky bottom-0 z-[1] bg-card" />
      </Frame>
      {code ? (
        <PluginCodeDialog
          footer={inWindow}
          onOpenChange={setCodeOpen}
          open={codeOpen}
          question={question}
        />
      ) : null}
    </>
  );
}

/** The version of each question the person has seen. The card can be drawn anew meanwhile, as when
 * the window becomes narrow or they look at another conversation. */
const SEEN = new Map<string, string>();

/** Whether the agent changed the plugin since the person opened its card, and "I have seen it". */
function useChangedSinceOpened({
  question_id: id,
  version_id: version,
}: PluginQuestion): [boolean, () => void] {
  const [seen, setSeen] = useState(() => SEEN.get(id) ?? version);
  useEffect(() => {
    SEEN.set(id, seen);
  }, [id, seen]);
  return [seen !== version, () => setSeen(version)];
}

/** The plugin moved on under the person's eyes: the card is about the newer version. */
function Changed({ onRead }: { onRead: () => void }) {
  return (
    <AskSection className="mt-1" data-slot="plugin-changed" role="status">
      <div className="flex items-center gap-2 rounded-md border border-warning/40 bg-warning/10 py-1 pr-1 pl-2.5 text-menu">
        <RefreshIcon aria-hidden="true" className="size-4 shrink-0" />
        <p className="min-w-0 flex-1">
          {t`Changed since you opened this. You would accept the version shown now.`}
        </p>
        <Button onClick={onRead} size="xs" type="button" variant="ghost">
          {t`Got it`}
        </Button>
      </div>
    </AskSection>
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
  const [comment, setComment] = useState('');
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
      <AskComment disabled={disabled} onValueChange={setComment} value={comment} />
      <PluginAnswers
        answers={[
          { id: 'accept', action: 'allow', input: null },
          { id: 'decline', action: 'deny', input: null },
        ]}
        className="sticky bottom-0 z-[1] bg-card"
        disabled={disabled}
        onAnswer={({ action }) =>
          onResponse(interaction, {
            action,
            ...(comment.trim() ? { answer: comment.trim() } : {}),
          })
        }
      />
    </Frame>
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
