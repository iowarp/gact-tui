import type { FlowRun } from '@clio/core/v3';
import { FileTextIcon } from 'lucide-react';
import { useContext, useMemo } from 'react';
import type { FlowPresentation } from '@/hooks/use-flow-presentation';
import { cn } from '@/lib/utils';
import { FlowPayloadSection } from './flow-payload-section';
import type { FlowPick } from './flow-railroad';
import type { FlowQuestion } from './flow-run-edits';
import { FlowStall } from './flow-run-parts';
import { flowNormalizedResult } from './flow-run-presentation';
import { FlowStepInlineBand } from './flow-step-details';
import { PresentationNavigation } from './presentation-navigation';
import { ph, t } from '@lingui/core/macro';

/**
 * Neutral bottom detail band shared by the Flow Card and Flow Panel:
 * - When `selectedPick` is undefined: shows `Flow result` (readable `<FlowPayloadSection>`
 *   + clickable `Also produced` strip) or a plain pending message while running, or `FlowStall`.
 * - When `selectedPick` is set: swaps in place to `<FlowStepInlineBand>` for that step.
 */
export function FlowDetailBand({
  run,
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

  const hasResult = Boolean(normalized.answer?.trim()) || normalized.raw !== undefined;
  const isRunning = run.status === 'running';

  return (
    <div
      className={cn('min-w-0 border-t border-border/70 bg-card/35 px-3.5 py-3', className)}
      data-slot="flow-detail-band"
    >
      {selectedPick ? (
        <FlowStepInlineBand
          elapsed={presentation.elapsed}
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
          {normalized.alsoProduced.length > 0 ? (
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
              </div>
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
