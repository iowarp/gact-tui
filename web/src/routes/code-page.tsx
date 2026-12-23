import { useQuery } from '@tanstack/react-query';
import {
  AlertCircleIcon,
  ArrowUpRightIcon,
  Code2Icon,
  GitBranchIcon,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { ClioAppShell } from '@/components/clio/app-shell';
import { ExternalAgentDiffPanel } from '@/components/clio/external-agent-diff-panel';
import { ExternalAgentSettings } from '@/components/clio/external-agent-settings';
import { RunsNavigation } from '@/components/clio/runs-navigation';
import { StateView } from '@/components/clio/primitives/state-view';
import { Button } from '@/components/ui/button';
import { useRepository } from '@/hooks/use-repository';
import { useWorkspaceData } from '@/hooks/use-workspace-data';
import { vocab } from '@/lib/brand-vocabulary';
import {
  selectCodeExternalAgents,
  sessionExternalAgentMeta,
  useCreateExternalAgentSession,
  useExternalAgents,
  useExternalAgentSessions,
} from '@/lib/external-agents';
import { AddIcon } from '@/lib/icon-vocabulary';
import { queryKeys } from '@/lib/query-keys';
import { cn } from '@/lib/utils';
import { DEFAULT_WORKSPACE_ID, workspaceName } from '@/lib/workspace-labels';
import { returnRouteFromState, workspaceIdFromRoute } from '@/lib/workspace-route-memory';
import { useConnectionSettings } from '@/providers/connection-provider';
import { ph, t } from '@lingui/core/macro';

/**
 * Thin direct view of an installed external coding agent (ACP or A2A).
 * Reuses CLIO's existing shell, sidebar, logo, session routes, model picker,
 * and shared ExternalAgentSettings component rather than duplicating a second shell.
 */
export function CodePage() {
  const location = useLocation();
  const navigate = useNavigate();
  const { settings: connectionSettings } = useConnectionSettings();
  const repository = useRepository();
  const rememberedRoute = returnRouteFromState(location.state, connectionSettings.endpoint);
  const explicitRouteWorkspaceId =
    workspaceIdFromRoute(location.pathname) ?? workspaceIdFromRoute(rememberedRoute) ?? '';
  const routeWorkspaceId = explicitRouteWorkspaceId || DEFAULT_WORKSPACE_ID;

  const sessionDefaultsQuery = useQuery({
    queryKey: queryKeys.key('session-defaults', connectionSettings.endpoint),
    enabled: Boolean(connectionSettings.endpoint),
    queryFn: ({ signal }) => repository.sessionDefaults(signal),
    staleTime: 15_000,
  });

  const workspaceData = useWorkspaceData({
    contextTargetId: '',
    sessionId: '',
    workspaceId: routeWorkspaceId,
    filesViewActive: false,
  });
  const workspaces = useMemo(
    () => workspaceData.workspaces.data ?? [],
    [workspaceData.workspaces.data],
  );
  const activeWorkspaceId =
    (explicitRouteWorkspaceId
      ? workspaces.find((ws) => ws.id === explicitRouteWorkspaceId)?.id
      : undefined) ??
    (workspaces.length === 1 ? workspaces[0]?.id : '') ??
    '';

  const agentsQuery = useExternalAgents();
  const codingAgents = useMemo(
    () => selectCodeExternalAgents(agentsQuery.data),
    [agentsQuery.data],
  );
  const [selectedAgentId, setSelectedAgentId] = useState<string>('');
  const selectedAgent = useMemo(() => {
    if (selectedAgentId) {
      const explicit = codingAgents.find((a) => a.id === selectedAgentId);
      if (explicit) return explicit;
    }
    return codingAgents[0];
  }, [codingAgents, selectedAgentId]);

  const [workspaceId, setWorkspaceId] = useState<string>('');
  const targetWorkspaceId = workspaceId || activeWorkspaceId;
  const workspaceNamesById = useMemo(
    () => new Map(workspaces.map((ws) => [ws.id, workspaceName(ws)])),
    [workspaces],
  );

  const workspaceScopeReady = !workspaceData.workspaces.isPending;
  const externalAgentSessionsQuery = useExternalAgentSessions(selectedAgent?.id, {
    enabled: workspaceScopeReady,
    workspaceId: targetWorkspaceId || undefined,
    limit: 20,
  });
  const agentSessions = useMemo(
    () => externalAgentSessionsQuery.data ?? [],
    [externalAgentSessionsQuery.data],
  );

  const [selectedSessionId, setSelectedSessionId] = useState<string>('');
  const activeSession = useMemo(() => {
    if (!selectedSessionId) return undefined;
    return agentSessions.find((s) => s.id === selectedSessionId);
  }, [agentSessions, selectedSessionId]);

  const [title, setTitle] = useState('');
  const [repoPath, setRepoPath] = useState('');
  const [baseBranch, setBaseBranch] = useState('');

  const createSession = useCreateExternalAgentSession();

  const openConversation = (wsId: string, sid: string) => {
    void navigate(`/workspaces/${encodeURIComponent(wsId)}/sessions/${encodeURIComponent(sid)}`);
  };

  const handleStartSession = () => {
    if (!selectedAgent) return;
    if (!selectedAgent.availability.available) {
      toast.error(selectedAgent.availability.message);
      return;
    }
    if (workspaces.length > 0 && !targetWorkspaceId) {
      toast.error(t`Select a workspace before starting a Code session.`);
      return;
    }
    const defaultProviderId =
      sessionDefaultsQuery.data?.provider_id?.trim() ||
      workspaceData.capabilities.data?.active_model?.provider_id?.trim() ||
      undefined;
    const defaultModelId =
      sessionDefaultsQuery.data?.model_id?.trim() ||
      workspaceData.capabilities.data?.active_model?.model_id?.trim() ||
      undefined;
    const hasDefaultPair = Boolean(defaultProviderId && defaultModelId);
    void createSession
      .mutateAsync({
        agentId: selectedAgent.id,
        workspaceId: targetWorkspaceId || undefined,
        title: title.trim() || undefined,
        repoPath: repoPath.trim() || undefined,
        baseBranch: baseBranch.trim() || undefined,
        providerId: hasDefaultPair ? defaultProviderId : undefined,
        modelId: hasDefaultPair ? defaultModelId : undefined,
      })
      .then((created) => {
        setSelectedSessionId(created.session.id);
        setTitle('');
        openConversation(created.session.workspace_id, created.session.id);
      })
      .catch((error: unknown) => {
        toast.error(
          error instanceof Error && error.message
            ? error.message
            : t`Could not start external agent session`,
        );
      });
  };

  const activeSessionMeta = activeSession ? sessionExternalAgentMeta(activeSession.metadata) : null;

  const workbench = activeSession ? (
    <div className="flex h-full min-h-0 flex-col divide-y divide-border overflow-hidden bg-background">
      <div className="min-h-0 flex-1 overflow-y-auto">
        {activeSessionMeta?.worktree_path ? (
          <ExternalAgentDiffPanel sessionId={activeSession.id} />
        ) : (
          <div className="p-4">
            <ExternalAgentSettings
              agentId={selectedAgent?.id}
              sessionId={activeSession.id}
              variant="panel"
            />
          </div>
        )}
      </div>
      {activeSessionMeta?.worktree_path ? (
        <div className="max-h-[45%] overflow-y-auto p-4">
          <ExternalAgentSettings
            agentId={selectedAgent?.id}
            sessionId={activeSession.id}
            variant="panel"
          />
        </div>
      ) : null}
    </div>
  ) : (
    <div className="h-full overflow-y-auto bg-background p-4">
      <ExternalAgentSettings agentId={selectedAgent?.id} variant="panel" />
    </div>
  );

  return (
    <ClioAppShell
      contextBar={
        <div className="flex min-w-0 items-center gap-2 text-ui font-medium text-foreground">
          <Code2Icon aria-hidden="true" className="size-4 shrink-0 text-primary" />
          <span className="truncate">{t`Code`}</span>
          {selectedAgent ? (
            <span className="rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground">
              {selectedAgent.title || selectedAgent.id}
            </span>
          ) : null}
        </div>
      }
      navigation={<RunsNavigation workspaceId={activeWorkspaceId} />}
      statusStrip={null}
      workbench={workbench}
    >
      <div className="mx-auto flex h-full w-full max-w-4xl flex-col gap-6 overflow-y-auto p-6">
        {agentsQuery.isPending ? (
          <StateView kind="loading" title={t`Checking connected coding agents…`} />
        ) : agentsQuery.error ? (
          <StateView
            action={{ label: t`Retry`, onClick: () => void agentsQuery.refetch() }}
            kind="error"
            title={agentsQuery.error.message}
          />
        ) : !selectedAgent ? (
          <StateView
            action={{
              label: t`Open Extensions`,
              onClick: () => void navigate('/settings/plugins'),
            }}
            kind="empty"
            title={t`No external coding agent plugin is installed yet.`}
          />
        ) : (
          <>
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
              <div className="min-w-0">
                <h1 className="font-heading text-lg font-semibold text-foreground">
                  {selectedAgent.title || selectedAgent.id}
                </h1>
                {selectedAgent.description ? (
                  <p className="mt-1 text-sm text-muted-foreground">{selectedAgent.description}</p>
                ) : null}
              </div>
              {codingAgents.length > 1 ? (
                <select
                  aria-label={t`Connected agent`}
                  className="h-8 rounded-md border border-border bg-background px-2 text-xs font-medium text-foreground"
                  onChange={(event) => {
                    setSelectedAgentId(event.currentTarget.value);
                    setSelectedSessionId('');
                  }}
                  value={selectedAgent.id}
                >
                  {codingAgents.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {entry.title || entry.id} ({entry.protocol.toUpperCase()})
                    </option>
                  ))}
                </select>
              ) : null}
            </div>

            {!selectedAgent.availability.available ? (
              <div
                className="flex items-start gap-3 rounded-lg border border-border bg-muted/40 p-4 text-sm"
                role="alert"
              >
                <AlertCircleIcon
                  aria-hidden="true"
                  className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                />
                <div className="min-w-0">
                  <p className="font-medium text-foreground">
                    {selectedAgent.availability.message}
                  </p>
                  {selectedAgent.availability.fix ? (
                    <p className="mt-1 font-mono text-xs text-muted-foreground">
                      {selectedAgent.availability.fix}
                    </p>
                  ) : null}
                </div>
              </div>
            ) : (
              <section className="space-y-3 rounded-lg border border-border p-4">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-medium text-foreground">
                    {t`Start a new Code session`}
                  </h2>
                  <span className="text-xs text-muted-foreground">
                    {t`Uses your ${ph({ agent: vocab.agent })} sign-in and model catalog`}
                  </span>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1 text-xs">
                    <span className="text-muted-foreground">{t`Session title`}</span>
                    <input
                      className="h-8 w-full rounded-md border border-border bg-background px-2.5 text-sm text-foreground"
                      onChange={(event) => setTitle(event.currentTarget.value)}
                      placeholder={t`e.g. Fix parser edge cases`}
                      type="text"
                      value={title}
                    />
                  </label>
                  {workspaces.length > 0 ? (
                    <label className="space-y-1 text-xs">
                      <span className="text-muted-foreground">{t`Workspace`}</span>
                      <select
                        className="h-8 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground"
                        onChange={(event) => {
                          setWorkspaceId(event.currentTarget.value);
                          setSelectedSessionId('');
                        }}
                        value={targetWorkspaceId}
                      >
                        {!targetWorkspaceId ? (
                          <option value="">{t`Select a workspace…`}</option>
                        ) : null}
                        {workspaces.map((ws) => (
                          <option key={ws.id} value={ws.id}>
                            {workspaceName(ws)}
                          </option>
                        ))}
                      </select>
                    </label>
                  ) : null}
                  <label className="space-y-1 text-xs sm:col-span-2">
                    <span className="text-muted-foreground">
                      {t`Repository or folder path (optional — defaults to workspace root)`}
                    </span>
                    <input
                      className="h-8 w-full rounded-md border border-border bg-background px-2.5 font-mono text-xs text-foreground"
                      onChange={(event) => setRepoPath(event.currentTarget.value)}
                      placeholder={t`Leave blank to use workspace root`}
                      type="text"
                      value={repoPath}
                    />
                  </label>
                </div>

                {selectedAgent.workspace_mode === 'worktree' ? (
                  <div className="flex flex-wrap items-center gap-3 pt-1 text-xs">
                    <span className="text-muted-foreground">
                      {t`Changes run in an isolated Git worktree.`}
                    </span>
                    <input
                      aria-label={t`Base branch`}
                      className="h-7 w-44 rounded-md border border-border bg-background px-2 font-mono text-xs text-foreground"
                      onChange={(event) => setBaseBranch(event.currentTarget.value)}
                      placeholder={t`Base branch (current)`}
                      type="text"
                      value={baseBranch}
                    />
                  </div>
                ) : null}

                <div className="flex justify-end pt-1">
                  <Button
                    disabled={createSession.isPending || (workspaces.length > 0 && !targetWorkspaceId)}
                    onClick={handleStartSession}
                    size="sm"
                    type="button"
                  >
                    <AddIcon aria-hidden="true" className="mr-1.5 size-3.5" />
                    {createSession.isPending ? t`Starting…` : t`New Code session`}
                  </Button>
                </div>
              </section>
            )}

            <section className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-medium text-foreground">
                  {t`Recent sessions`} ({agentSessions.length}
                  {externalAgentSessionsQuery.hasNextPage ? '+' : ''})
                </h2>
                {activeSession ? (
                  <button
                    className="text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                    onClick={() => setSelectedSessionId('')}
                    type="button"
                  >
                    {t`Clear selection`}
                  </button>
                ) : null}
              </div>
              {agentSessions.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  {t`No sessions with this agent yet.`}
                </p>
              ) : (
                <>
                  <ul className="divide-y divide-border rounded-lg border border-border">
                    {agentSessions.map((session) => {
                      const meta = sessionExternalAgentMeta(session.metadata);
                      const selected = activeSession?.id === session.id;
                      const sessionWorkspaceLabel =
                        !targetWorkspaceId && workspaces.length > 1
                          ? workspaceNamesById.get(session.workspace_id)
                          : undefined;
                      return (
                        <li
                          className={cn(
                            'flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm transition-colors',
                            selected ? 'bg-muted/60' : 'hover:bg-muted/30',
                          )}
                          key={session.id}
                        >
                          <button
                            className="min-w-0 flex-1 text-left"
                            onClick={() =>
                              setSelectedSessionId(selected ? '' : session.id)
                            }
                            type="button"
                          >
                            <div className="truncate font-medium text-foreground">
                              {session.title || session.id}
                            </div>
                            {meta?.branch || sessionWorkspaceLabel ? (
                              <div className="mt-0.5 flex items-center gap-2 font-mono text-xs text-muted-foreground">
                                {meta?.branch ? (
                                  <span className="flex min-w-0 items-center gap-1">
                                    <GitBranchIcon aria-hidden="true" className="size-3 shrink-0" />
                                    <span className="truncate">{meta.branch}</span>
                                  </span>
                                ) : null}
                                {sessionWorkspaceLabel ? (
                                  <span className="truncate font-sans text-[11px] text-muted-foreground">
                                    {sessionWorkspaceLabel}
                                  </span>
                                ) : null}
                              </div>
                            ) : null}
                          </button>
                          <Button
                            onClick={() => openConversation(session.workspace_id, session.id)}
                            size="sm"
                            type="button"
                            variant="outline"
                          >
                            <span>{t`Open`}</span>
                            <ArrowUpRightIcon aria-hidden="true" className="ml-1 size-3.5" />
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                  {externalAgentSessionsQuery.hasNextPage ? (
                    <div className="flex justify-center pt-1">
                      <Button
                        disabled={externalAgentSessionsQuery.isFetchingNextPage}
                        onClick={() => void externalAgentSessionsQuery.fetchNextPage()}
                        size="sm"
                        type="button"
                        variant="outline"
                      >
                        {externalAgentSessionsQuery.isFetchingNextPage
                          ? t`Loading…`
                          : t`Load more`}
                      </Button>
                    </div>
                  ) : null}
                </>
              )}
            </section>
          </>
        )}
      </div>
    </ClioAppShell>
  );
}
