import type { TranscriptSnapshot } from '@clio/core/v3';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowRightIcon,
  ExternalLinkIcon,
  FileTextIcon,
  MessagesSquareIcon,
  WrenchIcon,
  XIcon,
} from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useFlowTaskAnswer, useFlowTaskInput } from '@/hooks/use-flow-run';
import { useRepository } from '@/hooks/use-repository';
import { formatDuration } from '@/lib/format';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { ContentMarkdown } from './content-markdown';
import type { FlowCommEdge, FlowCommNode } from './flow-communication-model';
import {
  FlowMemberTranscript,
  formatMemberTokensAndCost,
  summarizeTranscriptMetrics,
  useFlowMemberTranscript,
} from './flow-member-transcript';
import { ClioStatus } from './status';
import type { SubagentOpenTarget } from './subagent-card';
import { ph, plural, t } from '@lingui/core/macro';

export type FlowCommSelection =
  | { kind: 'node'; id: string }
  | { kind: 'edge'; id: string }
  | undefined;

function useSelectedTaskDetail(handle: string | undefined) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  return useQuery({
    queryKey: queryKeys.key('flow-task-record', settings.endpoint, handle),
    enabled: Boolean(handle),
    queryFn: ({ signal }) => repository.agentTask(handle!, signal),
    staleTime: 15_000,
    retry: false,
  });
}

function formatClock(iso: string | undefined): string | undefined {
  if (!iso) return undefined;
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return undefined;
  return new Date(parsed).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function FlowCommunicationInspector({
  nodes,
  edges,
  selection,
  sessionId,
  transcripts,
  onSelect,
  onOpenHandle,
}: {
  nodes: readonly FlowCommNode[];
  edges: readonly FlowCommEdge[];
  selection: FlowCommSelection;
  sessionId?: string;
  transcripts?: ReadonlyMap<string, TranscriptSnapshot>;
  onSelect: (next: FlowCommSelection) => void;
  onOpenHandle: (handle: string, target?: SubagentOpenTarget) => void;
}) {
  const [nodeTab, setNodeTab] = useState<'summary' | 'transcript'>('summary');
  const selectedNode =
    selection?.kind === 'node' ? nodes.find((n) => n.id === selection.id) : undefined;
  const selectedEdge =
    selection?.kind === 'edge' ? edges.find((e) => e.id === selection.id) : undefined;
  const sourceNode = selectedEdge ? nodes.find((n) => n.id === selectedEdge.source) : undefined;
  const targetNode = selectedEdge ? nodes.find((n) => n.id === selectedEdge.target) : undefined;
  const activeHandle =
    selectedNode?.handle ??
    selectedEdge?.handle ??
    (selectedEdge?.kind === 'result' ? sourceNode?.handle : targetNode?.handle);
  const activeStatus = selectedNode?.status ?? selectedEdge?.status;
  const settled =
    activeStatus !== undefined && activeStatus !== 'running' && activeStatus !== 'queued';
  const taskDetail = useSelectedTaskDetail(activeHandle);
  const taskInput = useFlowTaskInput(sessionId, activeHandle, Boolean(sessionId && activeHandle));
  const taskAnswer = useFlowTaskAnswer(activeHandle, Boolean(activeHandle), settled);
  const cachedTranscript = selectedNode ? transcripts?.get(selectedNode.id) : undefined;
  const childSessionId = taskDetail.data?.child_session_id || undefined;
  const liveTranscript = useFlowMemberTranscript(
    childSessionId,
    Boolean(selectedNode && !cachedTranscript && childSessionId),
    settled,
  );
  const memberTranscript = cachedTranscript ?? liveTranscript.data;
  const memberMetrics = summarizeTranscriptMetrics(memberTranscript);

  if (selectedNode) {
    const incoming = edges.filter((e) => e.target === selectedNode.id);
    const outgoing = edges.filter((e) => e.source === selectedNode.id);
    const assignment = selectedNode.assignment || taskInput.data || undefined;
    const resultText =
      selectedNode.result ||
      taskDetail.data?.answer_excerpt ||
      taskAnswer.data ||
      taskDetail.data?.error_reason ||
      undefined;
    const started = formatClock(selectedNode.startedAt ?? taskDetail.data?.created_at);
    const settledAt = formatClock(selectedNode.settledAt ?? taskDetail.data?.updated_at);
    const usageText = formatMemberTokensAndCost(memberMetrics);
    const canShowTranscript = Boolean(childSessionId || memberTranscript);

    return (
      <aside
        aria-label={t`Agent details`}
        className="flex min-h-0 flex-col gap-3 rounded-lg border bg-card/50 p-3 text-xs"
        data-slot="flow-comm-inspector"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold leading-snug text-foreground">
              {selectedNode.label}
            </h3>
            {selectedNode.agent && selectedNode.agent !== selectedNode.label ? (
              <p className="mt-0.5 truncate text-xs text-muted-foreground">{selectedNode.agent}</p>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {selectedNode.handle ? (
              <Button
                aria-label={t`Open in new tab`}
                className="cursor-pointer gap-1 text-xs"
                onClick={() => onOpenHandle(selectedNode.handle!, 'canvas')}
                size="xs"
                title={t`Open full conversation in a separate tab`}
                variant="ghost"
              >
                <ExternalLinkIcon aria-hidden="true" className="size-3" />
                {t`Open tab`}
              </Button>
            ) : null}
            <Button
              aria-label={t`Close details`}
              className="shrink-0 cursor-pointer"
              onClick={() => onSelect(undefined)}
              size="icon-xs"
              variant="ghost"
            >
              <XIcon aria-hidden="true" className="size-3.5" />
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <ClioStatus label={selectedNode.statusLabel} value={selectedNode.status} />
          {selectedNode.elapsedMs !== undefined ? (
            <span className="tabular-nums text-muted-foreground">
              {formatDuration(selectedNode.elapsedMs, 'compact')}
            </span>
          ) : null}
          {memberMetrics && memberMetrics.toolCount > 0 ? (
            <span className="inline-flex items-center gap-1 text-muted-foreground">
              <WrenchIcon aria-hidden="true" className="size-3" />
              {plural(memberMetrics.toolCount, { one: '# tool', other: '# tools' })}
            </span>
          ) : null}
          {usageText ? (
            <span className="tabular-nums text-muted-foreground">{usageText}</span>
          ) : null}
          {selectedNode.attempts ? (
            <span className="text-muted-foreground">
              {plural(selectedNode.attempts, { one: '# attempt', other: '# attempts' })}
            </span>
          ) : null}
        </div>

        {canShowTranscript ? (
          <div
            aria-label={t`Member detail view`}
            className="flex items-center gap-1 border-b pb-2"
            role="tablist"
          >
            <Button
              aria-selected={nodeTab === 'summary'}
              className="cursor-pointer gap-1"
              onClick={() => setNodeTab('summary')}
              role="tab"
              size="xs"
              variant={nodeTab === 'summary' ? 'secondary' : 'ghost'}
            >
              <FileTextIcon aria-hidden="true" className="size-3" />
              {t`Summary`}
            </Button>
            <Button
              aria-selected={nodeTab === 'transcript'}
              className="cursor-pointer gap-1"
              onClick={() => setNodeTab('transcript')}
              role="tab"
              size="xs"
              variant={nodeTab === 'transcript' ? 'secondary' : 'ghost'}
            >
              <MessagesSquareIcon aria-hidden="true" className="size-3" />
              {memberMetrics && memberMetrics.turnCount > 0
                ? t`Transcript (${ph({ turns: memberMetrics.turnCount })})`
                : t`Transcript`}
            </Button>
          </div>
        ) : null}

        {nodeTab === 'transcript' && canShowTranscript ? (
          <div className="clio-scrollbar max-h-[32rem] overflow-y-auto pr-0.5">
            <FlowMemberTranscript
              isLoading={!memberTranscript && liveTranscript.isPending}
              snapshot={memberTranscript}
            />
          </div>
        ) : (
          <>
            {started || settledAt ? (
              <dl className="grid grid-cols-2 gap-2 rounded-md border bg-background/60 px-2.5 py-1.5 text-[11px]">
                {started ? (
                  <div>
                    <dt className="text-muted-foreground">{t`Started`}</dt>
                    <dd className="tabular-nums font-medium">{started}</dd>
                  </div>
                ) : null}
                {settledAt ? (
                  <div>
                    <dt className="text-muted-foreground">{t`Updated`}</dt>
                    <dd className="tabular-nums font-medium">{settledAt}</dd>
                  </div>
                ) : null}
              </dl>
            ) : null}

            {assignment ? (
              <section className="grid gap-1">
                <h4 className="text-[11px] font-medium text-muted-foreground">
                  {t`Assigned prompt`}
                </h4>
                <div className="max-h-40 overflow-y-auto rounded-md border bg-background p-2 text-xs leading-relaxed">
                  <ContentMarkdown>{assignment}</ContentMarkdown>
                </div>
              </section>
            ) : null}

            {resultText ? (
              <section className="grid gap-1">
                <h4 className="text-[11px] font-medium text-muted-foreground">{t`Result`}</h4>
                <div className="max-h-48 overflow-y-auto rounded-md border bg-background p-2 text-xs leading-relaxed">
                  <ContentMarkdown>{resultText}</ContentMarkdown>
                </div>
              </section>
            ) : null}

            {incoming.length > 0 || outgoing.length > 0 ? (
              <section className="grid gap-1.5">
                <h4 className="text-[11px] font-medium text-muted-foreground">
                  {t`Communication links`}
                </h4>
                <div className="grid gap-1">
                  {incoming.map((edge) => (
                    <button
                      className="flex cursor-pointer items-center justify-between gap-2 rounded-md border bg-background/70 px-2 py-1.5 text-left transition-colors hover:border-primary hover:bg-hover"
                      key={edge.id}
                      onClick={() => onSelect({ kind: 'edge', id: edge.id })}
                      type="button"
                    >
                      <span className="truncate">
                        {t`From ${ph({ sender: edge.sourceLabel })}`}
                      </span>
                      <span className="shrink-0 text-[11px] text-muted-foreground">
                        {edge.label}
                      </span>
                    </button>
                  ))}
                  {outgoing.map((edge) => (
                    <button
                      className="flex cursor-pointer items-center justify-between gap-2 rounded-md border bg-background/70 px-2 py-1.5 text-left transition-colors hover:border-primary hover:bg-hover"
                      key={edge.id}
                      onClick={() => onSelect({ kind: 'edge', id: edge.id })}
                      type="button"
                    >
                      <span className="truncate">
                        {t`To ${ph({ recipient: edge.targetLabel })}`}
                      </span>
                      <span className="shrink-0 text-[11px] text-muted-foreground">
                        {edge.label}
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            ) : null}
          </>
        )}
      </aside>
    );
  }

  if (selectedEdge) {
    const messageBody =
      selectedEdge.message ||
      (selectedEdge.kind === 'result' ? sourceNode?.assignment : targetNode?.assignment) ||
      taskInput.data ||
      undefined;
    const outcomeBody =
      selectedEdge.result ||
      (selectedEdge.kind === 'result' ? sourceNode?.result : targetNode?.result) ||
      taskDetail.data?.answer_excerpt ||
      taskAnswer.data ||
      taskDetail.data?.error_reason ||
      undefined;
    const loadingExchange =
      !messageBody && !outcomeBody && (taskInput.isPending || taskAnswer.isPending);
    const at = formatClock(selectedEdge.timestamp ?? taskDetail.data?.created_at);

    return (
      <aside
        aria-label={t`Communication details`}
        className="flex min-h-0 flex-col gap-3 rounded-lg border bg-card/50 p-3 text-xs"
        data-slot="flow-comm-inspector"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="flex flex-wrap items-center gap-1 text-sm font-semibold leading-snug text-foreground">
              <span>{selectedEdge.sourceLabel}</span>
              <ArrowRightIcon aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
              <span>{selectedEdge.targetLabel}</span>
            </h3>
          </div>
          <Button
            aria-label={t`Close details`}
            className="shrink-0 cursor-pointer"
            onClick={() => onSelect(undefined)}
            size="icon-xs"
            variant="ghost"
          >
            <XIcon aria-hidden="true" className="size-3.5" />
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <ClioStatus label={selectedEdge.statusLabel} value={selectedEdge.status} />
          {selectedEdge.elapsedMs !== undefined ? (
            <span className="tabular-nums text-muted-foreground">
              {formatDuration(selectedEdge.elapsedMs, 'compact')}
            </span>
          ) : null}
          {at ? <span className="tabular-nums text-muted-foreground">{at}</span> : null}
        </div>

        {messageBody ? (
          <section className="grid gap-1">
            <h4 className="text-[11px] font-medium text-muted-foreground">{t`Prompt`}</h4>
            <div className="max-h-44 overflow-y-auto rounded-md border bg-background p-2 text-xs leading-relaxed">
              <ContentMarkdown>{messageBody}</ContentMarkdown>
            </div>
          </section>
        ) : null}

        {outcomeBody ? (
          <section className="grid gap-1">
            <h4 className="text-[11px] font-medium text-muted-foreground">{t`Result`}</h4>
            <div className="max-h-44 overflow-y-auto rounded-md border bg-background p-2 text-xs leading-relaxed">
              <ContentMarkdown>{outcomeBody}</ContentMarkdown>
            </div>
          </section>
        ) : null}

        {loadingExchange ? (
          <p className="text-muted-foreground">{t`Loading prompt and result…`}</p>
        ) : !messageBody && !outcomeBody ? (
          <p className="text-muted-foreground">
            {t`No prompt or result was recorded for this step.`}
          </p>
        ) : null}

        <div className="flex flex-wrap gap-1.5">
          <Button
            className="cursor-pointer"
            onClick={() => onSelect({ kind: 'node', id: selectedEdge.source })}
            size="xs"
            variant="outline"
          >
            {t`Inspect sender`}
          </Button>
          <Button
            className="cursor-pointer"
            onClick={() => onSelect({ kind: 'node', id: selectedEdge.target })}
            size="xs"
            variant="outline"
          >
            {t`Inspect recipient`}
          </Button>
          {selectedEdge.handle ? (
            <Button
              className="cursor-pointer"
              onClick={() => onOpenHandle(selectedEdge.handle!, 'canvas')}
              size="xs"
              variant="outline"
            >
              <MessagesSquareIcon aria-hidden="true" className="size-3" />
              {t`Open conversation`}
            </Button>
          ) : null}
        </div>
      </aside>
    );
  }

  return (
    <aside
      aria-label={t`Flow communication log`}
      className="flex min-h-0 min-w-0 flex-col gap-2 rounded-lg border bg-card/40 p-3 text-xs"
      data-slot="flow-comm-inspector"
    >
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-xs font-semibold text-foreground">{t`Delegations and messages`}</h3>
        <span className="tabular-nums text-[11px] text-muted-foreground">
          {plural(edges.length, { one: '# exchange', other: '# exchanges' })}
        </span>
      </div>
      <p className="text-[11px] text-muted-foreground">
        {t`Select any agent node or link in the graph to inspect its prompt, result, and timing.`}
      </p>
      {edges.length > 0 ? (
        <div className="clio-scrollbar grid min-w-0 max-h-64 gap-1 overflow-y-auto pr-0.5">
          {edges.map((edge) => (
            <button
              className="grid min-w-0 w-full cursor-pointer gap-0.5 overflow-hidden rounded-md border bg-background/80 px-2.5 py-1.5 text-left transition-colors hover:border-primary hover:bg-hover"
              key={edge.id}
              onClick={() => onSelect({ kind: 'edge', id: edge.id })}
              type="button"
            >
              <div className="flex min-w-0 items-center justify-between gap-2">
                <span className="flex min-w-0 flex-1 items-center gap-1 font-medium text-foreground">
                  <span className="truncate">{edge.sourceLabel}</span>
                  <ArrowRightIcon aria-hidden="true" className="size-3 shrink-0 text-muted-foreground" />
                  <span className="truncate">{edge.targetLabel}</span>
                </span>
                <span className="shrink-0 text-[11px] text-muted-foreground">{edge.label}</span>
              </div>
              {edge.message ? (
                <p className="line-clamp-1 text-[11px] text-muted-foreground">{edge.message}</p>
              ) : null}
            </button>
          ))}
        </div>
      ) : null}
    </aside>
  );
}
