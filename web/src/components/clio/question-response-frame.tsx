import type { PendingInteraction, PendingInteractionResponse } from '@clio/core/v3';
import { ArrowUpRightIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { embedsQuestionSurface } from '@clio/view-kit/a2ui/question-navigation';
import type { AskPager } from './ask-card-keys';
import { AskHint, AskPagerControls } from './ask-card';
import { CloseIcon } from '@clio/view-kit/react/icon-vocabulary';
import { TooltipProvider } from '@clio/view-kit/react/tooltip';
import { respondFromControl } from './interaction-control';
import { QuestionCard, QuestionFooter, type QuestionCardProps } from './interaction-frame-header';
import { useQuestionAnswer } from './question-answer-context';
import { canDismissQuestion, declinesElicitation } from './question-card-model';
import { PendingA2UIResponse } from './pending-a2ui-response';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { ResponseViewportContext } from './response-viewport-context';
import { t } from '@lingui/core/macro';

export type QuestionFrameCard = Omit<
  QuestionCardProps,
  'interaction' | 'children' | 'heading' | 'ownerLabel' | 'showOwner' | 'showFullPrompt'
> &
  Record<`data-${string}`, string | undefined>;

/**
 * One frame shared by text, choice, form, link and bundle questions: the ask
 * card, or the resizable visual surface when the question carries one.
 */
export function QuestionResponseFrame({
  children,
  interaction,
  disabled,
  onResponse,
  ownerLabel,
  showOwner,
  showFullPrompt,
  heading,
  meta,
  allowsComposer,
  composerOnly,
  pager,
  hints,
  formDeclines,
  card,
}: {
  children: ReactNode;
  interaction: PendingInteraction;
  disabled?: boolean;
  onResponse: (
    interaction: PendingInteraction,
    response: PendingInteractionResponse,
  ) => Promise<void>;
  ownerLabel?: string;
  showOwner: boolean;
  showFullPrompt?: boolean;
  /** The question on screen, when it is not the interaction's prompt (a bundle page). */
  heading?: string;
  meta?: ReactNode;
  /** The answer may be written in the composer instead. */
  allowsComposer?: boolean;
  /** The composer is the only way to answer (a written-answer question). */
  composerOnly?: boolean;
  /** The card's own pages (a bundle's questions), as ‹ 1/2 › beside ✕. */
  pager?: AskPager;
  /** Footer hints before the composer and dismiss hints. */
  hints?: ReactNode;
  /**
   * The form has its own Decline (a link's Decline), so the footer does not offer
   * Dismiss or Decline as well; the header's close still dismisses.
   */
  formDeclines?: boolean;
  /** Frame attributes for a card shown outside the tray (the transcript's inline question). */
  card?: QuestionFrameCard;
}) {
  const answerState = useQuestionAnswer();
  if (interaction.source.surface_id && embedsQuestionSurface(interaction)) {
    return (
      <PendingA2UIResponse
        allowsComposer={allowsComposer}
        composerOnly={composerOnly}
        interaction={interaction}
        disabled={disabled}
        onResponse={onResponse}
        ownerLabel={ownerLabel}
        showOwner={showOwner}
        showFullPrompt={showFullPrompt}
        renderBody={(viewport) => (
          <ResponseViewportContext.Provider value={viewport}>
            <div className="min-w-0">{children}</div>
          </ResponseViewportContext.Provider>
        )}
      />
    );
  }
  const linkedSurfaceId = interaction.source.surface_id;
  const linkedSurface = linkedSurfaceId
    ? (answerState?.surfaces?.[`${interaction.owner_session_id}:${linkedSurfaceId}`] ??
      answerState?.surfaces?.[linkedSurfaceId])
    : undefined;
  const canViewLinkedVisual =
    Boolean(linkedSurfaceId && answerState?.openSurfaceQuestion) &&
    linkedSurface?.session_id === interaction.owner_session_id &&
    linkedSurface.state !== 'deleted';
  const dismiss = canDismissQuestion(interaction)
    ? () => respondFromControl(onResponse(interaction, { action: 'cancel' }))
    : undefined;
  const decline =
    !dismiss && declinesElicitation(interaction)
      ? () =>
          respondFromControl(
            onResponse(interaction, {
              action: 'answer',
              metadata: { elicitation_action: 'decline' },
            }),
          )
      : undefined;
  return (
    <QuestionCard
      {...card}
      headerActions={
        pager || dismiss ? (
          <>
            {pager ? <AskPagerControls label={t`Questions`} noun="question" pager={pager} /> : null}
            {dismiss ? (
              <TooltipProvider>
                <IconButton
                  disabled={disabled}
                  icon={<CloseIcon aria-hidden="true" />}
                  label={t`Close question`}
                  onClick={dismiss}
                  size="sm"
                />
              </TooltipProvider>
            ) : null}
          </>
        ) : undefined
      }
      heading={heading}
      interaction={interaction}
      meta={meta}
      ownerLabel={ownerLabel}
      showFullPrompt={showFullPrompt}
      showOwner={showOwner}
    >
      {children}
      <QuestionFooter
        allowsComposer={allowsComposer}
        composerOnly={composerOnly}
        disabled={disabled}
        interaction={interaction}
        onDismiss={formDeclines ? undefined : dismiss}
        onDecline={formDeclines ? undefined : decline}
      >
        {canViewLinkedVisual ? (
          <AskHint
            disabled={disabled}
            onClick={() => answerState?.openSurfaceQuestion?.(interaction)}
          >
            <ArrowUpRightIcon aria-hidden="true" className="mr-1 inline size-3.5 align-[-3px]" />
            {t`View visual`}
          </AskHint>
        ) : null}
        {hints}
      </QuestionFooter>
    </QuestionCard>
  );
}
