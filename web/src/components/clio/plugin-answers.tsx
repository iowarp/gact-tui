import type { PluginAppliesTo, PluginQuestionAnswer } from '@clio/core/v3';
import { useEffect, useId, useRef, useState, type ComponentProps } from 'react';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { vocab } from '@/lib/brand-vocabulary';
import { APPLIES_TO, chosenSentence } from '@/lib/plugin-question';
import { cn } from '@/lib/utils';
import { APPROVE_TONE } from './approval-decision';
import { AskButton, AskOptions, AskSection } from './ask-card';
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

/** Where the plugin is to be used, chosen as it is accepted. */
export interface PluginScopeChoice {
  choices: readonly PluginAppliesTo[];
  value: PluginAppliesTo;
  onChange: (value: PluginAppliesTo) => void;
}

/**
 * What the person decides: where the plugin is to be used, when the service offers a choice, and
 * its buttons, the yes last and filled. On the card, and in a window opened from it.
 */
export function PluginAnswers({
  answers,
  disabled,
  onAnswer,
  scope,
  className,
}: {
  scope?: PluginScopeChoice;
  answers: readonly PluginQuestionAnswer[];
  disabled?: boolean;
  onAnswer: (answer: PluginQuestionAnswer) => Promise<void> | void;
  className?: string;
}) {
  const buttons = (
    <AskOptions
      aria-label={t`Decision`}
      className={cn(
        'justify-end @max-[420px]/ask:flex-col-reverse',
        !scope?.choices.length && className,
      )}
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
  if (!scope?.choices.length) return buttons;
  return (
    <div className={className}>
      <ScopeChoice {...scope} disabled={disabled} />
      {buttons}
    </div>
  );
}

function ScopeChoice({
  choices,
  value,
  onChange,
  disabled,
}: PluginScopeChoice & { disabled?: boolean }) {
  const id = useId();
  return (
    <AskSection className="grid gap-1 pt-2 text-menu" data-slot="plugin-scope">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
        <span className="font-medium" id={`${id}-label`}>
          {t`Use it in:`}
        </span>
        <RadioGroup
          aria-describedby={`${id}-means`}
          aria-labelledby={`${id}-label`}
          className="flex w-auto flex-wrap gap-x-4 gap-y-1.5"
          disabled={disabled}
          onValueChange={(next) => onChange(next as PluginAppliesTo)}
          value={value}
        >
          {choices.map((choice) => (
            <label className="flex cursor-pointer items-center gap-1.5" key={choice}>
              <RadioGroupItem value={choice} />
              {APPLIES_TO[choice]}
            </label>
          ))}
        </RadioGroup>
      </div>
      <p aria-live="polite" className="text-muted-foreground" id={`${id}-means`}>
        {chosenSentence(value)}
      </p>
    </AskSection>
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
