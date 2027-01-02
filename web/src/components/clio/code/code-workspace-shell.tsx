import type { RunState, Session, Workspace, WorkspaceReference } from '@clio/core/v3';
import { AlertCircleIcon, CodeXmlIcon, FolderGit2Icon, GitBranchIcon } from 'lucide-react';
import { AddIcon } from '@clio/view-kit/react/icon-vocabulary';
import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { t } from '@lingui/core/macro';

import { Button } from '@clio/view-kit/react/button';
import { ClioAppShell } from '@/components/clio/app-shell';
import { AttentionDraftContext } from '@/components/clio/attention-drafts';
import { ClioCommandMenu } from '@/components/clio/command-menu';
import { ClioMoreDetails } from '@/components/clio/more-details';
import type { ObservabilityView } from '@/components/clio/observability-view-storage';
import { QuestionAnswerContext } from '@/components/clio/question-answer-context';
import { responseReadFailure } from '@/components/clio/response-read-failure';
import { useWorkspaceQuestions } from '@/components/clio/use-workspace-questions';
import { WorkspaceComposer } from '@/components/clio/workspace-composer';
import { WorkspaceContextBar } from '@/components/clio/workspace-context-bar';
import { WorkspaceLiveStatusStrip } from '@/components/clio/workspace-live-projections';
import { WorkspaceObservabilityDock } from '@/components/clio/workspace-observability';
import {
  WorkspaceHydrating,
  WorkspaceUnavailable,
} from '@/components/clio/workspace-route-surfaces';
import * as workspaceRouteState from '@/components/clio/workspace-route-state';
import { WorkspaceSessionProviders } from '@/components/clio/workspace-session-providers';
import { WorkspaceTranscript } from '@/components/clio/workspace-transcript';
import { WorkspaceWorkbench } from '@/components/clio/workspace-workbench';
import { useAddToChatSelectionAction } from '@/hooks/use-add-to-chat-selection-action';
import { useAttentionMode } from '@/hooks/use-attention-mode';
import { useComposerDraft } from '@/hooks/use-composer-draft';
import { useComposerReferenceNavigation } from '@/hooks/use-composer-reference-navigation';
import { useConnectionIndicatorState } from '@/hooks/use-connection-indicator-state';
import { useContextTargetSelection } from '@/hooks/use-context-target-selection';
import { useDashboardReviewOpening } from '@/hooks/use-dashboard-review-opening';
import { useKnowledgeAttachment } from '@/hooks/use-knowledge-attachment';
import { useObservabilityNavigation } from '@/hooks/use-observability-navigation';
import { useOpenViewRuntime, useWorkbenchRevealRuntime } from '@/hooks/use-open-view-runtime';
import { useReferenceThisSelectionAction } from '@/hooks/use-reference-this-selection-action';
import { useRepository } from '@/hooks/use-repository';
import { useRequestedFlow } from '@/hooks/use-requested-flow';
import { useSessionCommands } from '@/hooks/use-session-commands';
import { useSessionDiffActions } from '@/hooks/use-session-diff-actions';
import { useEditSentMessage } from '@/hooks/use-edit-sent-message';
import { useSessionHistoryActions } from '@/hooks/use-session-history-actions';
import { useSessionMessageCount } from '@/hooks/use-session-message-count';
import { useSessionMutations } from '@/hooks/use-session-mutations';
import { useSpotterQuarantine } from '@/hooks/use-spotter-quarantine';
import { useWorkbenchNavigation } from '@/hooks/use-workbench-navigation';
import { useWorkspaceData } from '@/hooks/use-workspace-data';
import { useWorkspaceNavigationActions } from '@/hooks/use-workspace-navigation-actions';
import { useWorkspaceResourceMap } from '@/hooks/use-workspace-resource-map';
import { RunInTerminalContext } from '@clio/view-kit/markdown/run-in-terminal-context';
import { useWorkspaceTerminalActions } from '@/hooks/use-workspace-terminal-actions';
import { useA2uiOpenArtifactRuntime } from '@/lib/a2ui/kernel-runtime';
import { useA2uiCatalogRegistry } from '@/lib/a2ui/processor-store';
import { useComposerDraftInsertion } from '@/lib/composer-draft-actions';
import { connectionIsLocal } from '@/lib/connection';
import { connectionScope } from '@/lib/connection-scope';
import {
  externalAgentQueryKeys,
  externalAgentKey,
  findCodeExternalAgent,
  isCodeExternalAgentSession,
  sessionExternalAgentMeta,
  useExternalAgents,
  useExternalAgentSessions,
  type ExternalAgentSessionSummary,
} from '@/lib/external-agents';
import { queryKeys } from '@/lib/query-keys';
import { useLinkBrowserHost } from '@/lib/open-link';
import { useQueryFetching } from '@/lib/query-notify';
import { buildSessionAttentionMap, sessionAttentionFor } from '@/lib/session-attention';
import { DEFAULT_WORKSPACE_ID, workspaceName } from '@/lib/workspace-labels';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useLiveStore } from '@/store/live-store';
import {
  codeSessionRoute,
  codeWorktreeWorkspaceId,
  isCodeRewindRecoveryError,
  isCodeWorktreeMissingError,
  readLastCodeSessionId,
  rememberLastCodeSessionId,
  resolveCodeTerminalCwd,
  useCodeGitStatus,
} from './code-api';
import { CodeNewThreadDialog } from './code-new-thread';
import { CodeSidebar } from './code-sidebar';

const NO_WORKSPACES: readonly Workspace[] = [];
const NO_CODE_SESSIONS: ExternalAgentSessionSummary[] = [];

export interface CodeWorkspaceShellProps {
  sessionId?: string;
}

/**
 * Persistent three-pocket Code workspace:
 * - Left: CodeSidebar (Agent/Code header switch, New code thread, Coder settings, grouped repo threads)
 * - Center: Full shared CLIO live conversation (or empty/picker state when no thread is open)
 * - Right: Shared ClioWorkbench scoped strictly to the session's isolated Git worktree (`session:<sid>`)
 *   with Files, previews, Changes/Git toolbar, Activity, and Terminal.
 */
export function CodeWorkspaceShell({ sessionId: routeSessionId = '' }: CodeWorkspaceShellProps) {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const showcaseSurfaceRef = useRef<HTMLElement>(null);
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const connection = useConnectionIndicatorState();
  const repository = useRepository();

  const externalAgents = useExternalAgents();
  const codeAgent = findCodeExternalAgent(externalAgents.data);
  const infiniteCodeSessions = useExternalAgentSessions(codeAgent && externalAgentKey(codeAgent), {
    enabled: Boolean(codeAgent?.id),
    limit: 50,
  });

  const allCodeSessions = infiniteCodeSessions.data ?? NO_CODE_SESSIONS;
  // Direct Code threads only in the Code sidebar & landing list; delegated children
  // stay owned by their parent session's Analytics/Tasks panel and still open in place
  // when navigated to by URL.
  const codeSessions = useMemo(
    () => allCodeSessions.filter((item) => !item.parent_session_id?.trim()),
    [allCodeSessions],
  );

  const sessionId = routeSessionId.trim();
  const activeCodeSummary = useMemo(
    () => (sessionId ? allCodeSessions.find((item) => item.id === sessionId) : undefined),
    [allCodeSessions, sessionId],
  );

  // Track live session state so identity and parent_session_id checks stay reactive during hydration.
  const liveSession = useLiveStore((state) =>
    sessionId ? state.entities.sessions[sessionId] : undefined,
  );
  const liveSessionWorkspaceId = liveSession?.workspace_id;

  const [newThreadDialog, setNewThreadDialog] = useState<{
    open: boolean;
    workspaceId?: string;
    repoPath?: string;
  }>({ open: false });

  const openNewThread = useCallback((target?: { workspaceId?: string; repoPath?: string }) => {
    setNewThreadDialog({
      open: true,
      workspaceId: target?.workspaceId,
      repoPath: target?.repoPath,
    });
  }, []);

  // Resolve the session's owning workspace for backend session APIs; Files & Changes use `session:<sid>`.
  const tentativeWorkspaceId =
    activeCodeSummary?.workspace_id ||
    liveSessionWorkspaceId ||
    (sessionId ? '' : DEFAULT_WORKSPACE_ID);
  const worktreeWorkspaceId = sessionId ? codeWorktreeWorkspaceId(sessionId) : '';

  const a2uiCatalog = useA2uiCatalogRegistry(sessionId);
  const composerDraft = useComposerDraft(sessionId, scope);
  const [composerFocusKey, setComposerFocusKey] = useState(0);
  const focusComposerForAnswer = useCallback(() => setComposerFocusKey((key) => key + 1), []);
  useAddToChatSelectionAction(composerDraft, focusComposerForAnswer);
  useReferenceThisSelectionAction(composerDraft, focusComposerForAnswer);
  useComposerDraftInsertion(composerDraft, focusComposerForAnswer);
  const [dockedComposerHeight, setDockedComposerHeight] = useState(0);
  const [startedSessionId, setStartedSessionId] = useState<string | undefined>(undefined);
  const [filesViewActive, setFilesViewActive] = useState(false);
  const [contextTargetId, setContextTargetId] = useContextTargetSelection(sessionId);

  const resolveCodeFileWorkspaceId = useCallback(
    (resolvedSession: Session | undefined) => {
      if (!sessionId) return '';
      if (
        activeCodeSummary ||
        (resolvedSession && isCodeExternalAgentSession(resolvedSession.metadata)) ||
        (liveSession?.id === sessionId && isCodeExternalAgentSession(liveSession.metadata))
      ) {
        return codeWorktreeWorkspaceId(sessionId);
      }
      return '';
    },
    [activeCodeSummary, liveSession, sessionId],
  );

  const data = useWorkspaceData({
    contextTargetId,
    filesViewActive,
    sessionId,
    workspaceId: tentativeWorkspaceId,
    fileWorkspaceId: resolveCodeFileWorkspaceId,
    rememberRoute: false,
  });

  const {
    allSessions,
    attentionInteractions,
    capabilities,
    entities,
    interactions,
    session,
    sessionLookupPending,
    sessions,
    transcript,
    transcriptError,
    workspaces,
  } = data;

  const workspaceId = session?.workspace_id || tentativeWorkspaceId || DEFAULT_WORKSPACE_ID;

  // Verify actual CLIO Coder identity (both page-1 summaries and off-page session metadata).
  // Non-Coder sessions (ordinary Agent chats or unrelated ACP peers like Claude Code) must
  // never enter Code, render the Code composer, or overwrite the remembered direct Code thread.
  const effectiveSession = session ?? (liveSession?.id === sessionId ? liveSession : undefined);
  const codeSessionsPending =
    externalAgents.isPending || (Boolean(codeAgent?.id) && infiniteCodeSessions.isPending);
  const isCoderSession = Boolean(
    activeCodeSummary ||
      (effectiveSession && isCodeExternalAgentSession(effectiveSession.metadata)),
  );
  const isNonCodeSession = Boolean(
    sessionId && effectiveSession && !codeSessionsPending && !isCoderSession,
  );

  // Redirect directly opened non-Coder session URLs back to their Agent workspace route.
  useEffect(() => {
    if (!isNonCodeSession || !effectiveSession?.workspace_id) return;
    void navigate(
      `/workspaces/${encodeURIComponent(effectiveSession.workspace_id)}/sessions/${encodeURIComponent(effectiveSession.id)}`,
      { replace: true },
    );
  }, [effectiveSession?.id, effectiveSession?.workspace_id, isNonCodeSession, navigate]);

  // Remember the active direct CLIO Coder thread per connection so Agent <-> Code switches
  // resume in place, including off-page direct threads; never remember delegated children or
  // non-Coder sessions.
  const activeCodeIsDelegated = Boolean(
    activeCodeSummary?.parent_session_id?.trim() || effectiveSession?.parent_session_id?.trim(),
  );
  const activeCodeKnownDirect = Boolean(
    isCoderSession &&
      (activeCodeSummary || (effectiveSession && effectiveSession.id === sessionId)) &&
      !activeCodeIsDelegated,
  );
  useEffect(() => {
    if (sessionId && activeCodeKnownDirect && !activeCodeIsDelegated) {
      rememberLastCodeSessionId(scope, sessionId);
    }
  }, [activeCodeIsDelegated, activeCodeKnownDirect, scope, sessionId]);

  // Auto-open the remembered or most recent direct Code thread when landing on /code so
  // switching via the header Agent/Code toggle enters the live three-pocket workspace
  // directly whenever threads already exist.
  useEffect(() => {
    if (sessionId || codeSessionsPending || codeSessions.length === 0) return;
    const remembered = readLastCodeSessionId(scope);
    const preferred =
      (remembered && codeSessions.find((item) => item.id === remembered)?.id) ||
      codeSessions[0]?.id;
    if (!preferred) return;
    void navigate(codeSessionRoute(preferred), { replace: true });
  }, [codeSessions, codeSessionsPending, navigate, scope, sessionId]);

  // Clear a stale remembered Code thread ID if a direct URL resolves as unavailable so
  // returning to /code falls back cleanly instead of looping back to a deleted thread.
  const isUnavailableCodeThread = Boolean(
    sessionId &&
      !codeSessionsPending &&
      !capabilities.isPending &&
      !workspaces.isPending &&
      !sessions.isPending &&
      !allSessions.isPending &&
      !sessionLookupPending &&
      (!session || !isCoderSession),
  );
  useEffect(() => {
    if (!isUnavailableCodeThread || !sessionId) return;
    if (readLastCodeSessionId(scope) === sessionId) {
      rememberLastCodeSessionId(scope, null);
    }
  }, [isUnavailableCodeThread, scope, sessionId]);
  useKnowledgeAttachment(workspaceId, composerDraft);
  const sessionHistory = useSessionHistoryActions(sessionId, workspaceId);
  const diffActions = useSessionDiffActions(sessionId);
  const sessionCommands = useSessionCommands(sessionId, workspaceId);

  const workspaceList = workspaces.data ?? NO_WORKSPACES;
  const activeWorkspace = workspaceList.find((workspace) => workspace.id === workspaceId);

  const navigationSessions = useMemo(() => {
    const base = allSessions.data ?? sessions.data ?? [];
    if (base.length === 0) return base;
    const next = base.map((item) => {
      const live = entities.sessions[item.id];
      if (!live || live === item) return item;
      if (live.updated_at < item.updated_at) return item;
      return { ...item, ...live };
    });
    return next.some((item, index) => item !== base[index]) ? next : base;
  }, [allSessions.data, entities.sessions, sessions.data]);

  const sessionLookup = useMemo(() => {
    const map = new Map<string, Session>();
    for (const item of navigationSessions) {
      map.set(item.id, item);
    }
    if (session) {
      map.set(session.id, session);
    }
    return map;
  }, [navigationSessions, session]);

  const sessionAttentions = useMemo(
    () => buildSessionAttentionMap(navigationSessions, attentionInteractions),
    [attentionInteractions, navigationSessions],
  );
  const activeAttention = useMemo(
    () =>
      sessionId
        ? (sessionAttentionFor(sessionAttentions, navigationSessions, sessionId) ?? null)
        : null,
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
  const welcomeCandidate =
    Boolean(sessionId) &&
    messageCount === 0 &&
    (transcript.data?.messages.length ?? 0) === 0 &&
    !transcript.data?.next_cursor &&
    !transcriptError &&
    !conversationStarted;
  const transcriptFetching = useQueryFetching(data.transcriptKey, welcomeCandidate);
  const showConversationWelcome = welcomeCandidate && !transcript.isFetching && !transcriptFetching;

  const workbench = useWorkbenchNavigation({
    allSessions: allSessions.data ?? [],
    workspaceId: worktreeWorkspaceId || workspaceId,
  });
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
  // Live Git status count and verified isolated worktree path for the right-pocket Changes badge & terminals.
  const gitStatus = useCodeGitStatus(sessionId || undefined, {
    enabled: Boolean(sessionId && session && isCoderSession),
    limit: 50,
  });

  const externalMeta = sessionExternalAgentMeta(
    effectiveSession?.metadata ?? activeCodeSummary?.metadata,
  );
  const worktreeMissing = isCodeWorktreeMissingError(gitStatus.error);
  const rewindRecoveryFromGit = isCodeRewindRecoveryError(gitStatus.error);
  const rewindRecoveryFromMeta = Boolean(externalMeta?.pendingRewind);
  const rewindRecoveryRequired = rewindRecoveryFromMeta || rewindRecoveryFromGit;
  const worktreeBlocked = worktreeMissing || rewindRecoveryRequired;
  const codeChangesCount = worktreeBlocked ? 0 : (gitStatus.data?.files.length ?? 0);
  // Code terminal actions must open strictly inside the session's isolated Git worktree,
  // never falling back to the parent workspace root or launching new terminals while the
  // worktree is missing or waiting on rewind recovery.
  const terminalCwd = resolveCodeTerminalCwd({
    externalMeta,
    gitStatusData: gitStatus.data,
    gitStatusError: gitStatus.error,
  });
  const terminalActions = useWorkspaceTerminalActions(terminalCwd, revealWorkbench);
  const terminalUnavailableDetail = rewindRecoveryRequired
    ? t`This thread needs rewind recovery before continuing.`
    : worktreeMissing
      ? t`The isolated worktree for this code thread is no longer present on disk.`
      : undefined;

  // Keep cached Git status and worktree files synchronized across rewind recovery
  // entry and resolution (including external/SSE session updates without restore).
  const prevRecoverySignalRef = useRef<{
    sessionId: string;
    pendingRewind: boolean;
    updatedAt?: string;
  } | null>(null);
  useEffect(() => {
    const updatedAt = effectiveSession?.updated_at;
    const prev = prevRecoverySignalRef.current;
    prevRecoverySignalRef.current = {
      sessionId,
      pendingRewind: rewindRecoveryFromMeta,
      updatedAt,
    };
    if (!sessionId || !prev || prev.sessionId !== sessionId) return;
    const enteredRecoveryViaMeta = !prev.pendingRewind && rewindRecoveryFromMeta;
    const resolvedWithStaleGitError =
      rewindRecoveryFromGit &&
      !rewindRecoveryFromMeta &&
      (prev.pendingRewind || prev.updatedAt !== updatedAt);
    if (!enteredRecoveryViaMeta && !resolvedWithStaleGitError) return;
    void queryClient.invalidateQueries({
      queryKey: externalAgentQueryKeys.diff(scope, sessionId),
    });
    if (worktreeWorkspaceId) {
      void queryClient.invalidateQueries({
        queryKey: queryKeys.key('workspace-files', settings.endpoint, worktreeWorkspaceId),
      });
    }
  }, [
    effectiveSession?.updated_at,
    queryClient,
    rewindRecoveryFromGit,
    rewindRecoveryFromMeta,
    scope,
    sessionId,
    settings.endpoint,
    worktreeWorkspaceId,
  ]);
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
    workspaceId: worktreeWorkspaceId || workspaceId,
  });
  const openComposerReferenceRef = useRef(openComposerReference);
  useLayoutEffect(() => {
    openComposerReferenceRef.current = openComposerReference;
  }, [openComposerReference]);
  const openReference = useCallback(
    (reference: WorkspaceReference) => void openComposerReferenceRef.current(reference),
    [],
  );
  useA2uiOpenArtifactRuntime(entities.artifacts, sessionId, openArtifact);
  useLinkBrowserHost(repository, sessionId, {
    tabs: true,
    localAgent: connectionIsLocal(settings),
  });
  useOpenViewRuntime(repository, openArtifact);
  useWorkbenchRevealRuntime(
    repository,
    sessionId,
    worktreeWorkspaceId || workspaceId,
    revealWorkbench,
  );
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

  const handleSelectSession = useCallback(
    (nextId: string) => {
      rememberLastCodeSessionId(scope, nextId);
      void navigate(codeSessionRoute(nextId));
    },
    [navigate, scope],
  );

  const handleRenameSession = useCallback(
    async (targetId: string, title: string) => {
      await navigationActions.renameSession(targetId, title);
      void queryClient.invalidateQueries({
        queryKey: externalAgentQueryKeys.sessionsPrefix(scope),
      });
      toast.success(t`Thread renamed`);
    },
    [navigationActions, queryClient, scope],
  );

  const handleDeleteSession = useCallback(
    async (targetId: string) => {
      await navigationActions.deleteSession(targetId);
      void queryClient.invalidateQueries({
        queryKey: externalAgentQueryKeys.sessionsPrefix(scope),
      });
      toast.success(t`Thread deleted`);
      if (targetId === sessionId) {
        const remaining = codeSessions.find((item) => item.id !== targetId);
        if (remaining) {
          rememberLastCodeSessionId(scope, remaining.id);
          void navigate(codeSessionRoute(remaining.id), { replace: true });
        } else {
          rememberLastCodeSessionId(scope, null);
          void navigate('/code', { replace: true });
        }
      }
    },
    [codeSessions, navigate, navigationActions, queryClient, scope, sessionId],
  );

  const handleCreatedThread = useCallback(
    (createdSessionId: string) => {
      void queryClient.invalidateQueries({
        queryKey: externalAgentQueryKeys.sessionsPrefix(scope),
      });
      rememberLastCodeSessionId(scope, createdSessionId);
      void navigate(codeSessionRoute(createdSessionId));
    },
    [navigate, queryClient, scope],
  );

  const sideNavigation = useMemo(
    () => (
      <CodeSidebar
        endpoint={settings.endpoint}
        agent={codeAgent}
        sessions={codeSessions}
        allSessions={navigationSessions}
        workspaces={workspaceList}
        sessionLookup={sessionLookup}
        activeSessionId={sessionId || undefined}
        activeWorkspaceId={workspaceId}
        isLoadingSessions={externalAgents.isPending || infiniteCodeSessions.isLoading}
        hasMoreSessions={Boolean(infiniteCodeSessions.hasNextPage)}
        isFetchingMoreSessions={infiniteCodeSessions.isFetchingNextPage}
        onLoadMoreSessions={() => void infiniteCodeSessions.fetchNextPage()}
        onSelectSession={handleSelectSession}
        onNewThread={openNewThread}
        onRenameSession={handleRenameSession}
        onDeleteSession={handleDeleteSession}
        onRestoreArchivedSession={(id) => navigationActions.restoreSession(id)}
      />
    ),
    [
      codeAgent,
      codeSessions,
      externalAgents.isPending,
      handleDeleteSession,
      handleRenameSession,
      handleSelectSession,
      infiniteCodeSessions,
      navigationActions,
      navigationSessions,
      openNewThread,
      sessionId,
      sessionLookup,
      settings.endpoint,
      workspaceId,
      workspaceList,
    ],
  );

  const sendSimpleMessage = useCallback(
    (text: string) => {
      if (!sessionId) return;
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
    [mutations, session, sessionId],
  );

  const sessionKey = `${scope}:code:${sessionId || 'landing'}`;
  const newThreadModal = (
    <CodeNewThreadDialog
      open={newThreadDialog.open}
      onOpenChange={(open) => setNewThreadDialog((prev) => ({ ...prev, open }))}
      agent={codeAgent}
      workspaces={workspaceList}
      defaultWorkspaceId={newThreadDialog.workspaceId ?? activeWorkspace?.id}
      defaultRepoPath={
        newThreadDialog.repoPath ?? externalMeta?.repo_root ?? activeWorkspace?.path ?? undefined
      }
      onCreated={handleCreatedThread}
    />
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
            key="code-shell"
            navigation={sideNavigation}
            contextBar={<div className="min-w-0 truncate text-ui font-medium">{contextTitle}</div>}
            statusStrip={
              sessionId ? (
                <WorkspaceLiveStatusStrip
                  key={`${sessionKey}:status`}
                  work={work}
                  sessionId={sessionId}
                />
              ) : null
            }
            workbench={
              <div
                aria-label={canvasLabel}
                className="flex h-full flex-col items-center justify-center gap-2 bg-background px-6 text-center text-muted-foreground"
              >
                <FolderGit2Icon className="size-7 opacity-40" />
                <p className="text-xs font-medium text-foreground">
                  {t`Worktree files and changes`}
                </p>
                <p className="max-w-xs text-[11px] leading-relaxed">
                  {t`Open or create a code thread to inspect its isolated Git worktree, files, inline diffs, and Git actions.`}
                </p>
              </div>
            }
          >
            <Fragment key={sessionKey}>{body}</Fragment>
          </ClioAppShell>
          {newThreadModal}
        </AttentionDraftContext.Provider>
      </QuestionAnswerContext.Provider>
    </WorkspaceSessionProviders>
  );

  // Landing state: /code without a selected thread.
  if (!sessionId) {
    const canCreate = Boolean(codeAgent?.availability.available);
    const recentThreads = codeSessions.slice(0, 6);
    return shellAround(
      t`Code workspace`,
      <div className="flex h-full min-h-0 flex-col items-center justify-center overflow-y-auto px-6 py-10">
        <div className="w-full max-w-lg space-y-6">
          <div className="space-y-2 text-center">
            <div className="mx-auto flex size-11 items-center justify-center rounded-xl border border-border bg-muted/40 text-foreground">
              <CodeXmlIcon className="size-5" />
            </div>
            <h1 className="font-heading text-lg font-semibold text-foreground">
              {t`Code workspace`}
            </h1>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {t`Work in an isolated Git worktree with live conversation, worktree file browsing, inline diffs, and commit, land, push, and PR controls.`}
            </p>
          </div>

          {codeAgent && !codeAgent.availability.available ? (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-lg border border-warning/30 bg-warning/10 px-3.5 py-3 text-xs text-warning-foreground"
            >
              <AlertCircleIcon className="mt-0.5 size-4 shrink-0 text-warning" />
              <div className="min-w-0 space-y-0.5">
                <p className="font-medium">{t`Coding plugin unavailable`}</p>
                {codeAgent.availability.message ? (
                  <p className="break-words opacity-90">{codeAgent.availability.message}</p>
                ) : null}
                {codeAgent.availability.fix ? (
                  <p className="break-words text-muted-foreground">{codeAgent.availability.fix}</p>
                ) : null}
              </div>
            </div>
          ) : null}

          <div className="flex justify-center">
            <Button
              type="button"
              disabled={!canCreate}
              onClick={() => openNewThread()}
              className="cursor-pointer gap-2"
            >
              <AddIcon className="size-4" />
              {t`New code thread`}
            </Button>
          </div>

          {recentThreads.length > 0 ? (
            <div className="space-y-2">
              <h2 className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                {t`Recent code threads`}
              </h2>
              <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
                {recentThreads.map((item) => {
                  const meta = sessionExternalAgentMeta(item.metadata);
                  const branch = item.branch || meta?.branch;
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        onClick={() => handleSelectSession(item.id)}
                        className="flex w-full cursor-pointer items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        <span className="min-w-0 truncate text-xs font-medium text-foreground">
                          {item.title}
                        </span>
                        {branch ? (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded border border-border bg-muted/40 px-1.5 py-0.5 font-mono text-[10px] text-muted-foreground">
                            <GitBranchIcon className="size-2.5" />
                            <span className="max-w-[140px] truncate">{branch}</span>
                          </span>
                        ) : null}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}
        </div>
      </div>,
      t`Code workbench empty`,
    );
  }

  const queryError = capabilities.error ?? workspaces.error ?? sessions.error ?? transcript.error;
  if (
    (!session &&
      !queryError &&
      (capabilities.isPending ||
        workspaces.isPending ||
        sessions.isPending ||
        allSessions.isPending ||
        sessionLookupPending ||
        codeSessionsPending)) ||
    (Boolean(effectiveSession) &&
      !isCoderSession &&
      (codeSessionsPending || Boolean(effectiveSession?.workspace_id)))
  ) {
    return shellAround(
      activeCodeSummary?.title ?? t`Opening code thread`,
      <WorkspaceHydrating />,
      t`Code workbench loading`,
    );
  }

  if (!session || !isCoderSession) {
    return shellAround(
      t`Code thread unavailable`,
      <WorkspaceUnavailable
        back={{
          label: t`Back to Code workspace`,
          to: '/code',
        }}
        error={queryError ?? undefined}
        onRetry={() => {
          void Promise.all([
            capabilities.refetch(),
            workspaces.refetch(),
            sessions.refetch(),
            allSessions.refetch(),
            transcript.refetch(),
            infiniteCodeSessions.refetch(),
          ]);
        }}
        subject="conversation"
      />,
      t`Code workbench`,
    );
  }

  const state: RunState =
    session.state === 'running' ? 'running' : mutations.send.isPending ? 'queued' : session.state;

  const renderComposer = (variant: 'docked' | 'welcome') => (
    <WorkspaceComposer
      variant={variant}
      session={session}
      sessionId={sessionId}
      workspaceId={workspaceId}
      fileWorkspaceId={worktreeWorkspaceId}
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

  const repoRootPath = externalMeta?.repo_root?.trim() || gitStatus.data?.repo_root?.trim() || '';
  const repoRootLabel = repoRootPath
    ? repoRootPath.replace(/\\/gu, '/').replace(/\/+$/u, '').split('/').pop() || repoRootPath
    : '';
  const workspaceRootNormalized = activeWorkspace?.path
    ? activeWorkspace.path.replace(/\\/gu, '/').replace(/\/+$/u, '').toLowerCase()
    : '';
  const repoRootNormalized = repoRootPath.replace(/\\/gu, '/').replace(/\/+$/u, '').toLowerCase();
  const contextWorkspaceLabel =
    repoRootLabel &&
    (!activeWorkspace ||
      (workspaceRootNormalized && repoRootNormalized !== workspaceRootNormalized))
      ? repoRootLabel
      : activeWorkspace
        ? workspaceName(activeWorkspace)
        : undefined;
  const contextBranch = session.branch || externalMeta?.branch || gitStatus.data?.branch;
  const contextSession =
    contextBranch && contextBranch !== session.branch
      ? { ...session, branch: contextBranch }
      : session;

  return (
    <WorkspaceSessionProviders
      workspaceId={worktreeWorkspaceId}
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
            key="code-shell"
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
                session={contextSession}
                parentSession={data.parentSession}
                workspaceLabel={contextWorkspaceLabel}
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
                fileWorkspaceId={worktreeWorkspaceId}
                codeChangesEnabled
                codeChangesCount={codeChangesCount}
                endpoint={settings.endpoint}
                diffActions={diffActions}
                terminalActions={terminalActions}
                terminalUnavailableDetail={terminalUnavailableDetail}
                requestedView={requestedView}
                contextTargetId={contextTargetId}
                onContextTargetChange={setContextTargetId}
                onFilesViewActiveChange={setFilesViewActive}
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
          {newThreadModal}
        </AttentionDraftContext.Provider>
      </QuestionAnswerContext.Provider>
    </WorkspaceSessionProviders>
  );
}
