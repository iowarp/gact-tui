import { createComponentImplementation } from '@a2ui/react/v0_9';
import { CommonSchemas, componentId } from '@a2ui/web_core/v0_9';
import {
  CheckIcon,
  CircleAlertIcon,
  CircleCheckIcon,
  PlugIcon,
  SquareIcon,
  TriangleAlertIcon,
  type LucideIcon,
} from 'lucide-react';
import { createElement, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { z } from 'zod';
import { Button } from '@clio/view-kit/react/button';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@clio/view-kit/react/tabs';
import { TooltipProvider } from '@clio/view-kit/react/tooltip';
import { kernelIconGlyph } from '@/lib/a2ui/kernel-icon-map';
import { fireRawAction, type RawActionContext } from '@/lib/a2ui/raw-action';
import { useA2uiPageAsks } from '@/lib/a2ui/page-asks';
import { InfoIcon } from '@clio/view-kit/react/icon-vocabulary';
import { cn } from '@clio/view-kit/react/cn';
import {
  useDialogOpenFailure,
  useDialogStepsAsideForPages,
  useDialogsAside,
} from './dialog-aside-store';
import { UnhostedDialogReturnChip } from './dialog-return-chip';
import { DialogFrame } from './primitives/dialog-frame';
import { IconButton, NamedTooltip } from '@clio/view-kit/react/icon-button';
import { RingSpinner } from '@clio/view-kit/react/ring-spinner';
import { isBoundToPath } from './selection-state';
import { t } from '@lingui/core/macro';

/*
 * `clio.dialog.v1`: a server's dialog, drawn as CLIO's one dialog frame. Its
 * trigger sits in place in the page; the dialog itself is always a modal over
 * it, with optional tabs, a step rail, one status line and the footer's Test,
 * Cancel and confirm. A page one of its buttons opens in the in-app Browser
 * makes it step aside, still open, until the Browser closes or the person goes
 * back to it (`dialog-aside-store.ts`). Generic: any server's surface can send one.
 */

const footerAction = z
  .object({
    label: z.string().min(1),
    action: CommonSchemas.Action,
    enabled: z.boolean().optional(),
  })
  .strict();

const dialogSchema = z
  .object({
    title: z.string().min(1),
    description: z.string().optional(),
    // Dynamic, not a bare DataBinding: the binder resolves only dynamic props and gives them setters.
    open: CommonSchemas.DynamicBoolean,
    trigger: componentId().optional(),
    content: componentId().optional(),
    tabs: z
      .array(
        z
          .object({
            id: z.string().min(1),
            title: z.string().min(1),
            icon: z.string().optional(),
            tooltip: z.string().optional(),
            child: componentId(),
          })
          .strict(),
      )
      .min(1)
      .max(8)
      .optional(),
    activeTab: CommonSchemas.DynamicString.optional(),
    onTabChange: CommonSchemas.Action.optional(),
    rail: z
      .object({
        steps: z.array(z.string().min(1)).min(2).max(6),
        step: z.number().int().min(0),
        tabs: z.array(z.string().min(1)).optional(),
      })
      .strict()
      .optional(),
    status: z
      .object({
        tone: z.enum(['neutral', 'positive', 'warning', 'negative', 'busy']),
        text: z.string().min(1),
        detail: z.string().optional(),
        action: footerAction
          .extend({
            icon: z.string().optional(),
            tooltip: z.string().optional(),
          })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
    test: footerAction.extend({ keyboard: z.string().optional() }).strict().optional(),
    back: footerAction.optional(),
    cancel: z
      .object({ label: z.string().min(1), action: CommonSchemas.Action.optional() })
      .strict()
      .optional(),
    confirm: footerAction
      .extend({ tone: z.enum(['default', 'destructive']).optional() })
      .strict()
      .optional(),
    footerNote: z.string().optional(),
    alert: z.boolean().optional(),
    onClose: CommonSchemas.Action.optional(),
    // `wide`: a dialog that walks through steps and lists (an add flow) gets more room both ways.
    width: z.enum(['narrow', 'default', 'wide']).optional(),
    accessibility: CommonSchemas.AccessibilityAttributes.optional(),
    weight: z.number().optional(),
  })
  .strict();

/** The bindings arrive resolved: `open` a boolean, `activeTab` a tab id. */
type Props = Omit<z.infer<typeof dialogSchema>, 'open' | 'activeTab'> & {
  open?: unknown;
  activeTab?: unknown;
};
type Status = NonNullable<Props['status']>;

/** The raw actions, read from the surface so a press can be awaited and its context resolved then. */
interface RawDialog {
  open?: unknown;
  activeTab?: unknown;
  onTabChange?: unknown;
  test?: { action?: unknown };
  back?: { action?: unknown };
  cancel?: { action?: unknown };
  confirm?: { action?: unknown };
  status?: { action?: { action?: unknown } };
  onClose?: unknown;
}

const STATUS_GLYPH: Record<Exclude<Status['tone'], 'busy'>, [LucideIcon, string]> = {
  neutral: [InfoIcon, 'text-muted-foreground'],
  positive: [CircleCheckIcon, 'text-success'],
  warning: [TriangleAlertIcon, 'text-warning'],
  negative: [CircleAlertIcon, 'text-destructive'],
};

/** The numbered steps: completed steps get a checkmark circle, active is highlighted, future dimmed. */
function StepRail({ steps, step }: { steps: readonly string[]; step: number }) {
  return (
    <ol
      aria-label={t`Steps`}
      className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-2 pb-1.5 text-meta text-muted-foreground"
      data-slot="dialog-step-rail"
    >
      {steps.map((name, index) => {
        const done = index < step;
        const active = index === step;
        return (
          <li
            aria-current={active ? 'step' : undefined}
            className="flex items-center gap-2 whitespace-nowrap"
            data-state={done ? 'done' : active ? 'active' : 'upcoming'}
            key={`${index}-${name}`}
          >
            <span
              aria-hidden="true"
              className={cn(
                'grid size-5 shrink-0 place-items-center rounded-full text-[11px] leading-none font-medium transition-colors',
                done && 'bg-success text-success-foreground',
                active && 'bg-primary font-semibold text-primary-foreground',
                !done && !active && 'border border-border bg-muted/40 text-muted-foreground/80',
              )}
            >
              {done ? <CheckIcon className="size-3 stroke-[2.5]" /> : index + 1}
            </span>
            <span
              className={cn(
                done && 'text-foreground/85',
                active && 'font-semibold text-foreground',
                !done && !active && 'text-muted-foreground/75',
              )}
            >
              {name}
            </span>
            {done ? <span className="sr-only">{t`, done`}</span> : null}
            {index < steps.length - 1 ? (
              <span
                aria-hidden="true"
                className={cn(
                  'ml-0.5 h-px w-4 shrink-0',
                  done ? 'bg-success/50' : 'bg-border/80',
                )}
              />
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}

/** One line above the footer: a test's progress or result, with at most one action. */
function StatusLine({
  status,
  onAction,
  hideAction = false,
}: {
  status: Status;
  onAction?: () => void;
  hideAction?: boolean;
}) {
  const [Icon, tone] = status.tone === 'busy' ? [undefined, ''] : STATUS_GLYPH[status.tone];
  return (
    <div
      aria-live="polite"
      className="flex min-h-8 min-w-0 items-center gap-2.5 rounded-md bg-muted px-2.5 py-1.5 text-menu"
      data-slot="dialog-status"
      data-tone={status.tone}
      role={status.tone === 'negative' ? 'alert' : 'status'}
    >
      {Icon ? (
        <Icon aria-hidden="true" className={cn('size-4 shrink-0', tone)} />
      ) : (
        <RingSpinner className="shrink-0" />
      )}
      <span className="grid min-w-0 flex-1 gap-0.5">
        <span className="text-pretty break-words">{status.text}</span>
        {status.detail ? (
          <span className="text-meta text-pretty break-words text-muted-foreground">
            {status.detail}
          </span>
        ) : null}
      </span>
      {status.action && !hideAction ? (
        (() => {
          const actionGlyph = status.action.icon ? kernelIconGlyph(status.action.icon) : undefined;
          if (actionGlyph) {
            return (
              <TooltipProvider disableHoverableContent>
                <IconButton
                  className="size-8 shrink-0 cursor-pointer border border-border/70 hover:bg-hover hover:text-foreground"
                  disabled={status.action.enabled === false || !onAction}
                  icon={createElement(actionGlyph, { className: 'size-3.5' })}
                  label={status.action.tooltip || status.action.label}
                  onClick={onAction}
                  size="default"
                  type="button"
                  variant="ghost"
                />
              </TooltipProvider>
            );
          }
          return (
            <Button
              className="shrink-0 cursor-pointer"
              disabled={status.action.enabled === false || !onAction}
              onClick={onAction}
              size="xs"
              type="button"
              variant="outline"
            >
              {status.action.label}
            </Button>
          );
        })()
      ) : null}
    </div>
  );
}

function TabTitle({
  title,
  icon,
  iconsOnly,
}: {
  title: string;
  icon?: string;
  iconsOnly: boolean;
}) {
  const glyph = icon ? kernelIconGlyph(icon) : undefined;
  return (
    <>
      {glyph ? createElement(glyph, { 'aria-hidden': true, className: 'size-3.5' }) : null}
      <span
        className={cn(
          // A narrow dialog shows only the tabs' icons; a narrow window keeps the open tab's name.
          glyph && 'group-data-[state=inactive]/tab:@max-[26rem]/dialog:sr-only',
          glyph && iconsOnly && 'sr-only',
        )}
      >
        {title}
      </span>
    </>
  );
}

export function ClioDialog({
  props,
  context,
  buildChild,
}: {
  props: Props & { setOpen?: (value: boolean) => void; setActiveTab?: (value: string) => void };
  context: RawActionContext & { componentModel: { properties: Record<string, unknown> } };
  buildChild: (id: string) => ReactNode;
}) {
  const raw = context.componentModel.properties as RawDialog;
  const open = props.open === true;
  const newest = useDialogStepsAsideForPages(open, props.title);
  const aside = useDialogsAside();
  const openFailure = useDialogOpenFailure();
  const serverTesting = props.status?.tone === 'busy';
  const [busy, setBusy] = useState<'test' | 'stop' | 'confirm' | 'cancel' | 'back' | undefined>();
  const [closing, setClosing] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (!open && dismissed) setDismissed(false);
    if (!open && busy) setBusy(undefined);
  }
  // A page this dialog asked for that didn't open says so here, where the person returns.
  const status: Status | undefined =
    openFailure !== undefined && newest
      ? {
          tone: 'negative',
          text: t`Couldn't open the page`,
          detail: openFailure || undefined,
        }
      : serverTesting
        ? props.status
        : busy === 'test'
          ? { tone: 'busy', text: t`Testing connection…` }
          : props.status;
  const closingRef = useRef(false);
  const sentCloseRef = useRef<unknown>(undefined);
  const setOpen = props.setOpen;
  // Aside, closing, or locally dismissed (when open is not writable), the dialog is off screen.
  const shown = open && !aside && !closing && !dismissed;
  // A plugin page's asks (a Test's connection to a private host) answer here, above the modal.
  const asks = useA2uiPageAsks(shown);
  useEffect(() => {
    if (!open && !closing) sentCloseRef.current = undefined;
  }, [open, closing]);
  const press = useCallback(
    (which: 'test' | 'stop' | 'confirm' | 'cancel' | 'back', action: unknown) => {
      if (!action || closingRef.current) return;
      setBusy(which);
      void fireRawAction(context, action).finally(() =>
        setBusy((current) => (current === which ? undefined : current)),
      );
    },
    [context],
  );
  const close = useCallback(() => {
    if (!open || closingRef.current || busy === 'cancel') return;
    if (raw.onClose && sentCloseRef.current === raw.onClose) return;
    setOpen?.(false);
    const action = raw.onClose;
    if (!action) {
      if (!setOpen) setDismissed(true);
      return;
    }
    closingRef.current = true;
    sentCloseRef.current = action;
    setClosing(true);
    void fireRawAction(context, action).finally(() => {
      closingRef.current = false;
      setClosing(false);
    });
  }, [busy, context, open, raw.onClose, setOpen]);
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });
  useEffect(() => {
    if (!shown) return;
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      // Leave Escape to an open Radix menu, select, or popover inside the dialog first.
      if (document.querySelector('[data-radix-popper-content-wrapper]')) return;
      event.preventDefault();
      closeRef.current();
    };
    window.addEventListener('keydown', onEscape);
    return () => window.removeEventListener('keydown', onEscape);
  }, [shown]);

  const tabs = props.tabs;
  const [localTab, setLocalTab] = useState<string>();
  const bound = isBoundToPath(raw.activeTab);
  const sent = typeof props.activeTab === 'string' ? props.activeTab : undefined;
  const wanted = bound ? sent : (localTab ?? sent);
  const activeTab = tabs?.some((tab) => tab.id === wanted) ? wanted : tabs?.[0]?.id;
  const chooseTab = (id: string) => {
    if (bound) props.setActiveTab?.(id);
    else setLocalTab(id);
    if (raw.onTabChange) void fireRawAction(context, raw.onTabChange, { tab: id, value: id });
  };
  const railShown =
    props.rail && (!props.rail.tabs || !tabs || props.rail.tabs.includes(activeTab ?? ''));

  const testEnabled = Boolean(
    props.test &&
      props.test.enabled !== false &&
      busy !== 'test' &&
      busy !== 'stop' &&
      !serverTesting,
  );
  const testRef = useRef(() => {});
  useEffect(() => {
    testRef.current = () => press('test', raw.test?.action);
  });
  useEffect(() => {
    if (!shown || !testEnabled) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' || !event.shiftKey || !(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      testRef.current();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shown, testEnabled]);

  const [bodyEl, setBodyEl] = useState<HTMLDivElement | null>(null);
  const prevScrollRef = useRef<{ shown: boolean; tab?: string; scrollHeight: number }>({
    shown: false,
    tab: undefined,
    scrollHeight: 0,
  });

  useEffect(() => {
    if (!shown || !bodyEl) {
      prevScrollRef.current = { shown: false, tab: activeTab, scrollHeight: 0 };
      return;
    }
    const update = () => {
      const prev = prevScrollRef.current;
      const height = bodyEl.scrollHeight;
      const grew =
        prev.shown &&
        prev.tab === activeTab &&
        prev.scrollHeight > 0 &&
        height > prev.scrollHeight + 24 &&
        height > bodyEl.clientHeight + 24;
      prevScrollRef.current = { shown: true, tab: activeTab, scrollHeight: height };
      if (grew) {
        const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        const target = Math.max(0, Math.min(prev.scrollHeight - 140, height - bodyEl.clientHeight));
        if (target > bodyEl.scrollTop + 16) {
          bodyEl.scrollTo({ top: target, behavior: reduced ? 'instant' : 'smooth' });
        }
      }
    };
    update();
    if (typeof MutationObserver === 'undefined') return;
    let raf = 0;
    const schedule = () => {
      if (raf) cancelAnimationFrame(raf);
      raf = requestAnimationFrame(update);
    };
    const observer = new MutationObserver(schedule);
    observer.observe(bodyEl, { childList: true, subtree: true });
    return () => {
      if (raf) cancelAnimationFrame(raf);
      observer.disconnect();
    };
  }, [shown, activeTab, bodyEl]);

  const stopAction = serverTesting ? raw.status?.action?.action : undefined;
  const stopping = busy === 'stop';
  const testing = busy === 'test' || serverTesting;
  const showStop = testing || stopping;
  // Don't draw a second Stop button inside StatusLine when the footer button covers it.
  const footerCoversStop = Boolean(props.test && serverTesting && stopAction);
  const rawStopLabel = serverTesting ? props.status?.action?.label : undefined;
  const stopLabel = rawStopLabel && rawStopLabel !== 'Stop' ? rawStopLabel : t`Stop`;
  const stopTest = () => {
    if (stopping) return;
    if (stopAction) {
      press('stop', stopAction);
      return;
    }
    setBusy(undefined);
  };
  const testButton = props.test ? (
    <IconButton
      aria-keyshortcuts={showStop ? undefined : 'Control+Shift+Enter'}
      className="size-7 shrink-0 cursor-pointer border border-border bg-background text-foreground hover:bg-muted hover:text-foreground"
      data-footer-action=""
      disabled={stopping || (!testing && !testEnabled)}
      icon={
        showStop ? (
          stopAction ? (
            <SquareIcon className="size-3.5" />
          ) : (
            <RingSpinner />
          )
        ) : (
          <PlugIcon className="size-3.5" />
        )
      }
      label={showStop ? stopLabel : props.test.label}
      onClick={() => (testing ? stopTest() : press('test', raw.test?.action))}
      size="sm"
      type="button"
      variant="outline"
    />
  ) : undefined;

  const backAction = raw.back?.action ?? raw.cancel?.action;
  const hasExplicitBack = Boolean(props.back && raw.back?.action);
  const backButton =
    hasExplicitBack && props.back ? (
      <Button
        className="cursor-pointer"
        data-footer-action=""
        disabled={props.back.enabled === false || busy === 'back' || closing}
        onClick={() => press('back', raw.back?.action)}
        type="button"
        variant="outline"
      >
        {props.back.label}
      </Button>
    ) : backAction && props.cancel ? (
      <Button
        className="cursor-pointer"
        data-footer-action=""
        disabled={busy === 'cancel' || closing}
        onClick={() => press('cancel', backAction)}
        type="button"
        variant="outline"
      >
        {props.cancel.label}
      </Button>
    ) : undefined;
  const footerStart =
    backButton || testButton || props.footerNote ? (
      <TooltipProvider disableHoverableContent>
        <div className="flex min-w-0 items-center gap-2">
          {backButton}
          {testButton}
          {props.footerNote ? (
            <span className="min-w-0 truncate text-xs text-muted-foreground">
              {props.footerNote}
            </span>
          ) : null}
        </div>
      </TooltipProvider>
    ) : undefined;
  const body = tabs ? (
    <TooltipProvider disableHoverableContent>
      <Tabs onValueChange={chooseTab} value={activeTab}>
        <TabsList
          className="clio-scrollbar h-9 w-full shrink-0 flex-nowrap justify-start gap-0 overflow-x-auto overflow-y-hidden rounded-none border-b px-0 py-0 group-data-horizontal/tabs:h-9"
          variant="line"
        >
          {tabs.map((tab) => {
            const trigger = (
              <TabsTrigger
                className="group/tab h-8 flex-none cursor-pointer gap-1.5 whitespace-nowrap px-2.5 text-menu hover:text-foreground"
                key={tab.id}
                value={tab.id}
              >
                <TabTitle icon={tab.icon} iconsOnly={props.width === 'narrow'} title={tab.title} />
              </TabsTrigger>
            );
            const tip = tab.tooltip ?? (props.width === 'narrow' ? tab.title : undefined);
            return tip ? (
              <NamedTooltip key={tab.id} label={tip}>
                {trigger}
              </NamedTooltip>
            ) : (
              trigger
            );
          })}
        </TabsList>
        {railShown ? <StepRail step={props.rail!.step} steps={props.rail!.steps} /> : null}
        {tabs.map((tab) => (
          <TabsContent className="grid min-w-0 gap-3 pt-1" key={tab.id} value={tab.id}>
            {buildChild(tab.child)}
          </TabsContent>
        ))}
      </Tabs>
    </TooltipProvider>
  ) : (
    <div className="grid min-w-0 gap-3">
      {railShown ? <StepRail step={props.rail!.step} steps={props.rail!.steps} /> : null}
      {props.content ? buildChild(props.content) : null}
    </div>
  );

  return (
    <>
      {props.trigger ? (
        // Pressing the trigger opens the dialog here and still sends the trigger's own action.
        <span
          className="contents"
          data-slot="dialog-trigger"
          onClickCapture={() => {
            setDismissed(false);
            props.setOpen?.(true);
          }}
        >
          {buildChild(props.trigger)}
        </span>
      ) : null}
      <DialogFrame
        alert={props.alert ?? props.confirm?.tone === 'destructive'}
        bodyInset="edge"
        cancelLabel={hasExplicitBack ? props.cancel?.label : backAction ? null : props.cancel?.label}
        className={cn(
          '@container/dialog',
          props.width === 'narrow' && 'w-[clamp(320px,30vw,440px)]',
          props.width === 'wide' && 'w-[clamp(340px,56vw,880px)]',
        )}
        confirm={
          props.confirm
            ? {
                label: props.confirm.label,
                tone: props.confirm.tone,
                disabled: props.confirm.enabled === false || busy === 'confirm',
                onConfirm: () => press('confirm', raw.confirm?.action),
              }
            : undefined
        }
        description={props.description}
        footerStart={footerStart}
        narrow={tabs ? 'window' : 'sheet'}
        onOpenChange={(next) => {
          if (!next) close();
        }}
        open={shown}
        title={props.title}
      >
        <div className="flex min-h-0 min-w-0 flex-col gap-2 max-[599px]:h-full">
          <div
            className={cn(
              'clio-scrollbar grid min-h-0 min-w-0 flex-1 content-start gap-3 overflow-y-auto pb-2',
              props.width === 'wide'
                ? 'max-h-[min(46rem,calc(100dvh-14rem))]'
                : 'max-h-[min(36rem,calc(100dvh-14rem))]',
            )}
            data-slot="dialog-body"
            ref={setBodyEl}
          >
            {/* The dialog portals past the surface's own root, so mark its body as one for index.css's catalog styles. */}
            <div className="contents" data-slot="a2ui-surface-root">
              {body}
            </div>
            {asks ? (
              <div className="min-w-0" data-slot="dialog-asks">
                {asks}
              </div>
            ) : null}
          </div>
          {status ? (
            <StatusLine
              hideAction={footerCoversStop}
              onAction={
                status === props.status && raw.status?.action?.action
                  ? () => void fireRawAction(context, raw.status?.action?.action)
                  : undefined
              }
              status={status}
            />
          ) : null}
        </div>
      </DialogFrame>
      {open && aside && newest ? <UnhostedDialogReturnChip /> : null}
    </>
  );
}

// oxlint-disable-next-line react/only-export-components
export const ClioDialogCatalogComponent = createComponentImplementation(
  { name: 'clio.dialog.v1', schema: dialogSchema },
  ({ props, context, buildChild }) => (
    <ClioDialog
      buildChild={buildChild}
      context={context as unknown as Parameters<typeof ClioDialog>[0]['context']}
      props={props as unknown as Parameters<typeof ClioDialog>[0]['props']}
    />
  ),
);
