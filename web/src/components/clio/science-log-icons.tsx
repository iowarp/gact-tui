import type { ScienceEntry } from '@clio/core/v3';
import {
  BotIcon,
  CheckIcon,
  EyeIcon,
  FlaskConicalIcon,
  GitBranchIcon,
  LayoutGridIcon,
  LightbulbIcon,
  LoaderCircleIcon,
  MessageCircleQuestionMarkIcon,
  ScaleIcon,
  ShieldCheckIcon,
  ShuffleIcon,
  SwordsIcon,
  type LucideIcon,
} from 'lucide-react';
import { Badge } from '@clio/view-kit/react/badge';
import { hintProps } from '@clio/view-kit/react/hover-hint';
import { cn } from '@clio/view-kit/react/cn';
import type { ScienceState, StudyNode } from './science-log-model';

const ENTRY_ICON: Record<ScienceEntry['type'], LucideIcon> = {
  question: MessageCircleQuestionMarkIcon,
  hypothesis: LightbulbIcon,
  experiment: FlaskConicalIcon,
  observation: EyeIcon,
  evidence: ScaleIcon,
  reframe: ShuffleIcon,
  conclusion: CheckIcon,
  conflict: SwordsIcon,
  view: LayoutGridIcon,
  check: ShieldCheckIcon,
  unknown: EyeIcon,
};

/** The entry's kind as a glyph; the row's accessible name carries the kind in text. */
export function EntryKindIcon({
  type,
  className,
}: {
  type: ScienceEntry['type'];
  className?: string;
}) {
  const Icon = ENTRY_ICON[type] ?? EyeIcon;
  return <Icon aria-hidden="true" className={cn('size-3.5 shrink-0', className)} />;
}

/** A study-list node's glyph: the question, a hypothesis or reframe, a delegated agent or a fork. */
export function StudyNodeIcon({ node, className }: { node: StudyNode; className?: string }) {
  if (node.kind === 'observation-group') return <EntryKindIcon className={className} type="observation" />;
  if (node.kind === 'entry')
    return <EntryKindIcon className={className} type={node.entryType ?? 'unknown'} />;
  const Icon =
    node.kind === 'question'
      ? MessageCircleQuestionMarkIcon
      : node.kind === 'hypothesis'
        ? LightbulbIcon
        : node.kind === 'reframe'
          ? ShuffleIcon
          : node.branchRelation === 'fork' || node.branchRelation === 'branch'
            ? GitBranchIcon
            : BotIcon;
  return <Icon aria-hidden="true" className={cn('size-3.5 shrink-0', className)} />;
}

const SCIENCE_STATE_CHIP: Record<ScienceState['tone'], string> = {
  running:
    'border-status-running-foreground/25 bg-status-running text-status-running-foreground',
  supported:
    'border-status-supported-foreground/25 bg-status-supported text-status-supported-foreground',
  refuted: 'border-destructive/30 bg-destructive/10 text-destructive',
  superseded:
    'border-status-superseded-foreground/25 bg-status-superseded text-status-superseded-foreground',
  neutral: 'border-border bg-muted/50 text-muted-foreground',
};

/** The state chip: always text, matching the shared status badge style and science-state tokens. */
export function ScienceStatus({ state, className }: { state: ScienceState; className?: string }) {
  return (
    <Badge
      variant="outline"
      className={cn(
        'shrink-0 gap-1 rounded-md px-1.5 py-0.5 text-label leading-4 font-medium',
        SCIENCE_STATE_CHIP[state.tone],
        className,
      )}
      data-tone={state.tone}
      {...hintProps(state.hint)}
    >
      {state.tone === 'running' ? (
        <LoaderCircleIcon aria-hidden="true" className="size-3 motion-safe:animate-spin" />
      ) : null}
      {state.label}
    </Badge>
  );
}
