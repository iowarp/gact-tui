import type { PluginQuestionAnswer } from '@clio/core/v3';
import { useEffect, useId, useRef, useState, type ComponentProps } from 'react';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { vocab } from '@/lib/brand-vocabulary';
import { cn } from '@/lib/utils';
import { APPROVE_TONE } from './approval-decision';
import { AskButton, AskOptions } from './ask-card';
import { respondFromControl } from './interaction-control';
import { t } from '@lingui/core/macro';

const { agent } = vocab;

/** How long a finger rests on a button before what it does is told instead. */
const LONG_PRESS_MS = 500;

const ANSWERS: Record<string, string> = {
  accept: t({ message: 'Accept', context: 'answer to an ask' }),
  keep_applying: t`Accept future edits too`,
  decline: t({ message: 'Decline', context: 'answer to an ask' }),
};

/**
 * The buttons the service offers, the yes last and filled: on the card, and in a window opened
 * from it.
 */
export function PluginAnswers({
  answers,
  disabled,
  onAnswer,
  className,
}: {
  answers: readonly PluginQuestionAnswer[];
  disabled?: boolean;
  onAnswer: (answer: PluginQuestionAnswer) => Promise<void> | void;
  className?: string;
}) {
  return (
    <AskOptions
      aria-label={t`Decision`}
      className={cn('justify-end @max-[420px]/ask:flex-col-reverse', className)}
    >
      {[...answers].reverse().map((answer) => {
        const props = {
          disabled,
          onClick: () => respondFromControl(Promise.resolve(onAnswer(answer))),
          children: ANSWERS[answer.id] ?? answer.id,
        };
        if (answer.id === 'keep_applying') return <KeepButton key={answer.id} {...props} />;
        const yes = answer.id === 'accept';
        return (
          <AskButton
            className={yes ? APPROVE_TONE : undefined}
            key={answer.id}
            primary={yes}
            {...props}
          />
        );
      })}
    </AskOptions>
  );
}

/**
 * A button whose name cannot say all it does. What it does is told on hover and on focus, on a
 * long press where there is no hover, and always to a screen reader.
 */
function KeepButton({ children, onClick, ...props }: ComponentProps<typeof AskButton>) {
  const explained = useId();
  const [hovered, setHovered] = useState(false);
  const [held, setHeld] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  /** The press told what the button does, so letting go does not answer. */
  const told = useRef(false);
  const letGo = () => clearTimeout(timer.current);
  useEffect(() => letGo, []);
  useEffect(() => {
    if (!held) return;
    const close = () => setHeld(false);
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [held]);
  const does = t`Accepts this version, and later edits to its code without asking again. You are still asked when it wants something new: another site, another power, a sign-in or a package, and when ${agent} edits it.`;
  return (
    <TooltipProvider disableHoverableContent>
      <span className="sr-only" id={explained}>
        {does}
      </span>
      <Tooltip onOpenChange={setHovered} open={hovered || held}>
        <TooltipTrigger asChild>
          <AskButton
            {...props}
            aria-describedby={explained}
            className="select-none [-webkit-touch-callout:none]"
            data-slot="ask-button"
            onClick={(event) => {
              if (told.current) {
                told.current = false;
                return;
              }
              onClick?.(event);
            }}
            onContextMenu={(event) => {
              if (told.current) event.preventDefault();
            }}
            onPointerCancel={letGo}
            onPointerDown={(event) => {
              told.current = false;
              if (event.pointerType !== 'touch') return;
              timer.current = setTimeout(() => {
                told.current = true;
                setHeld(true);
              }, LONG_PRESS_MS);
            }}
            onPointerLeave={letGo}
            onPointerUp={letGo}
          >
            {children}
          </AskButton>
        </TooltipTrigger>
        <TooltipContent className="max-w-80" side="top">
          {does}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
