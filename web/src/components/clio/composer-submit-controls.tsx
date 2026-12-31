import type { RunState } from '@clio/core/v3';
import { ArrowUpIcon, ListPlusIcon, SquareIcon } from 'lucide-react';
import type { MouseEvent } from 'react';
import { usePromptInputAttachments } from '@/components/ai-elements/prompt-input';
import { Tooltip, TooltipContent, TooltipTrigger } from '@clio/view-kit/react/tooltip';
import { useComposerDelivery } from '@/hooks/use-composer-delivery';
import { useShortcutPresentation } from '@/lib/shortcuts/hooks';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { useQuestionAnswer } from './question-answer-context';
import { TOOLTIP_KEY } from '@clio/view-kit/react/tooltip-key';
import { StatusIndicator } from '@clio/view-kit/react/status-indicator';
import { clioStatusLabel } from '@clio/view-kit/react/status';
import { t } from '@lingui/core/macro';

/**
 * The 28px square the row ends with, filled so it reads as the primary action.
 * Its dark hover is restated: the ghost variant's `dark:hover:bg-muted/50`
 * would otherwise win in dark and the tile would fade out under the pointer.
 * `ml-auto` keeps it at the row's end where a narrow row drops its spacer.
 */
const SQUARE =
  'ml-auto size-7 shrink-0 rounded-[8px] border-0 bg-foreground/10 text-foreground hover:bg-foreground/15 hover:text-foreground dark:hover:bg-foreground/15 disabled:bg-foreground/5 disabled:text-muted-foreground disabled:opacity-100 [&_svg:not([class*=size-])]:size-3.5';

/**
 * The row's one square. With nothing typed while work runs it stops the run
 * (Esc); with text it queues (Enter), or steers while Ctrl/⌘ is held; with
 * nothing running it sends. Text that answers the question the turn waits on
 * is sent, not queued. The glyph follows the same rule as the keys.
 */
export function ComposerSubmitControls({
  state,
  disabled,
  hasContent,
  referenced = false,
  onSubmit,
  onStop,
}: {
  state: RunState;
  disabled: boolean;
  hasContent: boolean;
  /** Sources or comments are attached (they keep an unpicked answer a message). */
  referenced?: boolean;
  onSubmit: (event: MouseEvent<HTMLButtonElement>) => void;
  onStop?: () => void;
}) {
  const { delivery } = useComposerDelivery(state);
  const attachments = usePromptInputAttachments();
  const question = useQuestionAnswer();
  const sendable = hasContent || attachments.files.length > 0;
  const stoppable = state === 'running' || state === 'queued';
  // Mirrors useQuestionAnswering's submit: a picked question takes everything,
  // the implicit one only text without attachments.
  const answers = Boolean(
    question?.answeringId ||
      (question?.typedAnswerId && !referenced && attachments.files.length === 0),
  );
  return (
    <>
      {state === 'waiting_permission' || state === 'waiting_user' ? (
        // The status word (a dot and a muted 12px word); a narrow row leaves it to the card above.
        <StatusIndicator
          className="shrink-0 px-1 @max-[440px]/composer:hidden"
          label={clioStatusLabel(state)}
          tone="waiting"
        />
      ) : null}
      {stoppable && !sendable ? (
        <IconButton
          className={SQUARE}
          disabled={!onStop}
          icon={<SquareIcon className="size-3 fill-current" />}
          label={t`Stop`}
          onClick={onStop}
          shortcut="stop"
          shortcutSide="above-icon"
          tooltipSide="top"
          type="button"
        />
      ) : state !== 'running' || answers ? (
        <IconButton
          className={SQUARE}
          disabled={disabled || !sendable}
          icon={<ArrowUpIcon />}
          label={t`Send`}
          onClick={onSubmit}
          shortcut="send"
          shortcutSide="above-icon"
          tooltipSide="top"
          type="submit"
        />
      ) : delivery === 'steer' ? (
        <IconButton
          className={SQUARE}
          disabled={disabled}
          icon={<ArrowUpIcon />}
          label={t`Steer`}
          onClick={onSubmit}
          shortcut="steer"
          shortcutSide="above-icon"
          tooltipSide="top"
          type="submit"
        />
      ) : (
        <QueueButton disabled={disabled} onSubmit={onSubmit} />
      )}
    </>
  );
}
/** Queue names both keys: Enter queues, Ctrl/⌘ Enter steers the running turn. */
function QueueButton({
  disabled,
  onSubmit,
}: {
  disabled: boolean;
  onSubmit: (event: MouseEvent<HTMLButtonElement>) => void;
}) {
  const send = useShortcutPresentation('send');
  const steer = useShortcutPresentation('steer');
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <IconButton
          aria-keyshortcuts={[send?.aria, steer?.aria].filter(Boolean).join(' ') || undefined}
          className={SQUARE}
          disabled={disabled}
          icon={<ListPlusIcon />}
          label={t`Queue`}
          onClick={onSubmit}
          tooltip={false}
          type="submit"
        />
      </TooltipTrigger>
      <TooltipContent
        className="grid grid-cols-[auto_auto] gap-x-3 gap-y-0.5"
        side="top"
        sideOffset={4}
      >
        <span>{t`Queue`}</span>
        <kbd className={TOOLTIP_KEY}>{send?.text}</kbd>
        <span>{t`Steer instead`}</span>
        <kbd className={TOOLTIP_KEY}>{steer?.text}</kbd>
      </TooltipContent>
    </Tooltip>
  );
}
