import type { FlowRunUsage } from '@clio/core/v3';
import { useMemo, useState } from 'react';
import { Button } from '@clio/view-kit/react/button';
import type { FlowPresentation } from '@/hooks/use-flow-presentation';
import { cn } from '@clio/view-kit/react/cn';
import { FlowDiagram } from './flow-diagram';
import { layoutParents, seriesParallel, type SeriesParallel } from './flow-diagram-source';
import { flowPresentationPicks } from './flow-presentation-picks';
import type { FlowPick } from './flow-railroad';
import type { FlowQuestion } from './flow-run-edits';
import { FlowLegend } from './flow-run-parts';
import { flowStepSubtext, type FlowTone } from './flow-run-presentation';
import { FlowStepInlineBand } from './flow-step-details';
import { ph, plural, t } from '@lingui/core/macro';

interface StageItem {
  key: string;
  label: string;
  tone: FlowTone;
  statusLabel: string;
  muted?: boolean;
  subtext?: string;
  chosen?: boolean;
  pick: FlowPick;
}

const VERTICAL_NODE_TONE: Record<FlowTone, string> = {
  done: 'border-status-supported-foreground/30 bg-status-supported text-status-supported-foreground',
  partial: 'border-warning/50 bg-warning/15 text-warning-foreground',
  blocked: 'border-warning/60 bg-warning/15 text-warning-foreground',
  running: 'border-status-running-foreground/40 bg-status-running text-status-running-foreground',
  waiting: 'border-border bg-muted/40 text-muted-foreground',
  proposed: 'border-dashed border-warning/50 bg-warning/10 text-warning-foreground',
  failed: 'border-status-refuted-foreground/40 bg-status-refuted text-status-refuted-foreground',
  cancelled: 'border-border bg-muted/40 text-muted-foreground line-through',
  unknown: 'border-border/60 bg-muted/25 text-muted-foreground',
};

/** Group steps or members into ordered top-to-bottom stages for narrow (`<= 640px`) viewports. */
function buildVerticalStages(
  flow: string,
  presentation: FlowPresentation,
): StageItem[][] {
  const { steps, members, closing, verdict } = presentation;

  if (steps.length > 0) {
    const parents = layoutParents(steps);
    const depth = new Map<string, number>();
    const computeDepth = (id: string, visiting = new Set<string>()): number => {
      const cached = depth.get(id);
      if (cached !== undefined) return cached;
      if (visiting.has(id)) return 0;
      visiting.add(id);
      const stepParents = parents.get(id) ?? [];
      if (stepParents.length === 0) {
        depth.set(id, 0);
        return 0;
      }
      let maxParent = -1;
      for (const parent of stepParents) {
        maxParent = Math.max(maxParent, computeDepth(parent, visiting));
      }
      const d = maxParent + 1;
      depth.set(id, d);
      return d;
    };

    const grouped = new Map<number, StageItem[]>();
    for (const step of steps) {
      const d = computeDepth(step.id);
      const bucket = grouped.get(d) ?? [];
      const subtext = flowStepSubtext(step);
      bucket.push({
        key: step.id,
        label: step.label ?? step.id,
        tone: step.status.tone,
        statusLabel: step.status.label,
        ...(step.muted ? { muted: true } : {}),
        ...(subtext ? { subtext } : {}),
        pick: { kind: 'step', step },
      });
      grouped.set(d, bucket);
    }

    return [...grouped.entries()]
      .sort(([a], [b]) => a - b)
      .map(([, items]) => items);
  }

  if (members.length > 0) {
    const stages: StageItem[][] = [
      members.map((member) => ({
        key: member.key,
        label: member.perspective?.trim() || member.label,
        tone: member.status.tone,
        statusLabel: member.status.label,
        chosen: member.chosen,
        pick: { kind: 'member', member },
      })),
    ];
    if (closing) {
      stages.push([
        {
          key: 'closing',
          label: closing.label,
          tone: closing.state.tone,
          statusLabel: closing.state.label,
          pick: {
            kind: 'closing',
            label: closing.label,
            state: closing.state,
            flow,
            verdict,
          },
        },
      ]);
    }
    return stages;
  }

  return [];
}

/**
 * A run's Flow map:
 * - Above 640px container width: CSP-safe horizontal Pele railroad diagram.
 * - At or below 640px container width (side panel / phone): automatic vertical
 *   top-to-bottom stage track (matching `option-b-3-right-panel-520.png`).
 */
export function FlowTrack({
  flow,
  flowHandle,
  presentation,
  onOpenHandle,
  selected: controlledSelected,
  openInPanel,
  onSelect: controlledOnSelect,
  onClearSelection: controlledOnClearSelection,
  renderInlineDetails,
  fontSize,
  scale,
  className,
  usage,
  historyUnavailable,
  questions,
  sessionId,
  active = true,
}: {
  sessionId?: string;
  flowHandle?: string;
  questions?: readonly FlowQuestion[];
  flow: string;
  presentation: FlowPresentation;
  usage?: FlowRunUsage;
  onOpenHandle: (handle: string) => void;
  selected?: string;
  openInPanel?: string;
  onSelect?: (key: string) => void;
  onClearSelection?: () => void;
  renderInlineDetails?: boolean;
  fontSize?: number;
  scale?: number;
  className?: string;
  historyUnavailable?: boolean;
  active?: boolean;
}) {
  const isControlled = controlledOnSelect !== undefined;
  const [internalSelected, setInternalSelected] = useState<string>();
  const selected = isControlled ? controlledSelected : internalSelected;
  const showInlineDetails = renderInlineDetails ?? !isControlled;

  const { diagram, steps, members, elapsed } = presentation;
  const railroad = diagram?.kind === 'railroad' ? diagram.railroad : undefined;

  const picks = useMemo(() => flowPresentationPicks(flow, presentation), [flow, presentation]);
  const stages = useMemo(() => buildVerticalStages(flow, presentation), [flow, presentation]);
  const verticalTree = useMemo(() => {
    if (steps.length === 0) return null;
    const shape = seriesParallel(steps);
    if (!shape) return null;
    const byId = new Map<string, StageItem>();
    for (const step of steps) {
      const subtext = flowStepSubtext(step);
      byId.set(step.id, {
        key: step.id,
        label: step.label ?? step.id,
        tone: step.status.tone,
        statusLabel: step.status.label,
        ...(step.muted ? { muted: true } : {}),
        ...(subtext ? { subtext } : {}),
        pick: { kind: 'step', step },
      });
    }
    return { shape, byId };
  }, [steps]);

  const pick = selected ? picks.get(selected)?.pick : undefined;
  const selectedName = selected ? picks.get(selected)?.name : undefined;
  const openInPanelName = openInPanel ? picks.get(openInPanel)?.name : undefined;

  const select = (key: string) => {
    if (isControlled) {
      controlledOnSelect(key);
    } else {
      setInternalSelected((prev) => (prev === key ? undefined : key));
    }
  };

  const clearSelection = () => {
    if (isControlled) {
      controlledOnClearSelection?.();
    } else {
      setInternalSelected(undefined);
    }
  };

  const kind = steps.length || flow === 'workflow' ? 'step' : flow === 'arena' ? 'entry' : 'member';
  const selectHint =
    kind === 'step'
      ? t`Select a step to inspect`
      : kind === 'entry'
        ? t`Select an entry to inspect`
        : t`Select a member to inspect`;
  const selectLabel =
    kind === 'step' ? t`Select a step` : kind === 'entry' ? t`Select an entry` : t`Select a member`;

  return (
    <div className="@container/flow grid min-w-0 gap-2" data-slot="flow-track">
      {diagram ? (
        <div className="hidden min-w-0 @[641px]/flow:block">
          <FlowDiagram
            active={active}
            className={cn(
              'rounded-lg border border-border/70 bg-background/60 p-2.5',
              className,
            )}
            fontSize={fontSize}
            onClearSelection={clearSelection}
            onSelect={select}
            openInPanel={openInPanel}
            scale={scale}
            selected={selected}
            spec={diagram}
          />
        </div>
      ) : null}

      {verticalTree || stages.length > 0 ? (
        <div
          className={cn(
            'grid min-w-0 gap-0 rounded-lg border border-border/70 bg-background/60 p-3',
            diagram ? '@[641px]/flow:hidden' : 'block',
          )}
          data-slot="flow-vertical-track"
          onClick={(event) => {
            if (event.target === event.currentTarget) clearSelection();
          }}
        >
          {verticalTree ? (
            <VerticalSeriesParallel
              byId={verticalTree.byId}
              onSelect={select}
              openInPanel={openInPanel}
              part={verticalTree.shape}
              selected={selected}
            />
          ) : (
            stages.map((stage, stageIndex) => (
              <div className="grid min-w-0" key={`stage-${stageIndex}`}>
                {stageIndex > 0 ? (
                  <div aria-hidden="true" className="flex justify-center py-0.5">
                    <div className="h-3.5 w-px bg-border" />
                  </div>
                ) : null}
                {stage.length > 1 ? (
                  <div className="grid min-w-0 gap-1.5 rounded-md border border-dashed border-border/80 bg-muted/20 p-2">
                    <span className="text-[11px] font-medium text-muted-foreground">
                      {plural(stage.length, {
                        one: '# step in parallel',
                        other: '# in parallel',
                      })}
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {stage.map((item) => (
                        <VerticalStageNode
                          isOpenInPanel={openInPanel === item.key}
                          isSelected={selected === item.key}
                          item={item}
                          key={item.key}
                          onSelect={select}
                        />
                      ))}
                    </div>
                  </div>
                ) : (
                  <div className="flex justify-center">
                    {stage[0] ? (
                      <VerticalStageNode
                        isOpenInPanel={openInPanel === stage[0].key}
                        isSelected={selected === stage[0].key}
                        item={stage[0]}
                        onSelect={select}
                      />
                    ) : null}
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      ) : null}

      {!railroad && picks.size > 0 && diagram ? (
        <div
          aria-label={selectLabel}
          className="hidden flex-wrap gap-1 @[641px]/flow:flex"
          role="group"
        >
          {[...picks.entries()].map(([key, entry]) => (
            <Button
              aria-pressed={key === selected}
              className="h-6 cursor-pointer px-2 text-xs"
              key={key}
              onClick={() => select(key)}
              size="xs"
              type="button"
              variant={key === selected ? 'secondary' : 'outline'}
            >
              {entry.name}
            </Button>
          ))}
        </div>
      ) : null}

      {!diagram && stages.length === 0 ? (
        <p
          className="text-xs text-muted-foreground"
          role={historyUnavailable ? 'status' : undefined}
        >
          {historyUnavailable
            ? t`Task history was not recorded for this stopped flow. Whether it started any tasks is unknown.`
            : t`The flow has not started any task yet.`}
        </p>
      ) : null}

      {diagram?.kind === 'graph' ? (
        <p className="text-xs text-muted-foreground">{diagram.note}</p>
      ) : null}

      {picks.size > 0 ? (
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <FlowLegend
            toneWords={(() => {
              const map = new Map<FlowTone, string>();
              if (railroad) {
                for (const mark of railroad.marks) {
                  if (!mark.muted && mark.stateWord && !map.has(mark.tone)) {
                    map.set(mark.tone, mark.stateWord);
                  }
                }
              } else {
                for (const step of steps) {
                  if (!step.muted && !map.has(step.status.tone)) {
                    map.set(step.status.tone, step.status.word);
                  }
                }
              }
              return map;
            })()}
            tones={
              railroad
                ? railroad.marks.filter((mark) => !mark.muted).map((mark) => mark.tone)
                : [
                    ...steps.filter((step) => !step.muted).map((step) => step.status.tone),
                    ...members.map((member) => member.status.tone),
                    ...(presentation.closing ? [presentation.closing.state.tone] : []),
                  ]
            }
          />
          <span className="ml-auto truncate text-[11px]">
            {openInPanelName
              ? t`Open in panel: ${ph({ name: openInPanelName })}`
              : selectedName
                ? t`Selected: ${ph({ name: selectedName })}`
                : selectHint}
          </span>
        </div>
      ) : null}

      {showInlineDetails && pick ? (
        <FlowStepInlineBand
          elapsed={elapsed}
          flowHandle={flowHandle}
          flows={presentation.flows}
          onClose={clearSelection}
          onOpenHandle={onOpenHandle}
          pick={pick}
          questions={questions}
          sessionId={sessionId}
          usage={usage}
        />
      ) : null}
    </div>
  );
}

function VerticalSeriesParallel({
  part,
  byId,
  selected,
  openInPanel,
  onSelect,
}: {
  part: SeriesParallel;
  byId: ReadonlyMap<string, StageItem>;
  selected?: string;
  openInPanel?: string;
  onSelect: (key: string) => void;
}) {
  if (part.kind === 'step') {
    const item = byId.get(part.id);
    if (!item) return null;
    return (
      <div className="flex min-w-0 w-full justify-center">
        <VerticalStageNode
          isOpenInPanel={openInPanel === item.key}
          isSelected={selected === item.key}
          item={item}
          onSelect={onSelect}
        />
      </div>
    );
  }

  if (part.kind === 'seq') {
    return (
      <div className="grid min-w-0">
        {part.items.map((child, index) => (
          <div className="grid min-w-0" key={`seq-${index}`}>
            {index > 0 ? (
              <div aria-hidden="true" className="flex justify-center py-0.5">
                <div className="h-3.5 w-px bg-border" />
              </div>
            ) : null}
            <VerticalSeriesParallel
              byId={byId}
              onSelect={onSelect}
              openInPanel={openInPanel}
              part={child}
              selected={selected}
            />
          </div>
        ))}
      </div>
    );
  }

  const hasMultiStepLane = part.items.some((branch) => branch.kind !== 'step');
  return (
    <div className="grid min-w-0 gap-1.5 rounded-md border border-dashed border-border/80 bg-muted/20 p-2">
      <span className="text-[11px] font-medium text-muted-foreground">
        {plural(part.items.length, {
          one: '# step in parallel',
          other: '# in parallel',
        })}
      </span>
      {hasMultiStepLane ? (
        <div
          className={cn(
            'grid min-w-0 gap-2',
            part.items.length === 2 ? 'grid-cols-2' : 'grid-cols-1',
          )}
        >
          {part.items.map((branch, index) => (
            <div
              className="grid min-w-0 content-start rounded-md border border-border/60 bg-background/50 p-1.5"
              data-slot="flow-vertical-lane"
              key={`lane-${index}`}
            >
              <VerticalSeriesParallel
                byId={byId}
                onSelect={onSelect}
                openInPanel={openInPanel}
                part={branch}
                selected={selected}
              />
            </div>
          ))}
        </div>
      ) : (
        <div className="flex flex-wrap gap-1.5">
          {part.items.map((branch, index) => {
            if (branch.kind !== 'step') return null;
            const item = byId.get(branch.id);
            if (!item) return null;
            return (
              <VerticalStageNode
                isOpenInPanel={openInPanel === item.key}
                isSelected={selected === item.key}
                item={item}
                key={`${item.key}-${index}`}
                onSelect={onSelect}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}

function VerticalStageNode({
  item,
  isSelected,
  isOpenInPanel,
  onSelect,
}: {
  item: StageItem;
  isSelected: boolean;
  isOpenInPanel: boolean;
  onSelect: (key: string) => void;
}) {
  return (
    <button
      aria-pressed={isSelected}
      className={cn(
        'inline-flex min-w-0 max-w-full cursor-pointer flex-col items-center gap-0.5 rounded-xl border px-2.5 py-1 text-center text-xs font-medium leading-snug transition-colors hover:brightness-105 focus-visible:outline-2 focus-visible:outline-ring',
        item.muted
          ? 'border-dashed border-border/80 bg-muted/45 text-muted-foreground opacity-80'
          : VERTICAL_NODE_TONE[item.tone],
        isSelected && 'ring-2 ring-primary ring-offset-1 ring-offset-background',
        !isSelected &&
          isOpenInPanel &&
          'ring-2 ring-dashed ring-primary/65 ring-offset-1 ring-offset-background',
      )}
      data-hint={
        item.subtext
          ? `${item.label}: ${item.statusLabel} (${item.subtext})`
          : `${item.label}: ${item.statusLabel}`
      }
      onClick={() => onSelect(item.key)}
      type="button"
    >
      <span className="max-w-full break-words">{item.label}</span>
      {item.subtext ? (
        <span className="max-w-full break-words text-[10px] font-normal text-muted-foreground">
          {item.subtext}
        </span>
      ) : null}
    </button>
  );
}
