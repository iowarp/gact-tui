import { useMemo, useState } from 'react';
import {
  messageSchema,
  toolInvocationSchema,
  taskSchema,
  subagentSchema,
  artifactSchema,
  a2uiSurfaceSchema,
  pendingInteractionSchema,
  type Artifact,
  type Message,
  type SessionReviewSnapshot,
  type ToolInvocation,
} from '@clio/core/v3';
import { ConversationMessageRow } from '@/components/clio/conversation-message-row';
import { PresentationNavigation } from '@/components/clio/presentation-navigation';
import { foldSubagentReturns } from '@/components/clio/conversation-activity-placement';
import { placeDeliveredFeedback } from '@/components/clio/conversation-feedback';
import {
  foldA2UIRevisionBlocks,
  isHarnessContinuationMessage,
  isProjectionOnlyA2UIMessage,
  projectA2UIActionMessages,
  isProjectedQuestionResumeEnvelope,
} from '@/components/clio/conversation-message-projection';
import type { ClioConversationProps } from '@/components/clio/conversation-types';
import { Button } from '@/components/ui/button';
import { A2uiReferenceSessionProvider } from '@/lib/a2ui/reference-session';
import type { ConversationDisplayMode } from '@/providers/conversation-display-provider';
import { messageMarkIds } from '@/lib/message-marks';
import { useLiveStore } from '@/store/live-store';
import { plural, t } from '@lingui/core/macro';
import { withAskingCall, withForkSessionLink } from './archive-orchestration-model';
import { snapshotSessionSurfaces, type ArchiveSnapshot } from './archive-pieces';

export interface ArchiveTranscriptView {
  messages: unknown[];
  tools: unknown[];
  tasks: unknown[];
  subagents: unknown[];
  artifacts: unknown[];
  surfaces: unknown[];
  interactions?: unknown[];
}

const DEFAULT_WINDOW_SIZE = 40;

function initialMessageWindow(
  messages: readonly Message[],
  windowSize: number,
  focusedMessageId?: string,
): { start: number; end: number } {
  const total = messages.length;
  if (focusedMessageId) {
    const targetIndex = messages.findIndex((message) => message.id === focusedMessageId);
    if (targetIndex >= 0 && targetIndex >= windowSize) {
      const start = Math.max(0, targetIndex - 5);
      return { start, end: Math.min(total, start + windowSize) };
    }
  }
  return { start: 0, end: Math.min(total, windowSize) };
}

/** Render the saved ledger through the same rows, activity and tool UI as CLIO. */
export function ArchiveConversation({
  sessionId,
  metadata,
  view,
  snapshot,
  focusedMessageId,
  windowSize = DEFAULT_WINDOW_SIZE,
  onOpenArtifact,
  onOpenFile,
  onOpenSubagent,
  onOpenRun,
  onOpenFolder,
  folderAvailable,
  nodeFolder,
  onOpenSession,
  sessionAvailable,
  artifactHref,
}: {
  sessionId: string;
  metadata?: Record<string, unknown>;
  view: ArchiveTranscriptView;
  snapshot: ArchiveSnapshot | SessionReviewSnapshot;
  /** Ensure this message is inside the mounted window when deep-linking. */
  focusedMessageId?: string;
  /** Number of messages to render per page/window. */
  windowSize?: number;
  onOpenArtifact: ClioConversationProps['onOpenArtifact'];
  onOpenFile: ClioConversationProps['onOpenFile'];
  /** Open a child agent's conversation (its section of the archive). */
  onOpenSubagent?: ClioConversationProps['onOpenSubagent'];
  /** Open a task/relay job's run record in the Runs tab. */
  onOpenRun?: (handle: string, label?: string, sessionId?: string) => void;
  /** Show a folder's included files; only folders `folderAvailable` accepts open. */
  onOpenFolder?: (path: string) => void;
  folderAvailable?: (path: string) => boolean;
  /** The folder each exported session worked in, from its recorded metadata. */
  nodeFolder?: (sessionId: string) => string | undefined;
  /** Open an exported session's section; only sessions `sessionAvailable` accepts open. */
  onOpenSession?: (sessionId: string) => void;
  sessionAvailable?: (sessionId: string) => boolean;
  /** The archived file of an artifact, shown in place of a transport read. */
  artifactHref?: (artifact: Artifact) => string | undefined;
}) {
  const markedMessageIds = useMemo(() => messageMarkIds(metadata), [metadata]);
  const [modes, setModes] = useState<Record<string, ConversationDisplayMode>>({});
  const hydratedTools = useLiveStore((state) => state.entities.tools);
  const maxMounted = Math.max(80, windowSize * 2);

  const baseEntities = useMemo(() => {
    const index = <T extends { id: string }>(values: T[]) =>
      Object.fromEntries(values.map((value) => [value.id, value]));
    const captured = snapshot.responses[
      `GET /v1/sessions/${encodeURIComponent(sessionId)}/interactions?include_recent_resolved=true&resolved_limit=100`
    ]?.json as { interactions?: unknown[] } | undefined;
    const parsedTools = view.tools.map((value) =>
      withForkSessionLink(toolInvocationSchema.parse(value)),
    );
    const recorded = [
      ...new Map(
        [...(captured?.interactions ?? []), ...(view.interactions ?? [])].map((value) => {
          const interaction = pendingInteractionSchema.parse(value);
          return [interaction.id, interaction] as const;
        }),
      ).values(),
    ];
    const interactions = withAskingCall(recorded, parsedTools, sessionId);
    const projectedMessages = foldA2UIRevisionBlocks(
      projectA2UIActionMessages(
        view.messages
          .map((value) => messageSchema.parse(value))
          .filter(
            (message) =>
              !isProjectionOnlyA2UIMessage(message) &&
              !isHarnessContinuationMessage(message) &&
              !isProjectedQuestionResumeEnvelope(message, interactions),
          ),
      ),
    );
    const { messages, feedback } = placeDeliveredFeedback(foldSubagentReturns(projectedMessages));
    const artifacts = view.artifacts.map((value) => {
      const artifact = artifactSchema.parse(value);
      const capturedArtifact = snapshot.responses[
        `GET /v1/artifacts/${encodeURIComponent(artifact.id)}`
      ]?.json as { artifact?: unknown } | undefined;
      return capturedArtifact?.artifact ? artifactSchema.parse(capturedArtifact.artifact) : artifact;
    });
    const capturedSurfacesResponse =
      snapshot.responses[
        `GET /v1/sessions/${encodeURIComponent(sessionId)}/a2ui/surfaces?scope=active`
      ]?.json ??
      snapshot.responses[`GET /v1/sessions/${encodeURIComponent(sessionId)}/a2ui/surfaces`]?.json;
    const legacyUnscopedSurfacesCapture =
      capturedSurfacesResponse !== undefined &&
      !(
        typeof capturedSurfacesResponse === 'object' &&
        capturedSurfacesResponse !== null &&
        (capturedSurfacesResponse as { scope?: unknown }).scope === 'active'
      );
    const sessionSurfaces = snapshotSessionSurfaces(snapshot, sessionId);
    // Older archives captured raw durable `/a2ui/surfaces` (omitting `scope: 'active'`),
    // which can include rewound surfaces or rolled-back revisions; prefer `view.surfaces`
    // (projected by `export-review` on the active branch) for those archives.
    const resolvedSurfaces = legacyUnscopedSurfacesCapture
      ? view.surfaces
      : sessionSurfaces.length > 0
        ? sessionSurfaces
        : view.surfaces;
    return {
      messages,
      feedback,
      interactions,
      tools: index(parsedTools),
      tasks: index(view.tasks.map((value) => taskSchema.parse(value))),
      subagents: index(view.subagents.map((value) => subagentSchema.parse(value))),
      artifacts: index(artifacts),
      surfaces: index(resolvedSurfaces.map((value) => a2uiSurfaceSchema.parse(value))),
    };
  }, [sessionId, snapshot, view]);

  const tools = useMemo(() => {
    let changed = false;
    const merged: Record<string, ToolInvocation> = { ...baseEntities.tools };
    for (const [id, slim] of Object.entries(baseEntities.tools)) {
      const hydrated = hydratedTools[id];
      if (hydrated && !hydrated.body && hydrated !== slim) {
        merged[id] = withForkSessionLink(hydrated);
        changed = true;
      }
    }
    return changed ? merged : baseEntities.tools;
  }, [baseEntities.tools, hydratedTools]);

  const entities = useMemo(
    () => ({
      messages: baseEntities.messages,
      interactions: baseEntities.interactions,
      tools,
      tasks: baseEntities.tasks,
      subagents: baseEntities.subagents,
      artifacts: baseEntities.artifacts,
      surfaces: baseEntities.surfaces,
    }),
    [baseEntities, tools],
  );

  const [windowState, setWindowState] = useState<{
    anchor?: string;
    start: number;
    end: number;
  }>(() => ({
    anchor: focusedMessageId,
    ...initialMessageWindow(baseEntities.messages, windowSize, focusedMessageId),
  }));

  const total = baseEntities.messages.length;
  const effectiveWindow = useMemo(() => {
    if (focusedMessageId && windowState.anchor !== focusedMessageId) {
      const targetIndex = baseEntities.messages.findIndex(
        (message) => message.id === focusedMessageId,
      );
      if (targetIndex >= 0 && (targetIndex < windowState.start || targetIndex >= windowState.end)) {
        const focusedStart = Math.max(0, targetIndex - 5);
        return { start: focusedStart, end: Math.min(total, focusedStart + windowSize) };
      }
    }
    return { start: windowState.start, end: windowState.end };
  }, [baseEntities.messages, focusedMessageId, total, windowSize, windowState]);

  const start = total === 0 ? 0 : Math.min(effectiveWindow.start, total - 1);
  const end = Math.min(Math.max(effectiveWindow.end, Math.min(total, start + windowSize)), total);
  const visibleMessages = baseEntities.messages.slice(start, end);
  const firstShown = total === 0 ? 0 : start + 1;
  const lastShown = end;
  const remainingAfter = Math.max(0, total - end);
  const nextStep = Math.min(windowSize, remainingAfter);

  const updateWindow = (next: { start: number; end: number }) => {
    setWindowState({ anchor: focusedMessageId, ...next });
  };

  return (
    <A2uiReferenceSessionProvider value={sessionId}>
      <PresentationNavigation.Provider
        value={{
          ...entities,
          onOpenArtifact,
          onOpenFile,
          onOpenSubagent,
          onOpenRun,
          onOpenFolder,
          folderAvailable,
          nodeFolder,
          onOpenSession,
          sessionAvailable,
          artifactHref,
        }}
      >
        <section id={sessionId} className="flex min-w-0 flex-col gap-6">
          {start > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-xs">
              <span className="text-muted-foreground">
                {t`Showing messages ${firstShown}–${lastShown} of ${total}`}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  type="button"
                  variant="outline"
                  onClick={() => {
                    const nextStart = Math.max(0, start - windowSize);
                    const nextEnd = Math.min(end, nextStart + maxMounted);
                    updateWindow({ start: nextStart, end: nextEnd });
                  }}
                >
                  {t`Show earlier messages`}
                </Button>
                <Button
                  size="sm"
                  type="button"
                  variant="outline"
                  onClick={() => updateWindow({ start: 0, end: Math.min(total, windowSize) })}
                >
                  {t`From beginning`}
                </Button>
              </div>
            </div>
          )}
          {visibleMessages.map((message, offset) => (
            <ConversationMessageRow
              key={message.id}
              {...entities}
              feedbackMessages={baseEntities.feedback.get(message.id)}
              markedMessageIds={markedMessageIds}
              message={message}
              index={start + offset}
              recent={false}
              displayMode={modes[message.id] ?? 'chain'}
              onDisplayModeChange={(mode) =>
                setModes((current) => ({ ...current, [message.id]: mode }))
              }
              onOpenArtifact={onOpenArtifact}
              onOpenFile={onOpenFile}
              onOpenSubagent={onOpenSubagent}
            />
          ))}
          {end < total && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-muted/40 px-3 py-2 text-xs">
              <span className="text-muted-foreground">
                {t`Showing messages ${firstShown}–${lastShown} of ${total}`}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  size="sm"
                  type="button"
                  variant="outline"
                  onClick={() => {
                    const nextEnd = Math.min(total, end + windowSize);
                    const nextStart =
                      nextEnd - start > maxMounted ? nextEnd - maxMounted : start;
                    updateWindow({ start: nextStart, end: nextEnd });
                  }}
                >
                  {plural(nextStep, {
                    one: 'Show next # message',
                    other: 'Show next # messages',
                  })}
                </Button>
                <Button
                  size="sm"
                  type="button"
                  variant="outline"
                  onClick={() =>
                    updateWindow({ start: Math.max(0, total - windowSize), end: total })
                  }
                >
                  {t`Jump to latest messages`}
                </Button>
              </div>
            </div>
          )}
        </section>
      </PresentationNavigation.Provider>
    </A2uiReferenceSessionProvider>
  );
}
