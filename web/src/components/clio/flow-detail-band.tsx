import type { FlowRun } from '@clio/core/v3';
import { ArrowRightIcon, ArrowRightLeftIcon, FileTextIcon } from 'lucide-react';
import { useContext, useMemo, useState } from 'react';
import { Dialog } from '@clio/view-kit/react/dialog';
import type { FlowPresentation } from '@/hooks/use-flow-presentation';
import { cn } from '@clio/view-kit/react/cn';
import { FlowPayloadSection } from './flow-payload-section';
import type { FlowPick } from './flow-railroad';
import type { FlowQuestion } from './flow-run-edits';
import { FlowStall } from './flow-run-parts';
import { flowNormalizedResult, type FlowReplacedStateValue } from './flow-run-presentation';
import { FlowStepInlineBand } from './flow-step-details';
import { PresentationNavigation } from './presentation-navigation';
import { ResultDialogContent } from './result-dialog-content';
import { ph, plural, t } from '@lingui/core/macro';

function formatStateValue(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function ReplacedStateStepLink({
  label,
  handle,
  fallback,
  onSelect,
}: {
  label?: string;
  handle?: string;
  fallback: string;
  onSelect?: (handle: string) => void;
}) {
  const text = label || (handle ? `${handle.slice(0, 14)}…` : fallback);
  if (handle && onSelect) {
    return (
      <button
        className="cursor-pointer font-medium text-primary hover:underline"
        data-hint={handle}
        onClick={() => onSelect(handle)}
        type="button"
      >
        {text}
      </button>
    );
  }
  return <span className="font-medium text-foreground">{text}</span>;
}

function ReplacedStateDialog({
  open,
  onOpenChange,
  flowTitle,
  items,
  onOpenHandle,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  flowTitle: string;
  items: readonly FlowReplacedStateValue[];
  onOpenHandle: (handle: string) => void;
}) {
  const openStep = (handle: string) => {
    onOpenChange(false);
    onOpenHandle(handle);
  };
  return (
    <Dialog onOpenChange={onOpenChange} open={open}>
      <ResultDialogContent
        description={t`When more than one step writes the same workflow state key, the later step in the workflow definition wins and replaces the earlier value.`}
        icon={<ArrowRightLeftIcon />}
        title={t`${ph({ name: flowTitle })}: State values replaced`}
      >
        <div className="grid gap-2.5" data-slot="flow-replaced-state-list">
          {items.map((item, index) => {
            const hasEarlier = 'earlierValue' in item;
            const hasLater = 'laterValue' in item;
            return (
              <div
                className="grid gap-2 rounded-lg border border-border/80 bg-card/50 p-3 text-xs"
                key={`${item.key}:${item.earlierHandle ?? ''}:${item.laterHandle ?? ''}:${index}`}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] font-medium text-foreground">
                    {item.key}
                  </code>
                  <div className="inline-flex flex-wrap items-center gap-1.5 text-muted-foreground">
                    <ReplacedStateStepLink
                      fallback={t`Earlier step`}
                      handle={item.earlierHandle}
                      label={item.earlierStep}
                      onSelect={openStep}
                    />
                    <ArrowRightIcon aria-hidden="true" className="size-3 shrink-0" />
                    <ReplacedStateStepLink
                      fallback={t`Later step`}
                      handle={item.laterHandle}
                      label={item.laterStep}
                      onSelect={openStep}
                    />
                  </div>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <div className="grid gap-1 rounded-md border border-border/60 bg-muted/30 p-2">
                    <span className="text-[11px] font-medium text-muted-foreground">
                      {item.earlierStep
                        ? t`Replaced (${ph({ step: item.earlierStep })})`
                        : t`Replaced value`}
                    </span>
                    {hasEarlier ? (
                      <pre className="m-0 whitespace-pre-wrap break-words font-mono text-[11px] leading-4 text-muted-foreground">
                        {formatStateValue(item.earlierValue)}
                      </pre>
                    ) : (
                      <span className="text-[11px] text-muted-foreground">{t`Not recorded`}</span>
                    )}
                  </div>
                  <div className="grid gap-1 rounded-md border border-border/60 bg-background/80 p-2">
                    <span className="text-[11px] font-medium text-muted-foreground">
                      {item.laterStep
                        ? t`Kept (${ph({ step: item.laterStep })})`
                        : t`Kept value`}
                    </span>
                    {hasLater ? (
                      <pre className="m-0 whitespace-pre-wrap break-words font-mono text-[11px] leading-4 text-foreground">
                        {formatStateValue(item.laterValue)}
                      </pre>
                    ) : (
                      <span className="text-[11px] text-muted-foreground">{t`Not recorded`}</span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </ResultDialogContent>
    </Dialog>
  );
}

/**
 * Neutral bottom detail band shared by the Flow Card and Flow Panel:
 * - When `selectedPick` is undefined: shows `Flow result` (readable `<FlowPayloadSection>`
 *   + clickable `Also produced` strip) or a plain pending message while running, or `FlowStall`.
 * - When `selectedPick` is set: swaps in place to `<FlowStepInlineBand>` for that step.
 */
export function FlowDetailBand({
  run,
  flowHandle,
  flowTitle,
  presentation,
  selectedPick,
  questions = [],
  sessionId,
  onOpenHandle,
  onClearSelection,
  className,
}: {
  run: FlowRun;
  flowHandle?: string;
  flowTitle: string;
  presentation: FlowPresentation;
  selectedPick?: FlowPick;
  questions?: readonly FlowQuestion[];
  sessionId?: string;
  onOpenHandle: (handle: string) => void;
  onClearSelection: () => void;
  className?: string;
}) {
  const navigation = useContext(PresentationNavigation);
  const onOpenFile = navigation?.onOpenFile;
  const normalized = useMemo(() => flowNormalizedResult(run), [run]);
  const [replacedDialogOpen, setReplacedDialogOpen] = useState(false);
  const effectiveFlowHandle = flowHandle || run.root_handle || undefined;

  const hasResult = Boolean(normalized.answer?.trim()) || normalized.raw !== undefined;
  const isRunning = run.status === 'running';
  const showAlsoProduced =
    normalized.alsoProduced.length > 0 || normalized.replacedState.length > 0;

  return (
    <div
      className={cn('min-w-0 border-t border-border/70 bg-card/35 px-3.5 py-3', className)}
      data-slot="flow-detail-band"
    >
      {selectedPick ? (
        <FlowStepInlineBand
          elapsed={presentation.elapsed}
          flowHandle={effectiveFlowHandle}
          flows={presentation.flows}
          onClose={onClearSelection}
          onOpenHandle={onOpenHandle}
          pick={selectedPick}
          questions={questions}
          sessionId={sessionId}
          usage={run.usage}
        />
      ) : isRunning ? (
        <FlowPayloadSection
          dialogTitle={t`${ph({ name: flowTitle })}: Flow result`}
          emptyMessage={t`Hasn't returned yet. ${ph({ name: flowTitle })} is still running.`}
          label={t`Flow result`}
          previewLines={4}
        />
      ) : run.outcome && !hasResult ? (
        <FlowStall
          cancelled={run.status === 'cancelled'}
          details
          onOpenHandle={onOpenHandle}
          outcome={run.outcome}
        />
      ) : (
        <div className="grid min-w-0 gap-2.5">
          {run.outcome ? (
            <FlowStall
              cancelled={run.status === 'cancelled'}
              details
              onOpenHandle={onOpenHandle}
              outcome={run.outcome}
            />
          ) : null}
          <FlowPayloadSection
            dialogTitle={t`${ph({ name: flowTitle })}: Flow result`}
            emptyMessage={t`No result was recorded.`}
            label={t`Flow result`}
            previewLines={4}
            raw={normalized.raw}
            text={normalized.answer}
          />
          {showAlsoProduced ? (
            <div className="grid min-w-0 gap-1.5" data-slot="flow-also-produced">
              <span className="text-xs font-medium text-muted-foreground">{t`Also produced`}</span>
              <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                {normalized.alsoProduced.map((item, index) => {
                  const key = `${item.kind}:${item.path ?? item.key ?? item.label}:${index}`;
                  if (item.path && onOpenFile) {
                    return (
                      <button
                        className="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-md border border-border/80 bg-background/80 px-2 py-1 text-left text-xs text-foreground transition-colors hover:border-primary/50 hover:bg-accent/50"
                        data-hint={item.path}
                        key={key}
                        onClick={() => onOpenFile(item.path!)}
                        type="button"
                      >
                        <FileTextIcon
                          aria-hidden="true"
                          className="size-3.5 shrink-0 text-muted-foreground"
                        />
                        <span className="min-w-0 truncate font-medium">{item.label}</span>
                        {item.role ? (
                          <span className="shrink-0 text-[11px] text-muted-foreground">
                            ({item.role})
                          </span>
                        ) : null}
                      </button>
                    );
                  }
                  return (
                    <span
                      className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-border/60 bg-muted/40 px-2 py-1 text-xs text-muted-foreground"
                      data-hint={item.path}
                      key={key}
                    >
                      {item.path ? (
                        <FileTextIcon aria-hidden="true" className="size-3.5 shrink-0" />
                      ) : null}
                      <span className="min-w-0 truncate text-foreground/90">{item.label}</span>
                      {item.role ? (
                        <span className="shrink-0 text-[11px] text-muted-foreground">
                          ({item.role})
                        </span>
                      ) : null}
                    </span>
                  );
                })}
                {normalized.replacedState.length > 0 ? (
                  <button
                    className="inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded-md border border-border/80 bg-background/80 px-2 py-1 text-left text-xs text-foreground transition-colors hover:border-primary/50 hover:bg-accent/50"
                    data-slot="flow-replaced-state-trigger"
                    onClick={() => setReplacedDialogOpen(true)}
                    type="button"
                  >
                    <ArrowRightLeftIcon
                      aria-hidden="true"
                      className="size-3.5 shrink-0 text-muted-foreground"
                    />
                    <span className="min-w-0 truncate font-medium">
                      {plural(normalized.replacedState.length, {
                        one: '# value replaced by a later step',
                        other: '# values replaced by a later step',
                      })}
                    </span>
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}
          {replacedDialogOpen ? (
            <ReplacedStateDialog
              flowTitle={flowTitle}
              items={normalized.replacedState}
              onOpenChange={setReplacedDialogOpen}
              onOpenHandle={onOpenHandle}
              open={replacedDialogOpen}
            />
          ) : null}
        </div>
      )}
    </div>
  );
}
