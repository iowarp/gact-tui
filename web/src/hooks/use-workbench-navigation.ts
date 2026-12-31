import type { PluginTabTarget } from '@/components/clio/workbench-shared';
import type { Artifact, Session, SessionDiff, SubagentRun, WorkspaceResource } from '@clio/core/v3';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { connectionScope } from '@/lib/connection-scope';
import { KNOWLEDGE_OPEN_EVENT, type KnowledgeOpenRequest } from '@/lib/knowledge-navigation';
import { OPEN_VARIANT_TRY_EVENT, type OpenVariantTryDetail } from '@/lib/variant-try-tabs';
import { OPEN_PLAN_TAB_EVENT, type OpenPlanTabDetail } from '@/lib/plan-tab';
import { OPEN_RUNS_TAB_EVENT, type OpenRunsTabDetail } from '@/lib/runs-tab';
import {
  consumePendingAutomationsTab,
  OPEN_AUTOMATIONS_TAB_EVENT,
  type OpenAutomationsTabDetail,
} from '@/lib/automations-tab';
import { useNavigate, useLocation } from 'react-router-dom';
import type { SubagentOpenTarget } from '@/components/clio/subagent-card';
import { OPEN_MCP_APP_TAB_EVENT } from '@/components/clio/mcp-app-live-set';
import {
  dialogsOwnPageOpens,
  pageArrivalHeldForDialog,
} from '@clio/view-kit/a2ui/dialog-aside-store';
import type { McpAppTabTarget } from '@/components/clio/workbench-shared';
import type { ClioWorkbenchOpenRequest } from '@/components/clio/workbench';
import { useConnectionSettings } from '@/providers/connection-provider';
import { workspaceFilePath } from '@/lib/workspace-file-path';
import type { FileSearchLocation } from '@/lib/search-matches';
import { useLiveStore } from '@/store/live-store';
import { toast } from 'sonner';
import { useRepository } from '@/hooks/use-repository';
import {
  OPEN_FILE_IN_BROWSER_EVENT,
  type DraftBrowserPageState,
  type OpenFileInBrowserDetail,
} from '@/lib/html-in-browser';
import {
  OPEN_BROWSER_PAGE_EVENT,
  OPENING_BROWSER_PAGE_EVENT,
  type OpenBrowserPageDetail,
  type OpeningBrowserPageDetail,
} from '@clio/view-kit/a2ui/browser-page-events';
import { openFileInSharedBrowser } from '@/lib/shared-browser-open';
import {
  createWorkbenchRequestStore,
  requestRevealKey,
  type WorkbenchRequest,
  type WorkbenchRequestSource,
} from '@/lib/workbench-request-store';
import { isCodeExternalAgentSession } from '@/lib/external-agents';
import { codeSessionRoute } from '@/components/clio/code/code-api';
import { t } from '@lingui/core/macro';

interface UseWorkbenchNavigationInput {
  allSessions: readonly Session[];
  workspaceId: string;
}

/** Owns central-versus-canvas navigation for workspace resources and child sessions. */
export function useWorkbenchNavigation({ allSessions, workspaceId }: UseWorkbenchNavigationInput) {
  const navigate = useNavigate();
  const location = useLocation();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const workspacePath = useLiveStore((state) => state.entities.workspaces[workspaceId]?.path);
  // Requests live outside React state so opening a tab does not re-render the
  // page (conversation, composer, navigation); only their readers update.
  const [requestStore] = useState(createWorkbenchRequestStore);
  // The session list refreshes on every streamed event. Read it when a
  // navigation runs so these callbacks keep their identity and the memoized
  // transcript rows they reach do not re-render.
  const allSessionsRef = useRef(allSessions);
  useLayoutEffect(() => {
    allSessionsRef.current = allSessions;
  }, [allSessions]);

  const routeRef = useRef(location.pathname);
  useLayoutEffect(() => {
    routeRef.current = location.pathname;
    // An open request is used once, in the conversation it was made in.
    // A new navigation carrying route-state (e.g. Open Automations tab) clears
    // any stale in-page request so the incoming route target wins.
    if (location.state?.globalSearchResource) {
      requestStore.clearUnless('');
    } else {
      requestStore.clearUnless(location.pathname);
    }
  }, [location.key, location.pathname, location.state, requestStore]);

  const revealWorkbench = useCallback(
    (request: ClioWorkbenchOpenRequest, options?: { quiet?: boolean; byAgent?: boolean }) => {
      const previous = requestStore.get();
      requestStore.set({
        endpoint: settings.endpoint,
        key: `${request.kind}:${Date.now()}`,
        request,
        route: routeRef.current,
        ...(options?.byAgent && { byAgent: true }),
        ...(options?.quiet && {
          quiet: true,
          revealKey:
            previous && previous.route === routeRef.current
              ? requestRevealKey(previous)
              : undefined,
        }),
      });
    },
    [requestStore, settings.endpoint],
  );
  const searchRequest = useMemo<WorkbenchRequest | undefined>(() => {
    const opened = location.state?.browserPage as DraftBrowserPageState | undefined;
    if (opened && opened.scope === scope && opened.pageId && opened.sessionId)
      return {
        endpoint: settings.endpoint,
        key: `browser-page:${location.key}`,
        request: {
          kind: 'browser',
          pageId: opened.pageId,
          sessionId: opened.sessionId,
          label: opened.label,
          fromNewPage: true,
        },
      };
    const pending = location.state?.globalSearchResource;
    if (!pending || pending.scope !== scope) return;
    const request = pending.request as ClioWorkbenchOpenRequest | undefined;
    if (
      request?.kind === 'workspace-file' &&
      typeof request.path === 'string' &&
      (!request.workspaceId || request.workspaceId === workspaceId)
    )
      return { endpoint: settings.endpoint, key: `global-search:${location.key}`, request };
    if (request?.kind === 'artifact' && request.artifact?.workspace_id === workspaceId)
      return { endpoint: settings.endpoint, key: `global-search:${location.key}`, request };
    // /runs and /runs?run= deep links, redirected beside a conversation.
    if (request?.kind === 'runs')
      return { endpoint: settings.endpoint, key: `global-search:${location.key}`, request };
    if (request?.kind === 'automations')
      return { endpoint: settings.endpoint, key: `global-search:${location.key}`, request };
    if (request?.kind === 'search' && typeof request.query === 'string')
      return { endpoint: settings.endpoint, key: `global-search:${location.key}`, request };
    // A workspace's "Open folder › In a tab" from the left bar, for a workspace not yet open.
    if (request?.kind === 'resources' && request.section === 'files')
      return { endpoint: settings.endpoint, key: `global-search:${location.key}`, request };
  }, [location.key, location.state, scope, workspaceId, settings.endpoint]);

  const openSubagent = useCallback(
    (subagent: SubagentRun, target: SubagentOpenTarget) => {
      if (!subagent.child_session_id) return;
      if (target === 'canvas') {
        revealWorkbench({ kind: 'subagent', subagent });
        return;
      }
      const child = allSessionsRef.current.find((item) => item.id === subagent.child_session_id);
      if (child && isCodeExternalAgentSession(child.metadata)) {
        void navigate(codeSessionRoute(child.id));
        return;
      }
      void navigate(
        `/workspaces/${encodeURIComponent(child?.workspace_id ?? workspaceId)}/sessions/${encodeURIComponent(subagent.child_session_id)}`,
      );
    },
    [navigate, revealWorkbench, workspaceId],
  );

  const revealSurfaceOwner = useCallback(
    (ownerSessionId: string) => {
      const child = Object.values(useLiveStore.getState().entities.subagents).find(
        (item) => item.child_session_id === ownerSessionId,
      );
      if (child) {
        openSubagent(child, 'canvas');
        return true;
      }
      const owner = allSessionsRef.current.find((item) => item.id === ownerSessionId);
      if (owner) {
        void navigate(
          isCodeExternalAgentSession(owner.metadata)
            ? codeSessionRoute(owner.id)
            : `/workspaces/${encodeURIComponent(owner.workspace_id ?? workspaceId)}/sessions/${encodeURIComponent(ownerSessionId)}`,
        );
        return true;
      }
      toast.error(t`The linked conversation is not available yet. Try again.`);
      return false;
    },
    [navigate, openSubagent, workspaceId],
  );

  /** Opens a conversation as its own page, where its asks are answered. */
  const openConversation = useCallback(
    (conversationId: string) => {
      const owner = allSessionsRef.current.find((item) => item.id === conversationId);
      if (owner && isCodeExternalAgentSession(owner.metadata)) {
        void navigate(codeSessionRoute(owner.id));
        return;
      }
      void navigate(
        `/workspaces/${encodeURIComponent(owner?.workspace_id ?? workspaceId)}/sessions/${encodeURIComponent(conversationId)}`,
      );
    },
    [navigate, workspaceId],
  );

  useEffect(() => {
    const open = (event: Event) => {
      const request = (event as CustomEvent<KnowledgeOpenRequest>).detail;
      if (request.workspaceId === workspaceId && request.scope === connectionScope(settings)) {
        revealWorkbench({ kind: 'knowledge', sourceId: request.sourceId, label: request.label });
      }
    };
    window.addEventListener(KNOWLEDGE_OPEN_EVENT, open);
    return () => window.removeEventListener(KNOWLEDGE_OPEN_EVENT, open);
  }, [workspaceId, settings, revealWorkbench]);

  useEffect(() => {
    const show = (event: Event) => {
      const { pageId, sessionId, label, view, byAgent } = (
        event as CustomEvent<OpenBrowserPageDetail>
      ).detail;
      // A window over the conversation (Settings) shows it in its own Browser view.
      if (view) return;
      // The person went back to the dialog that asked for this page while it
      // was opening: it takes its tab without opening the canvas over them.
      revealWorkbench(
        { kind: 'browser', pageId, sessionId, label },
        { quiet: pageArrivalHeldForDialog(), byAgent },
      );
    };
    window.addEventListener(OPEN_BROWSER_PAGE_EVENT, show);
    return () => window.removeEventListener(OPEN_BROWSER_PAGE_EVENT, show);
  }, [revealWorkbench]);

  // A page on its way gets its tab at once, which says it is opening and, if
  // the open fails, why; the page takes that tab's place when it arrives.
  useEffect(() => {
    const show = (event: Event) => {
      const opening = (event as CustomEvent<OpeningBrowserPageDetail>).detail;
      if (opening.view) return;
      // A dialog's page that failed: the dialog says why, and the workbench
      // withdraws the tab that said it was opening.
      if (opening.status === 'failed' && dialogsOwnPageOpens()) return;
      revealWorkbench({ kind: 'browser-opening', opening }, { byAgent: opening.byAgent });
    };
    window.addEventListener(OPENING_BROWSER_PAGE_EVENT, show);
    return () => window.removeEventListener(OPENING_BROWSER_PAGE_EVENT, show);
  }, [revealWorkbench]);

  useEffect(() => {
    const show = (event: Event) => {
      revealWorkbench({ kind: 'mcp-app', app: (event as CustomEvent<McpAppTabTarget>).detail });
    };
    window.addEventListener(OPEN_MCP_APP_TAB_EVENT, show);
    return () => window.removeEventListener(OPEN_MCP_APP_TAB_EVENT, show);
  }, [revealWorkbench]);

  useEffect(() => {
    const show = (event: Event) => {
      const detail = (event as CustomEvent<OpenVariantTryDetail>).detail;
      revealWorkbench({ kind: 'variant-try', ...detail });
    };
    window.addEventListener(OPEN_VARIANT_TRY_EVENT, show);
    return () => window.removeEventListener(OPEN_VARIANT_TRY_EVENT, show);
  }, [revealWorkbench]);

  useEffect(() => {
    const show = (event: Event) => {
      const { sessionId } = (event as CustomEvent<OpenPlanTabDetail>).detail;
      revealWorkbench({ kind: 'plan', sessionId });
    };
    window.addEventListener(OPEN_PLAN_TAB_EVENT, show);
    return () => window.removeEventListener(OPEN_PLAN_TAB_EVENT, show);
  }, [revealWorkbench]);

  useEffect(() => {
    const show = (event: Event) => {
      const { run, sessionId } = (event as CustomEvent<OpenRunsTabDetail>).detail;
      revealWorkbench({ kind: 'runs', run, sessionId });
    };
    window.addEventListener(OPEN_RUNS_TAB_EVENT, show);
    return () => window.removeEventListener(OPEN_RUNS_TAB_EVENT, show);
  }, [revealWorkbench]);

  useEffect(() => {
    const pending = consumePendingAutomationsTab();
    if (pending) {
      revealWorkbench({ kind: 'automations', scheduleId: pending.scheduleId });
    }
  }, [location.pathname, revealWorkbench]);

  useEffect(() => {
    const show = (event: Event) => {
      const { scheduleId } = (event as CustomEvent<OpenAutomationsTabDetail>).detail;
      revealWorkbench({ kind: 'automations', scheduleId });
    };
    window.addEventListener(OPEN_AUTOMATIONS_TAB_EVENT, show);
    return () => window.removeEventListener(OPEN_AUTOMATIONS_TAB_EVENT, show);
  }, [revealWorkbench]);

  const repositoryForFiles = useRepository();
  useEffect(() => {
    const open = (event: Event) => {
      const { target, sessionId, label, byAgent } = (event as CustomEvent<OpenFileInBrowserDetail>)
        .detail;
      // Its tab shows the open and any failure.
      openFileInSharedBrowser(repositoryForFiles, sessionId, target, label, { byAgent }).catch(
        () => {},
      );
    };
    window.addEventListener(OPEN_FILE_IN_BROWSER_EVENT, open);
    return () => window.removeEventListener(OPEN_FILE_IN_BROWSER_EVENT, open);
  }, [repositoryForFiles]);

  const openArtifact = useCallback(
    (artifact: Artifact) => revealWorkbench({ kind: 'artifact', artifact }),
    [revealWorkbench],
  );
  const openWorkspaceFile = useCallback(
    (path: string, location: FileSearchLocation = {}) =>
      revealWorkbench({
        kind: 'workspace-file',
        ...location,
        path: workspaceFilePath(
          path,
          location.workspaceId && location.workspaceId !== workspaceId
            ? useLiveStore.getState().entities.workspaces[location.workspaceId]?.path
            : workspacePath,
        ),
      }),
    [revealWorkbench, workspacePath, workspaceId],
  );
  const openWorkspaceFolder = useCallback(
    (path: string) => revealWorkbench({ kind: 'workspace-folder', path }),
    [revealWorkbench],
  );
  const openWorkspaceResource = useCallback(
    (resource: WorkspaceResource, relatedResources?: readonly WorkspaceResource[]) =>
      revealWorkbench({ kind: 'resource', relatedResources, resource }),
    [revealWorkbench],
  );
  const openDiff = useCallback(
    (diff: SessionDiff) => revealWorkbench({ kind: 'diff', diff }),
    [revealWorkbench],
  );
  const openFlow = useCallback(
    (handle: string, label?: string) => revealWorkbench({ kind: 'flow', handle, label }),
    [revealWorkbench],
  );
  // Every Open run shows the record in the Runs tab, among the system's other runs.
  const openRun = useCallback(
    (handle: string, _label?: string, sessionId?: string) =>
      revealWorkbench({ kind: 'runs', run: handle, sessionId }),
    [revealWorkbench],
  );
  const openPluginTab = useCallback(
    (tab: PluginTabTarget, place: string) => revealWorkbench({ kind: 'plugin-tab', tab, place }),
    [revealWorkbench],
  );

  const openParentSession = useCallback(
    (session: Session) => {
      if (!session.parent_session_id) return;
      const parent = allSessionsRef.current.find(
        (candidate) => candidate.id === session.parent_session_id,
      );
      navigate(
        `/workspaces/${encodeURIComponent(parent?.workspace_id ?? workspaceId)}/sessions/${encodeURIComponent(session.parent_session_id)}`,
      );
    },
    [navigate, workspaceId],
  );

  const requests = useMemo<WorkbenchRequestSource>(
    () => ({
      subscribe: requestStore.subscribe,
      get: () => {
        const explicit = requestStore.get();
        // A request belongs to the conversation it was made in; the next one starts clean.
        return explicit?.endpoint === settings.endpoint && explicit.route === location.pathname
          ? explicit
          : searchRequest;
      },
    }),
    [location.pathname, requestStore, searchRequest, settings.endpoint],
  );

  const conversationNavigation = useMemo(
    () => ({
      onOpenArtifact: openArtifact,
      onOpenFile: openWorkspaceFile,
      onOpenFileReference: openWorkspaceFile,
      onOpenFolder: openWorkspaceFolder,
      onOpenResource: openWorkspaceResource,
      onOpenPluginTab: openPluginTab,
    }),
    [openArtifact, openPluginTab, openWorkspaceFile, openWorkspaceFolder, openWorkspaceResource],
  );

  return {
    /** The open request to deliver; read it with `useWorkbenchRequest`. */
    requests,
    conversationNavigation,
    openArtifact,
    openDiff,
    openParentSession,
    openSubagent,
    openFlow,
    openRun,
    openWorkspaceFile,
    openWorkspaceFolder,
    openWorkspaceResource,
    revealWorkbench,
    revealSurfaceOwner,
    openConversation,
  };
}
