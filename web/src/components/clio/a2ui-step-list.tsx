import { createComponentImplementation } from '@a2ui/react/v0_9';
import { CommonSchemas } from '@a2ui/web_core/v0_9';
import {
  CheckIcon,
  CircleAlertIcon,
  CircleXIcon,
  ExternalLinkIcon,
  SquareIcon,
} from 'lucide-react';
import { createElement, useState, type FormEvent } from 'react';
import { z } from 'zod';
import { Button } from '@clio/view-kit/react/button';
import { Input } from '@/components/ui/input';
import { TooltipProvider } from '@clio/view-kit/react/tooltip';
import { kernelIconGlyph } from '@/lib/a2ui/kernel-icon-map';
import { fireRawAction, type RawActionContext } from '@/lib/a2ui/raw-action';
import { signInBrowserTooltip, withShiftExternalLink } from '@/lib/open-link';
import { cn } from '@clio/view-kit/react/cn';
import { a2uiAccessibilityProps } from './a2ui-accessibility';
import { IconButton, NamedTooltip } from '@clio/view-kit/react/icon-button';
import { RingSpinner } from '@clio/view-kit/react/ring-spinner';
import { ph, t } from '@lingui/core/macro';

/*
 * `clio.step-list.v1`: a vertical numbered list of live check/connection steps
 * with an optional header Stop icon button and optional inline sign-in or
 * verification prompt blocks nested directly under the active/waiting step
 * (verbatim monospace server prompt + answer box, host-key confirm/reject, or
 * external provider browser sign-in button).
 */

const promptActionSchema = z
  .object({
    label: z.string().min(1),
    action: CommonSchemas.Action,
    tone: z.enum(['primary', 'default', 'destructive']).optional(),
    icon: z.string().optional(),
    external: z.boolean().optional(),
    enabled: z.boolean().optional(),
  })
  .strict();

const promptInputSchema = z
  .object({
    value: CommonSchemas.DynamicString.optional(),
    placeholder: z.string().optional(),
    obscured: z.boolean().optional(),
    submitLabel: z.string().min(1).optional(),
    action: CommonSchemas.Action,
    enabled: z.boolean().optional(),
  })
  .strict();

const stepPromptSchema = z
  .object({
    title: z.string().min(1),
    body: z.string().optional(),
    verbatim: z.string().optional(),
    input: promptInputSchema.optional(),
    actions: z.array(promptActionSchema).max(6).optional(),
    note: z.string().optional(),
  })
  .strict();

const stepItemSchema = z
  .object({
    id: z.string().min(1),
    title: z.string().min(1),
    state: z.enum(['pending', 'running', 'waiting', 'done', 'error', 'skipped']),
    detail: z.string().optional(),
    prompt: stepPromptSchema.optional(),
  })
  .strict();

const stepListSchema = z
  .object({
    title: CommonSchemas.DynamicString.optional(),
    status: z.enum(['running', 'waiting', 'done', 'error', 'stopped']).optional(),
    stop: z
      .object({
        label: z.string().min(1).optional(),
        action: CommonSchemas.Action,
        enabled: z.boolean().optional(),
      })
      .strict()
      .optional(),
    numbered: z.boolean().optional(),
    steps: z.array(stepItemSchema).min(1).max(32),
    accessibility: CommonSchemas.AccessibilityAttributes.optional(),
    weight: z.number().optional(),
  })
  .strict();

type Props = z.infer<typeof stepListSchema>;
type StepItem = z.infer<typeof stepItemSchema>;
type StepPrompt = z.infer<typeof stepPromptSchema>;

interface RawStepList {
  stop?: { action?: unknown };
  steps?: Array<{
    prompt?: {
      input?: { value?: unknown; action?: unknown };
      actions?: Array<{ action?: unknown }>;
    };
  }>;
}

interface StepListContext extends RawActionContext {
  componentModel: { properties: Record<string, unknown> };
  dataContext: {
    resolveDynamicValue: (value: unknown) => unknown;
    set?: (path: string, value: unknown) => void;
  };
}

function bindingPath(value: unknown): string | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const path = (value as Record<string, unknown>).path;
  return typeof path === 'string' && path.length > 0 ? path : undefined;
}

function StepGlyph({ state }: { state: StepItem['state'] }) {
  switch (state) {
    case 'done':
      return (
        <span
          aria-hidden="true"
          className="grid size-5 shrink-0 place-items-center rounded-full bg-primary/15 text-primary"
        >
          <CheckIcon className="size-3" />
        </span>
      );
    case 'running':
      return (
        <span aria-hidden="true" className="grid size-5 shrink-0 place-items-center">
          <RingSpinner />
        </span>
      );
    case 'waiting':
      return (
        <span
          aria-hidden="true"
          className="grid size-5 shrink-0 place-items-center rounded-full bg-warning/15 text-warning"
        >
          <CircleAlertIcon className="size-3.5" />
        </span>
      );
    case 'error':
      return (
        <span
          aria-hidden="true"
          className="grid size-5 shrink-0 place-items-center rounded-full bg-destructive/15 text-destructive"
        >
          <CircleXIcon className="size-3.5" />
        </span>
      );
    default:
      return (
        <span aria-hidden="true" className="grid size-5 shrink-0 place-items-center">
          <span className="size-3.5 rounded-full border border-muted-foreground/45" />
        </span>
      );
  }
}

function stepStateWord(state: StepItem['state']): string {
  switch (state) {
    case 'done':
      return t`done`;
    case 'running':
      return t`in progress`;
    case 'waiting':
      return t`waiting for your answer`;
    case 'error':
      return t`failed`;
    case 'skipped':
      return t`skipped`;
    default:
      return t`not started`;
  }
}

function HeaderGlyph({ status }: { status?: Props['status'] }) {
  switch (status) {
    case 'done':
      return <CheckIcon aria-hidden="true" className="size-4 shrink-0 text-primary" />;
    case 'error':
      return <CircleXIcon aria-hidden="true" className="size-4 shrink-0 text-destructive" />;
    case 'stopped':
      return <SquareIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />;
    default:
      return <RingSpinner className="shrink-0" />;
  }
}

function StepPromptBlock({
  stepId,
  state,
  prompt,
  rawPrompt,
  context,
}: {
  stepId: string;
  state: StepItem['state'];
  prompt: StepPrompt;
  rawPrompt?: NonNullable<NonNullable<RawStepList['steps']>[number]['prompt']>;
  context: StepListContext;
}) {
  const rawInputValue = rawPrompt?.input?.value;
  const boundPath = bindingPath(rawInputValue);
  const resolvedValue =
    rawInputValue !== undefined
      ? context.dataContext.resolveDynamicValue(rawInputValue)
      : prompt.input?.value;
  const initialDraft = typeof resolvedValue === 'string' ? resolvedValue : '';
  const [draft, setDraft] = useState(initialDraft);
  const [sending, setSending] = useState(false);

  const value = boundPath ? initialDraft : draft;

  const updateValue = (next: string) => {
    setDraft(next);
    if (boundPath && typeof context.dataContext.set === 'function') {
      context.dataContext.set(boundPath, next);
    }
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const rawAction = rawPrompt?.input?.action;
    if (!rawAction || sending || prompt.input?.enabled === false) return;
    setSending(true);
    void fireRawAction(context, rawAction, { value, step: stepId }).finally(() =>
      setSending(false),
    );
  };

  return (
    <div
      className={cn(
        'mt-2 ml-7 grid min-w-0 gap-2.5 rounded-lg border bg-muted/35 p-3',
        state === 'waiting' && 'border-warning/50',
        state === 'error' && 'border-destructive/50',
      )}
      data-slot="a2ui-step-prompt"
    >
      <div className="grid min-w-0 gap-1">
        <p className="text-sm leading-snug font-medium text-foreground">{prompt.title}</p>
        {prompt.body ? (
          <p className="text-xs leading-relaxed text-pretty text-muted-foreground">{prompt.body}</p>
        ) : null}
      </div>

      {prompt.verbatim ? (
        <pre
          className="clio-scrollbar max-h-56 overflow-auto rounded-md border border-border bg-background/80 p-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere text-foreground"
          data-slot="a2ui-step-prompt-verbatim"
        >
          {prompt.verbatim}
        </pre>
      ) : null}

      {prompt.input ? (
        <form className="flex min-w-0 items-center gap-2" onSubmit={submit}>
          <Input
            aria-label={prompt.input.placeholder || prompt.title}
            autoComplete="off"
            className="min-w-0 flex-1 bg-background"
            disabled={prompt.input.enabled === false || sending}
            onChange={(event) => updateValue(event.target.value)}
            placeholder={prompt.input.placeholder}
            type={prompt.input.obscured ? 'password' : 'text'}
            value={value}
          />
          <Button
            className="shrink-0 cursor-pointer"
            disabled={prompt.input.enabled === false || sending}
            size="sm"
            type="submit"
            variant="default"
          >
            {prompt.input.submitLabel || t`Send`}
          </Button>
        </form>
      ) : null}

      {prompt.actions?.length ? (
        <div className="flex flex-wrap items-center gap-2">
          {prompt.actions.map((item, actionIndex) => {
            const rawAction = rawPrompt?.actions?.[actionIndex]?.action;
            const iconGlyph = item.icon ? kernelIconGlyph(item.icon) : undefined;
            const button = (
              <Button
                className="cursor-pointer gap-1.5"
                disabled={item.enabled === false || !rawAction}
                key={`${actionIndex}-${item.label}`}
                onClick={(event) => {
                  if (!rawAction) return;
                  withShiftExternalLink(event.shiftKey, () => {
                    void fireRawAction(context, rawAction, { step: stepId });
                  });
                }}
                size="sm"
                type="button"
                variant={
                  item.tone === 'primary'
                    ? 'default'
                    : item.tone === 'destructive'
                      ? 'destructive'
                      : 'outline'
                }
              >
                {iconGlyph
                  ? createElement(iconGlyph, { 'aria-hidden': true, className: 'size-3.5' })
                  : null}
                <span>{item.label}</span>
                {item.external ? (
                  <ExternalLinkIcon aria-hidden="true" className="size-3.5 shrink-0" />
                ) : null}
              </Button>
            );
            return item.external ? (
              <NamedTooltip key={`${actionIndex}-${item.label}`} label={signInBrowserTooltip()}>
                {button}
              </NamedTooltip>
            ) : (
              button
            );
          })}
        </div>
      ) : null}

      {prompt.note ? (
        <p className="text-xs leading-snug text-pretty text-muted-foreground">{prompt.note}</p>
      ) : null}
    </div>
  );
}

const HAS_STEP_COUNTER = /\d+\s*(?:of|\/)\s*\d+/i;

function stepListHeading(
  rawTitle: string,
  status: Props['status'],
  steps: readonly StepItem[],
): string {
  const total = steps.length;
  const activeIndex = steps.findIndex(
    (item) => item.state === 'running' || item.state === 'waiting',
  );
  const errorIndex = steps.findIndex((item) => item.state === 'error');
  if (rawTitle && HAS_STEP_COUNTER.test(rawTitle)) return rawTitle;
  if ((status === 'running' || status === 'waiting') && activeIndex >= 0 && total > 0) {
    const current = String(activeIndex + 1);
    const count = String(total);
    return rawTitle
      ? t`${ph({ title: rawTitle })}, step ${ph({ current })} of ${ph({ count })}`
      : t`Step ${ph({ current })} of ${ph({ count })}`;
  }
  if (status === 'error' && errorIndex >= 0 && total > 0) {
    const current = String(errorIndex + 1);
    const count = String(total);
    return rawTitle
      ? t`${ph({ title: rawTitle })}, failed at step ${ph({ current })} of ${ph({ count })}`
      : t`Failed at step ${ph({ current })} of ${ph({ count })}`;
  }
  return rawTitle;
}

export function ClioStepList({
  props,
  context,
}: {
  props: Props;
  context: StepListContext;
}) {
  const raw = context.componentModel.properties as RawStepList;
  const numbered = props.numbered !== false;
  const rawTitle =
    typeof props.title === 'string'
      ? props.title
      : typeof props.title === 'object' && props.title
        ? String(context.dataContext.resolveDynamicValue(props.title) ?? '')
        : '';
  const heading = stepListHeading(rawTitle, props.status, props.steps);

  return (
    <TooltipProvider disableHoverableContent>
      <div
        {...a2uiAccessibilityProps(props.accessibility)}
        className="grid min-w-0 gap-3 rounded-lg border border-border bg-card/50 p-3.5"
        data-a2ui-weight={typeof props.weight === 'number' ? props.weight : undefined}
        data-slot="a2ui-step-list"
        data-status={props.status ?? 'running'}
        role="region"
        style={
          typeof props.weight === 'number' ? { flex: `${props.weight} 1 0%`, minWidth: 0 } : undefined
        }
      >
        {heading || props.stop ? (
          <div className="flex min-w-0 items-center justify-between gap-2 border-b border-border/70 pb-2.5">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <HeaderGlyph status={props.status} />
              {heading ? (
                <span className="min-w-0 flex-1 text-sm leading-snug font-medium text-pretty break-words text-foreground">
                  {heading}
                </span>
              ) : null}
            </div>
            {props.stop && raw.stop?.action ? (
              <IconButton
                className="size-7 shrink-0 cursor-pointer border border-border/70 hover:border-destructive/40 hover:bg-destructive/10 hover:text-destructive"
                disabled={props.stop.enabled === false}
                icon={<SquareIcon className="size-3.5" />}
                label={props.stop.label || t`Stop`}
                onClick={() => void fireRawAction(context, raw.stop?.action)}
                size="sm"
                type="button"
                variant="ghost"
              />
            ) : null}
          </div>
        ) : null}

        <ol className="grid min-w-0 gap-2.5">
          {props.steps.map((step, index) => {
            const detail = step.detail?.trim() ?? '';
            const hasPrompt = Boolean(step.prompt);
            const blockDetail =
              detail.length > 0 &&
              (detail.length > 64 || detail.includes('\n') || (step.state === 'error' && !hasPrompt));
            return (
              <li
                aria-current={
                  step.state === 'running' || step.state === 'waiting' ? 'step' : undefined
                }
                className="min-w-0"
                data-state={step.state}
                key={step.id}
              >
                <div
                  className={cn(
                    'flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-0.5 text-sm',
                    step.state === 'pending' || step.state === 'skipped'
                      ? 'text-muted-foreground'
                      : 'text-foreground',
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <StepGlyph state={step.state} />
                    <span
                      className={cn(
                        'min-w-0 break-words',
                        (step.state === 'running' || step.state === 'waiting') && 'font-medium',
                        step.state === 'error' && 'font-medium text-destructive',
                      )}
                    >
                      {numbered ? `${index + 1}. ${step.title}` : step.title}
                      <span className="sr-only">, {stepStateWord(step.state)}</span>
                    </span>
                  </span>
                  {detail && !blockDetail ? (
                    <span className="min-w-0 pl-7 font-mono text-xs break-words text-muted-foreground sm:pl-0">
                      {detail}
                    </span>
                  ) : null}
                </div>

                {blockDetail ? (
                  <p
                    className={cn(
                      'mt-1.5 ml-7 font-mono text-xs leading-relaxed whitespace-pre-wrap break-words',
                      step.state === 'error'
                        ? 'rounded-md border border-destructive/30 bg-destructive/5 px-2.5 py-1.5 text-destructive'
                        : 'text-muted-foreground',
                    )}
                    data-slot="a2ui-step-detail"
                    role={step.state === 'error' ? 'alert' : undefined}
                  >
                    {detail}
                  </p>
                ) : null}

                {step.prompt ? (
                  <StepPromptBlock
                    context={context}
                    prompt={step.prompt}
                    rawPrompt={raw.steps?.[index]?.prompt}
                    state={step.state}
                    stepId={step.id}
                  />
                ) : null}
              </li>
            );
          })}
        </ol>
      </div>
    </TooltipProvider>
  );
}

// oxlint-disable-next-line react/only-export-components
export const ClioStepListCatalogComponent = createComponentImplementation(
  { name: 'clio.step-list.v1', schema: stepListSchema },
  ({ props, context }) => (
    <ClioStepList
      context={context as unknown as StepListContext}
      props={props as unknown as Props}
    />
  ),
);
