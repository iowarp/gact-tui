import type { AgentEntry, RunState, Workspace, WorkspaceReference } from '@clio/core/v3';
import type { ObservabilityView } from '@/components/clio/observability-view-storage';
import {
  Fragment,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Navigate, useParams, useSearchParams } from 'react-router-dom';
import { isCodeExternalAgentSession } from '@/lib/external-agents';
import { codeSessionRoute } from '@/components/clio/code/code-api';
import { ClioAppShell } from '@/components/clio/app-shell';
import { ClioCommandMenu } from '@/components/clio/command-menu';
import { ClioMoreDetails } from '@/components/clio/more-details';
import { ClioNavigation } from '@/components/clio/navigation';
import { listState } from '@/lib/list-state';
import { WorkspaceComposer } from '@/components/clio/workspace-composer';
import { WorkspaceContextBar } from '@/components/clio/workspace-context-bar';
import { WorkspaceObservabilityDock } from '@/components/clio/workspace-observability';
import { WorkspaceTranscript } from '@/components/clio/workspace-transcript';
import { WorkspaceWorkbench } from '@/components/clio/workspace-workbench';
import {
  WorkspaceHydrating,
  WorkspaceUnavailable,
} from '@/components/clio/workspace-route-surfaces';
import * as workspaceRouteState from '@/components/clio/workspace-route-state';
import { AttentionDraftContext } from '@/components/clio/attention-drafts';
import { QuestionAnswerContext } from '@/components/clio/question-answer-context';
import { useWorkspaceQuestions } from '@/components/clio/use-workspace-questions';
import { WorkspaceLiveStatusStrip } from '@/components/clio/workspace-live-projections';
import { useA2uiOpenArtifactRuntime } from '@/lib/a2ui/kernel-runtime';
import { useLinkBrowserHost } from '@/lib/open-link';
import { connectionIsLocal } from '@/lib/connection';
import { connectionScope } from '@/lib/connection-scope';
import { useOpenViewRuntime, useWorkbenchRevealRuntime } from '@/hooks/use-open-view-runtime';
import { useDashboardReviewOpening } from '@/hooks/use-dashboard-review-opening';
import { useA2uiCatalogRegistry } from '@/lib/a2ui/processor-store';
import { WorkspaceSessionProviders } from '@/components/clio/workspace-session-providers';
import { useRepository } from '@/hooks/use-repository';
import { useAttentionMode } from '@/hooks/use-attention-mode';
import { useComposerReferenceNavigation } from '@/hooks/use-composer-reference-navigation';
import { useEditSentMessage } from '@/hooks/use-edit-sent-message';
import { useSessionHistoryActions } from '@/hooks/use-session-history-actions';
import { useSessionDiffActions } from '@/hooks/use-session-diff-actions';
import { useSessionCommands } from '@/hooks/use-session-commands';
import { useSessionMutations } from '@/hooks/use-session-mutations';
import { useSessionMessageCount } from '@/hooks/use-session-message-count';
import { useWorkspaceData } from '@/hooks/use-workspace-data';
import { useQueryFetching } from '@/lib/query-notify';
import { useComposerDraft } from '@/hooks/use-composer-draft';
import { useAddToChatSelectionAction } from '@/hooks/use-add-to-chat-selection-action';
import { useReferenceThisSelectionAction } from '@/hooks/use-reference-this-selection-action';
import { useComposerDraftInsertion } from '@/lib/composer-draft-actions';
import { useWorkbenchNavigation } from '@/hooks/use-workbench-navigation';
import { useKnowledgeAttachment } from '@/hooks/use-knowledge-attachment';
import { useWorkspaceResourceMap } from '@/hooks/use-workspace-resource-map';
import { useRequestedFlow } from '@/hooks/use-requested-flow';
import { useContextTargetSelection } from '@/hooks/use-context-target-selection';
import { useWorkspaceNavigationActions } from '@/hooks/use-workspace-navigation-actions';
import { RunInTerminalContext } from '@clio/view-kit/markdown/run-in-terminal-context';
import { useWorkspaceTerminalActions } from '@/hooks/use-workspace-terminal-actions';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useConnectionIndicatorState } from '@/hooks/use-connection-indicator-state';
import { responseReadFailure } from '@/components/clio/response-read-failure';
import { buildSessionAttentionMap, sessionAttentionFor } from '@/lib/session-attention';
import { DEFAULT_WORKSPACE_ID, workspaceName } from '@/lib/workspace-labels';
import { newConversationRoute } from '@/lib/workspace-route-memory';
import { useObservabilityNavigation } from '@/hooks/use-observability-navigation';
import { useSpotterQuarantine } from '@/hooks/use-spotter-quarantine';
import { ph, t } from '@lingui/core/macro';

const NO_AGENTS: readonly AgentEntry[] = [];
const NO_WORKSPACES: readonly Workspace[] = [];

/**
 * One session in its workspace: loads the session's data and runtimes, then
 * composes the shell from parts that each own one region (navigation, context
 * bar, observability dock, workbench, transcript and message box).
 */
export function WorkspacePage() {
  const { workspaceId = '', sessionId = '' } = useParams();
  const showcaseSurfaceRef = useRef<HTMLElement>(null);
  const [searchParams] = useSearchParams();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const connection = useConnectionIndicatorState();
  const repository = useRepository();
  const a2uiCatalog = useA2uiCatalogRegistry(sessionId);
  const composerDraft = useComposerDraft(sessionId, scope);
  useKnowledgeAttachment(workspaceId, composerDraft);
  const [composerFocusKey, setComposerFocusKey] = useState(0);
  const focusComposerForAnswer = useCallback(() => setComposerFocusKey((key) => key + 1), []);
  useAddToChatSelectionAction(composerDraft, focusComposerForAnswer);
  useReferenceThisSelectionAction(composerDraft, focusComposerForAnswer);
  useComposerDraftInsertion(composerDraft, focusComposerForAnswer);
  const [dockedComposerHeight, setDockedComposerHeight] = useState(0);
  const [startedSessionId, setStartedSessionId] = useState<string | undefined>(undefined);
  // Whether the Files tab is mounted: gates workspaceFiles' poll (use-workspace-data.ts)
  // to when someone could see a stale listing, not every open session.
  const [filesViewActive, setFilesViewActive] = useState(false);
  const [contextTargetId, setContextTargetId] = useContextTargetSelection(sessionId);
  const sessionHistory = useSessionHistoryActions(sessionId, workspaceId);
  const diffActions = useSessionDiffActions(sessionId);
  const sessionCommands = useSessionCommands(sessionId, workspaceId);
  const data = useWorkspaceData({ contextTargetId, filesViewActive, sessionId, workspaceId });
  const {
    allSessions,
    attentionInteractions,
    capabilities,
    entities,
    installedAgents,
    interactions,
    session,
    sessionLookupPending,
    sessions,
    transcript,
    transcriptError,
    workspaces,
  } = data;
  const navigationSessions = useMemo(() => {
    const base = allSessions.data ?? sessions.data ?? [];
    if (base.length === 0) return base;
    const next = base.map((item) => {
      const live = entities.sessions[item.id];
      if (!live || live === item) return item;
      if (live.updated_at < item.updated_at) return item;
      if (
        live.title === item.title &&
        live.state === item.state &&
        live.conversation_mode === item.conversation_mode &&
        live.updated_at === item.updated_at &&
        live.last_interaction_at === item.last_interaction_at
      ) {
        return item;
      }
      return { ...item, ...live };
    });
    return next.some((item, index) => item !== base[index]) ? next : base;
  }, [allSessions.data, entities.sessions, sessions.data]);
  const activeWorkspace = workspaces.data?.find((workspace) => workspace.id === workspaceId);
  const sessionAttentions = useMemo(
    () => buildSessionAttentionMap(navigationSessions, attentionInteractions),
    [attentionInteractions, navigationSessions],
  );
  const activeAttention = useMemo(
    () => sessionAttentionFor(sessionAttentions, navigationSessions, sessionId) ?? null,
    [navigationSessions, sessionAttentions, sessionId],
  );
  const interactionOwnerLabels = useMemo(
    () =>
      workspaceRouteState.interactionOwnerLabels(
        interactions,
        navigationSessions,
        Object.values(entities.subagents),
      ),
    [entities.subagents, interactions, navigationSessions],
  );
  const messageCount = useSessionMessageCount(sessionId);
  const transcriptDamaged = workspaceRouteState.conversationDamaged(transcript.error);
  const conversationStarted = messageCount > 0 || startedSessionId === sessionId;
  const setConversationStarted = useCallback(
    (started: boolean) =>
      setStartedSessionId((current) =>
        started ? sessionId : current === sessionId ? undefined : current,
      ),
    [sessionId],
  );
  const attention = useAttentionMode(sessionId, transcript.data?.messages.length ?? 0);
  // Hydration can lag messageCount by a render. Check both to avoid remounting
  // the welcome composer and losing drafts or attachments during navigation.
  const welcomeCandidate =
    messageCount === 0 &&
    (transcript.data?.messages.length ?? 0) === 0 &&
    !transcript.data?.next_cursor &&
    !transcriptError &&
    !conversationStarted;
  // Read at render for the first fetch; the leaf subscription catches later flips
  // without re-rendering the page for a populated session's background refetches.
  const transcriptFetching = useQueryFetching(data.transcriptKey, welcomeCandidate);
  const showConversationWelcome = welcomeCandidate && !transcript.isFetching && !transcriptFetching;

  const workbench = useWorkbenchNavigation({ allSessions: allSessions.data ?? [], workspaceId });
  const { openArtifact, openFlow, openSubagent, revealWorkbench } = workbench;
  const revealSessionView = useCallback(
    (view?: ObservabilityView) => revealWorkbench({ kind: 'session', view }),
    [revealWorkbench],
  );
  const { openObservability, requestedView } = useObservabilityNavigation(
    sessionId,
    revealSessionView,
  );
  const openTasks = useCallback(() => openObservability(), [openObservability]);
  const terminalActions = useWorkspaceTerminalActions(activeWorkspace?.path, revealWorkbench);
  const openWork = useCallback(
    () => revealWorkbench({ kind: 'resources', section: 'work' }),
    [revealWorkbench],
  );
  useRequestedFlow(searchParams.get('flow'), openFlow);
  const workspaceResourceEntities = useWorkspaceResourceMap(data.workspaceResources.data);
  const openComposerReference = useComposerReferenceNavigation({
    artifacts: data.artifacts,
    diffs: data.sessionObservability.diffs.data,
    navigation: workbench,
    resources: workspaceResourceEntities,
    sessionId,
    workspaceId,
  });
  // Stable, so a page render does not re-render every memoized transcript row.
  // The navigation closes over artifacts and diffs that change while a reply
  // streams; read the latest at click time instead of re-creating the callback.
  const openComposerReferenceRef = useRef(openComposerReference);
  useLayoutEffect(() => {
    openComposerReferenceRef.current = openComposerReference;
  }, [openComposerReference]);
  const openReference = useCallback(
    (reference: WorkspaceReference) => void openComposerReferenceRef.current(reference),
    [],
  );
  useA2uiOpenArtifactRuntime(entities.artifacts, sessionId, openArtifact);
  // Links open in this conversation's Browser, a new tab behind the shown page on a new-tab click.
  useLinkBrowserHost(repository, sessionId, {
    tabs: true,
    localAgent: connectionIsLocal(settings),
  });
  useOpenViewRuntime(repository, openArtifact);
  useWorkbenchRevealRuntime(repository, sessionId, workspaceId, revealWorkbench);
  useDashboardReviewOpening(
    entities.tools,
    entities.artifacts,
    sessionId,
    openArtifact,
    repository,
  );

  const mutations = useSessionMutations({
    openSubagent,
    activeModel: data.activeModel,
    activeProvider: data.activeProvider,
    session,
    sessionId,
    workspaceId,
    interactionRootSessionId: data.interactionRootSessionId,
    supportsUnifiedInteractions: data.supportsUnifiedInteractions,
  });
  const editSentMessage = useEditSentMessage({
    draft: composerDraft,
    effort: data.activeEffort,
    history: sessionHistory,
    mutations,
    session,
    setStarted: setConversationStarted,
    workspaceId,
  });
  const hold = useSpotterQuarantine(session, mutations.actionCard.mutateAsync);
  const { handleInteractionResponse, questionAnswering, pendingInteractionsPanel, drafts } =
    useWorkspaceQuestions({
      interactions,
      tools: data.tools,
      messages: transcript.data?.messages ?? [],
      sessionId,
      endpoint: settings.endpoint,
      focusComposer: focusComposerForAnswer,
      respondInteraction: mutations.respondInteraction.mutateAsync,
      send: mutations.sendMessage,
      revealSurfaceOwner: workbench.revealSurfaceOwner,
      tray: {
        actionLifecycles: entities.a2ui_action_lifecycles,
        artifacts: entities.artifacts,
        onOpenArtifact: openArtifact,
        onFocusComposer: focusComposerForAnswer,
        capabilityError: responseReadFailure(
          data.interactionCapabilityError ?? undefined,
          connection,
        ),
        error: responseReadFailure(data.interactionsError ?? undefined, connection),
        onRefetchSurfaces: data.refetchInteractionSurfaces,
        onOpenScript: (interaction, callId) =>
          revealWorkbench({
            kind: 'tool-call',
            callId,
            sessionId: interaction.owner_session_id,
            label: t`Script`,
          }),
        ownerLabels: interactionOwnerLabels,
        surfaces: data.interactionSurfaces,
        viewedSessionId: sessionId,
      },
    });
  const { navigationActions } = useWorkspaceNavigationActions(workspaceId, sessionId);
  const work = { runs: data.runs, tasks: data.tasks, tools: data.tools, processes: data.processes };
  const openWorkspaceFiles = useCallback(
    () => revealWorkbench({ kind: 'resources', section: 'files' }),
    [revealWorkbench],
  );
  const {
    data: workspaceList,
    isLoading: workspacesLoading,
    isError: workspacesFailed,
    error: workspacesError,
    refetch: refetchWorkspaces,
  } = workspaces;
  const workspacesState = useMemo(
    () =>
      listState({
        data: workspaceList,
        isLoading: workspacesLoading,
        isError: workspacesFailed,
        error: workspacesError,
        refetch: refetchWorkspaces,
      }),
    [refetchWorkspaces, workspaceList, workspacesError, workspacesFailed, workspacesLoading],
  );
  const agentList = installedAgents.data ?? NO_AGENTS;
  // Same element while its inputs hold, so a streamed reply's page render
  // does not re-render the whole left bar.
  const sideNavigation = useMemo(
    () => (
      <ClioNavigation
        activeSessionId={sessionId}
        activeWorkspaceId={workspaceId}
        actions={navigationActions}
        attentions={sessionAttentions}
        agents={agentList}
        endpoint={settings.endpoint}
        onOpenWorkspaceFiles={openWorkspaceFiles}
        sessions={navigationSessions}
        workspaces={workspaceList ?? NO_WORKSPACES}
        workspacesState={workspacesState}
      />
    ),
    [
      agentList,
      navigationActions,
      navigationSessions,
      openWorkspaceFiles,
      sessionAttentions,
      sessionId,
      settings.endpoint,
      workspaceId,
      workspaceList,
      workspacesState,
    ],
  );
  const queryError = capabilities.error ?? workspaces.error ?? sessions.error ?? transcript.error;
  // The shell and left bar stay mounted across conversations; the conversation's own
  // regions start fresh for each one.
  const sessionKey = `${scope}:${sessionId}`;
  // Loading and unavailable keep the hydrated tree's providers and shell key, so
  // the bars stay and finishing hydration updates the shell in place instead of
  // remounting the sidebar (which would close any menu opened meanwhile).
  const sendSimpleMessage = useCallback(
    (text: string) => {
      const executionMode = session?.mode === 'plan' ? 'plan' : 'execute';
      const confirmationPolicy =
        session?.approval_mode === 'bypass' ||
        session?.approval_mode === 'auto-edits' ||
        session?.approval_mode === 'ai-review' ||
        session?.approval_mode === 'spotter-ai'
          ? session.approval_mode
          : 'ask';
      void mutations.sendMessage({
        text,
        delivery: 'auto',
        behavior: {
          execution_mode: executionMode,
          confirmation_policy: confirmationPolicy,
        },
      });
    },
    [mutations, session],
  );
  const shellAround = (contextTitle: string, body: ReactNode, canvasLabel: string) => (
    <WorkspaceSessionProviders
      workspaceId={workspaceId}
      sessionId={sessionId}
      attention={attention.availability}
      onSendMessage={sendSimpleMessage}
    >
      <QuestionAnswerContext.Provider value={questionAnswering.context}>
        <AttentionDraftContext.Provider value={drafts}>
          <ClioCommandMenu onOpenResource={revealWorkbench} />
          <ClioAppShell
            key="shell"
            navigation={sideNavigation}
            contextBar={<div className="min-w-0 truncate text-ui font-medium">{contextTitle}</div>}
            statusStrip={
              <WorkspaceLiveStatusStrip
                key={`${sessionKey}:status`}
                work={work}
                sessionId={sessionId}
              />
            }
            workbench={<div aria-label={canvasLabel} className="h-full bg-background" />}
          >
            <Fragment key={sessionKey}>{body}</Fragment>
          </ClioAppShell>
        </AttentionDraftContext.Provider>
      </QuestionAnswerContext.Provider>
    </WorkspaceSessionProviders>
  );
  const missingError = queryError ?? undefined;
  if (
    !session &&
    !missingError &&
    (capabilities.isPending ||
      workspaces.isPending ||
      sessions.isPending ||
      allSessions.isPending ||
      sessionLookupPending)
  ) {
    const rememberedSession = navigationSessions.find((candidate) => candidate.id === sessionId);
    return shellAround(
      rememberedSession?.title ?? t`Opening conversation`,
      <WorkspaceHydrating />,
      t`Workspace canvas loading`,
    );
  }
  if (!session) {
    return shellAround(
      t`Conversation unavailable`,
      <WorkspaceUnavailable
        back={{
          label: activeWorkspace
            ? t`Back to ${ph({ workspace: workspaceName(activeWorkspace) })}`
            : t`Back to Conversations`,
          to: newConversationRoute(activeWorkspace ? workspaceId : DEFAULT_WORKSPACE_ID),
        }}
        error={missingError}
        onRetry={() => {
          void Promise.all([
            capabilities.refetch(),
            workspaces.refetch(),
            sessions.refetch(),
            allSessions.refetch(),
            transcript.refetch(),
          ]);
        }}
        subject="conversation"
      />,
      t`Workspace canvas`,
    );
  }

  if (session && isCodeExternalAgentSession(session.metadata)) {
    return <Navigate replace to={codeSessionRoute(session.id)} />;
  }

  const state: RunState =
    session.state === 'running' ? 'running' : mutations.send.isPending ? 'queued' : session.state;
  const renderComposer = (variant: 'docked' | 'welcome') => (
    <WorkspaceComposer
      variant={variant}
      session={session}
      sessionId={sessionId}
      workspaceId={workspaceId}
      state={state}
      data={data}
      mutations={mutations}
      commands={sessionCommands}
      draft={composerDraft}
      conversation={{
        welcome: showConversationWelcome,
        messageCount,
        setStarted: setConversationStarted,
      }}
      hold={hold}
      catalogPreparing={a2uiCatalog.isLoading}
      focusRequestKey={composerFocusKey}
      pendingInteractions={pendingInteractionsPanel}
      submit={questionAnswering.submit}
      onHeightChange={setDockedComposerHeight}
      onReturnToParent={() => workbench.openParentSession(session)}
      onOpenResource={workbench.openWorkspaceResource}
      onOpenReference={openReference}
    />
  );
  return (
    <WorkspaceSessionProviders
      workspaceId={workspaceId}
      sessionId={sessionId}
      attention={attention.availability}
      onSendMessage={sendSimpleMessage}
    >
      <QuestionAnswerContext.Provider value={questionAnswering.context}>
        <AttentionDraftContext.Provider value={drafts}>
          <ClioCommandMenu onOpenResource={revealWorkbench} />
          <ClioMoreDetails
            key={`${sessionKey}:details`}
            composerDraft={composerDraft}
            focusComposer={() => setComposerFocusKey((key) => key + 1)}
            model={data.activeModel}
            provider={data.activeProvider}
            sessionId={sessionId}
            workspaceId={workspaceId}
          />
          <ClioAppShell
            key="shell"
            toolbarActions={
              <WorkspaceObservabilityDock
                key={`${sessionKey}:dock`}
                attention={activeAttention}
                data={data}
                navigation={workbench}
                sessionId={sessionId}
                workspaceId={workspaceId}
                sessionState={state}
                surfaceRef={showcaseSurfaceRef}
                onOpenCanvas={openObservability}
                onOpenWork={openWork}
              />
            }
            navigation={sideNavigation}
            contextBar={
              <WorkspaceContextBar
                key={`${sessionKey}:context`}
                session={session}
                parentSession={data.parentSession}
                workspaceLabel={activeWorkspace ? workspaceName(activeWorkspace) : undefined}
                endpoint={settings.endpoint}
                history={sessionHistory}
                navigationActions={navigationActions}
                terminalActions={terminalActions}
                onOpenWorkspace={() => revealWorkbench({ kind: 'resources', section: 'files' })}
              />
            }
            workbench={
              <WorkspaceWorkbench
                key={`${sessionKey}:workbench`}
                data={data}
                navigation={workbench}
                sessionId={sessionId}
                workspaceId={workspaceId}
                endpoint={settings.endpoint}
                diffActions={diffActions}
                terminalActions={terminalActions}
                requestedView={requestedView}
                contextTargetId={contextTargetId}
                onContextTargetChange={setContextTargetId}
                onFilesViewActiveChange={setFilesViewActive}
                workspaceFolders={activeWorkspace?.source_folders}
              />
            }
            workbenchReveal={workbench.requests}
            statusStrip={
              <WorkspaceLiveStatusStrip
                key={`${sessionKey}:status`}
                work={work}
                onInspectTasks={() => openObservability()}
                onOpenWork={openWork}
                sessionId={sessionId}
                sessionState={session.state}
              />
            }
          >
            <RunInTerminalContext.Provider value={terminalActions.onRunInTerminal}>
              <WorkspaceTranscript
                key={sessionKey}
                surfaceRef={showcaseSurfaceRef}
                session={session}
                sessionId={sessionId}
                workspaceId={workspaceId}
                state={state}
                data={data}
                mutations={mutations}
                history={sessionHistory}
                navigation={workbench}
                attention={attention}
                resources={workspaceResourceEntities}
                repository={repository}
                messageCount={messageCount}
                damaged={transcriptDamaged}
                navigationActions={navigationActions}
                showWelcome={showConversationWelcome}
                dockedComposerHeight={dockedComposerHeight}
                composer={renderComposer}
                onEditMessage={editSentMessage}
                onOpenReference={openReference}
                onOpenTasks={openTasks}
                onInteractionResponse={handleInteractionResponse}
              />
            </RunInTerminalContext.Provider>
          </ClioAppShell>
        </AttentionDraftContext.Provider>
      </QuestionAnswerContext.Provider>
    </WorkspaceSessionProviders>
  );
}
