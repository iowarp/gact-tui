import type {
  CodeEngineStatus,
  CodeSessionRecord,
  ContextSnapshot,
  WorkspaceReference,
} from '@clio/core/v3';
import { CodeSurfaceIcon, GitBranchIcon, MessageSquareIcon } from '@/components/clio/code/icons';
import { useMutation } from '@tanstack/react-query';
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { ClioAppShell } from '@/components/clio/app-shell';
import { ClioConversation } from '@/components/clio/conversation';
import { CodeArchives } from '@/components/clio/code/code-archives';
import type { EngineHooks } from '@/components/clio/code/code-conversation-adapter';
import {
  NEW_THREAD_PARAM,
  storedEngineState,
  threadEngine,
} from '@/components/clio/code/code-engine';
import { repositoryName } from '@/components/clio/code-child-facts';
import {
  terminalLease,
  useTerminalConflict,
  useTerminalLease,
} from '@/components/clio/code/code-interactive';
import { CodeSidebar } from '@/components/clio/code/code-sidebar';
import { withCodeTabStorage } from '@/components/clio/code/code-tab-storage';
import { CodeTerminalStatus } from '@/components/clio/code/code-terminal-status';
import { CodeThreadComposer } from '@/components/clio/code/code-thread-composer';
import { contextUsedSummary } from '@/components/clio/context-composition-model';
import { ContextCompositionBar, SessionContextSummary } from '@/components/clio/context-usage';
import { IconButton } from '@/components/clio/primitives/icon-button';
import { StateView } from '@/components/clio/primitives/state-view';
import { ClioSessionContextBar } from '@/components/clio/session-context-bar';
import { codeSessionPath, sessionPath } from '@/components/clio/session-path';
import { DetailsSection, TechnicalDetailsFacts } from '@/components/clio/tool-technical-details';
import { codeWorkbenchId } from '@/components/clio/workbench-shared';
import {
  OPEN_TERMINAL_EVENT,
  useWorkspaceCanvasControl,
  useWorkspaceCanvasVisibility,
  WorkspaceCanvasControlContext,
} from '@/components/clio/workspace-canvas-visibility-context';
import { WorkspaceSessionProviders } from '@/components/clio/workspace-session-providers';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useCodeSessionStream } from '@/hooks/use-code-session-stream';
import { useCodeSessions } from '@/hooks/use-code-sessions';
import { useMessageMarks } from '@/hooks/use-message-marks';
import { useWorkbenchNavigation } from '@/hooks/use-workbench-navigation';
import { useWorkspaceFiles } from '@/hooks/use-workspace-files';
import { useWorkspaceNavigationActions } from '@/hooks/use-workspace-navigation-actions';
import { useWorkspaceResourceLookup } from '@/hooks/use-workspace-resource-map';
import { lazyExport } from '@/lib/lazy-export';
import { useShortcut } from '@/lib/shortcuts/hooks';
import { useConnectionSettings } from '@/providers/connection-provider';
import { ph, t } from '@lingui/core/macro';

const NONE: readonly never[] = [];
const EMPTY = {};
const noopAsync = async () => undefined;
const ClioWorkbench = lazyExport(
  () => import('@/components/clio/workbench'),
  'ClioWorkbench',
  <Skeleton className="h-full w-full rounded-none motion-reduce:animate-none" />,
);

/** The Code surface: a Code thread rendered through the Agent conversation view itself. */
export function CodePage() {
  const { sessionId } = useParams<{ sessionId?: string }>();
  const navigate = useNavigate();
  const { search, state } = useLocation();
  const { endpoint } = useConnectionSettings().settings;
  const cs = useCodeSessions();
  const [composerHeight, setComposerHeight] = useState(0);

  const memoryKey = `clio.code.last-thread:${endpoint}`;
  const targetId =
    sessionId ||
    (state?.endpoint === endpoint ? withCodeTabStorage((s) => s.getItem(memoryKey)) : undefined);
  const active =
    cs.sessions.find((s) => s.id === targetId) ?? (sessionId ? null : (cs.sessions[0] ?? null));
  const activeId = active?.id ?? null;
  const scope = activeId ? codeWorkbenchId(activeId) : '';
  const code = active?.metadata?.code;
  const worktree = code?.worktree_path ?? '';
  const workbench = useWorkbenchNavigation({
    allSessions: NONE,
    workspaceId: scope,
    workspacePath: worktree || undefined,
  });
  const { navigationActions } = useWorkspaceNavigationActions(
    active?.workspace_id ?? '',
    activeId ?? '',
  );
  const messageMarks = useMessageMarks(active ?? undefined);

  const [checkedId, setCheckedId] = useState<string>();
  const unlisted = Boolean(sessionId && !active && !cs.loading && !cs.error);
  const refresh = useEffectEvent(cs.refresh);
  useEffect(() => {
    if (unlisted && checkedId !== sessionId) void refresh().finally(() => setCheckedId(sessionId));
  }, [checkedId, sessionId, unlisted]);

  const opening = useRef<string | null>(null);
  useEffect(() => {
    if (sessionId) {
      opening.current = null;
      if (activeId) withCodeTabStorage((s) => s.setItem(memoryKey, activeId));
    } else if (activeId && activeId !== opening.current)
      navigate(`${codeSessionPath(activeId)}${search}`, { replace: true, state });
  }, [activeId, memoryKey, navigate, search, sessionId, state]);

  const stream = useCodeSessionStream(activeId, active?.status === 'running');
  const leased = useTerminalLease(active, stream.retryLoad);
  const { report, reject } = useTerminalConflict();
  const { restore } = stream;
  const restoreCheckpoint = useCallback(
    (...args: Parameters<typeof restore>) => restore(...args).catch(reject),
    [reject, restore],
  );
  const stored = active ? storedEngineState(active) : undefined;
  const engineCommands = stream.engineCommands ?? stored?.commands ?? [];
  const context = stream.context ?? stored?.context;
  const resources = useWorkspaceResourceLookup(
    active?.workspace_id,
    stream.messages.some((m) => m.blocks.some((b) => b.type === 'resource')),
  );
  const { openWorkspaceFile } = workbench;
  const openReference = useCallback(
    (ref: WorkspaceReference) => {
      const path = typeof ref.navigation?.path === 'string' ? ref.navigation.path : ref.id;
      if (path) openWorkspaceFile(path);
    },
    [openWorkspaceFile],
  );
  const handoff = useMutation({
    mutationFn: cs.handoffToAgent,
    networkMode: 'always',
    onSuccess: ({ workspace_id, session_id }) =>
      navigate(sessionPath({ id: session_id, workspace_id })),
    onError: report,
  });
  const needsResponse = stream.pendingInteractions.length > 0;
  const starting = stream.ready && !stream.isRunning && !stream.messages.length;
  const loading = cs.loading || (unlisted && checkedId !== sessionId);
  const retry = { label: t`Retry`, onClick: () => void cs.refresh() };
  const barSession = active && { ...active, title: active.title || t`Code thread`, pinned: false };

  return (
    <WorkspaceSessionProviders
      interactions={stream.interactions}
      onInteractionResponse={stream.respondInteraction}
      sessionId={activeId ?? ''}
      workspaceId={scope}
    >
      <ClioAppShell
        contextBar={
          active && barSession ? (
            <div className="@container/code [&>div]:flex-wrap [&>div]:gap-y-0 [&_h1_button:disabled]:opacity-100">
              <ClioSessionContextBar
                key={`context:${active.id}`}
                actionsPending={stream.isRunning || leased}
                compactDetail={t`The coding engine summarizes its context to free the model's window. The thread keeps every message.`}
                management={{ session: barSession, actions: navigationActions, endpoint }}
                onCompact={
                  engineCommands.some((c) => c.name === 'compact')
                    ? () =>
                        stream.sendPrompt('/compact').catch((error) => {
                          report(error);
                          throw error;
                        })
                    : undefined
                }
                session={barSession}
                trailing={contextControls(active, cs.engineCatalog.engines, stream.hooks, context)}
              />
            </div>
          ) : loading ? (
            <Skeleton className="h-4 w-40 motion-reduce:animate-none" />
          ) : (
            <h1 className="flex items-center gap-2 text-ui font-semibold">
              <CodeSurfaceIcon className="size-4 text-action" />
              {t`Code`}
            </h1>
          )
        }
        navigation={
          <CodeSidebar
            activeSessionId={activeId}
            byRepo={cs.byRepo}
            engineCatalog={cs.engineCatalog}
            loading={cs.loading}
            needsResponse={needsResponse}
            onCreateSession={cs.createSession}
            onDeleteSession={async (sid, opts) => {
              await cs.deleteSession(sid, opts);
              if (sid === activeId) navigate('/code', { replace: true, state });
            }}
            onRefresh={cs.refresh}
            onSelectSession={(sid) => {
              opening.current = sid === sessionId ? null : sid;
              navigate(codeSessionPath(sid), { state, replace: sid === sessionId });
            }}
          />
        }
        statusStrip={null}
        toolbarActions={
          active ? (
            <IconButton
              className="shrink-0"
              disabled={handoff.isPending || stream.isRunning}
              icon={<MessageSquareIcon aria-hidden="true" />}
              label={t`Send to Agent`}
              onClick={() => handoff.mutate(active.id)}
              size="toolbar"
            />
          ) : null
        }
        workbench={
          active ? (
            <CodeWorkbench
              key={active.id}
              sessionId={active.id}
              workbench={workbench}
              worktree={worktree}
            />
          ) : null
        }
        workbenchReveal={workbench.requests}
      >
        <section
          className="relative flex h-full min-h-0 min-w-0 flex-col justify-center bg-background"
          data-code-surface=""
          data-slot="session-transcript"
        >
          {active ? (
            <>
              {cs.error && (
                <StateView
                  action={retry}
                  className="border-b bg-destructive/10 py-2"
                  kind="error"
                  size="row"
                  title={cs.error}
                />
              )}
              {!stream.ready && !stream.loadError ? (
                <CodeLoading />
              ) : starting ? (
                !leased && !needsResponse && <CodeStart repo={code?.repo_root} />
              ) : (
                <div className="min-h-0 flex-1">
                  <ClioConversation
                    key={active.id}
                    artifacts={EMPTY}
                    bottomInset={composerHeight}
                    checkpoints={stream.checkpoints}
                    compactOutline
                    compactions={stream.compactions}
                    error={stream.loadError?.message}
                    interactions={stream.interactions}
                    messages={stream.messages}
                    onInteractionResponse={stream.respondInteraction}
                    onOpenReference={openReference}
                    onReload={stream.retryLoad}
                    onRestoreCheckpoint={restoreCheckpoint}
                    preparation={{
                      activeTurnId: stream.activeTurnId,
                      sessionState: stream.isRunning ? 'running' : 'completed',
                    }}
                    resources={resources}
                    rewindingDisabled={stream.isRunning || leased}
                    sessionId={active.id}
                    subagents={stream.subagents}
                    surfaces={EMPTY}
                    tasks={EMPTY}
                    tools={stream.tools}
                    workspaceId={scope}
                    {...workbench.conversationNavigation}
                    {...messageMarks}
                  />
                </div>
              )}
              <CodeThreadComposer
                key={`composer:${active.id}`}
                centered={starting && !needsResponse}
                engineCommands={engineCommands}
                engines={cs.engineCatalog.engines}
                onHeightChange={setComposerHeight}
                onOpenReference={openReference}
                session={active}
                stream={stream}
                updateConfig={(patch) => cs.updateConfig(active.id, patch).then(() => undefined)}
              />
            </>
          ) : loading && !cs.error ? (
            <CodeLoading composer />
          ) : cs.error || sessionId ? (
            <StateView
              action={
                cs.error
                  ? retry
                  : { label: t`Show all threads`, onClick: () => navigate('/code', { state }) }
              }
              className="flex-1"
              detail={
                cs.error || t`It may have been deleted. Pick another thread or start a new one.`
              }
              kind={cs.error ? 'error' : 'unavailable'}
              size="page"
              title={cs.error ? t`Could not load Code` : t`This code thread does not exist`}
              wrapDetail
            />
          ) : (
            <CodeStart
              onNew={() => navigate(`/code?${NEW_THREAD_PARAM}=1`, { replace: true, state })}
            />
          )}
        </section>
      </ClioAppShell>
    </WorkspaceSessionProviders>
  );
}

function CodeWorkbench({
  sessionId,
  workbench,
  worktree,
}: {
  sessionId: string;
  workbench: ReturnType<typeof useWorkbenchNavigation>;
  worktree: string;
}) {
  const visible = useWorkspaceCanvasVisibility();
  const control = useWorkspaceCanvasControl();
  const [opened, setOpened] = useState(visible);
  if (visible && !opened) setOpened(true);
  const [filesOpen, setFilesOpen] = useState(false);
  const workspaceId = codeWorkbenchId(sessionId);
  const { workbenchFiles } = useWorkspaceFiles(workspaceId, filesOpen, { enabled: opened });

  // Until the strip mounts, hand its first shortcut to the same dispatcher as the phone sheet.
  const [pending, setPending] = useState<number | 'terminal'>();
  function show(position?: number | 'terminal') {
    setPending(position);
    control?.show();
  }
  const terminal = () => show('terminal');
  const cold = { enabled: !opened };
  useShortcut('strip-position', (_, position) => show(position), cold);
  useShortcut('terminal', terminal, cold);
  useShortcut('new-terminal', terminal, cold);
  const onTerminal = useEffectEvent(terminal);
  useEffect(() => {
    if (opened) return;
    window.addEventListener(OPEN_TERMINAL_EVENT, onTerminal);
    return () => window.removeEventListener(OPEN_TERMINAL_EVENT, onTerminal);
  }, [opened]);
  if (!opened) return null;
  const clearPendingStripPosition = () => {
    setPending(undefined);
    control?.clearPendingStripPosition();
  };
  return (
    <WorkspaceCanvasControlContext.Provider
      value={
        control && pending !== undefined
          ? { ...control, pendingStripPosition: pending, clearPendingStripPosition }
          : control
      }
    >
      <ClioWorkbench
        artifacts={NONE}
        diffs={NONE}
        onFilesViewActiveChange={setFilesOpen}
        onOpenSubagent={workbench.openSubagent}
        onOpenTerminal={() => workbench.revealWorkbench({ kind: 'terminal', cwd: worktree })}
        onUndoDiff={noopAsync}
        requests={workbench.requests}
        sessionId={sessionId}
        sessionView={null}
        workspaceId={workspaceId}
        {...workbenchFiles}
      />
    </WorkspaceCanvasControlContext.Provider>
  );
}

function CodeLoading({ composer }: { composer?: boolean }) {
  return (
    <div
      className="mx-auto flex min-h-0 w-full max-w-4xl flex-1 flex-col gap-4 px-(--conversation-gutter) pt-10 pb-3 [&>*]:motion-reduce:animate-none"
      role="status"
    >
      <span className="sr-only">{t`Loading code threads…`}</span>
      <Skeleton className="h-9 w-1/2 self-end" />
      <Skeleton className="h-4 w-4/5" />
      <Skeleton className="h-4 w-3/5" />
      {composer ? <Skeleton className="mt-auto h-24 rounded-xl" /> : null}
    </div>
  );
}

function CodeStart({ repo, onNew }: { repo?: string; onNew?: () => void }) {
  return (
    <div className="mx-auto min-h-0 w-full max-w-4xl overflow-y-auto px-(--conversation-gutter) pb-6">
      <svg
        aria-hidden="true"
        className="mb-5 h-10 w-40 text-action"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        viewBox="0 0 160 40"
      >
        <path className="text-primary" d="M0 32h160" />
        <path d="M20 32C44 32 34 8 58 8H102C126 8 116 32 140 32" />
        <g className="fill-background">
          <circle cx="20" cy="32" r="4.5" />
          <circle cx="58" cy="8" r="4.5" />
          <circle cx="102" cy="8" r="4.5" />
          <circle cx="140" cy="32" r="4.5" />
        </g>
      </svg>
      <h2 className="text-2xl leading-tight font-semibold tracking-tight text-balance [overflow-wrap:anywhere] sm:text-3xl">
        {onNew
          ? t`Start your first code thread`
          : repo
            ? t`What should we change in ${ph({ repo: repositoryName(repo) })}?`
            : t`What should we change?`}
      </h2>
      <p className="mt-2 max-w-[54ch] text-sm leading-relaxed text-pretty text-muted-foreground">
        {onNew
          ? t`Choose a repository and work on a separate branch. Review the changes before bringing them into your checkout.`
          : t`Describe the task, mention a file with @ or type / for commands.`}
      </p>
      {onNew ? (
        <Button className="mt-6 h-10 bg-action px-4 hover:bg-action/90" onClick={onNew}>
          <CodeSurfaceIcon aria-hidden="true" />
          {t`New code thread`}
        </Button>
      ) : null}
    </div>
  );
}

function contextControls(
  session: CodeSessionRecord,
  engines: readonly CodeEngineStatus[],
  hooks?: EngineHooks,
  context?: ContextSnapshot,
) {
  const code = session.metadata?.code;
  const archives = session.metadata?.code_archives;
  const engine = threadEngine(session, engines);
  const facts = Object.entries({
    [t`Engine`]: engine?.name || code?.engine_id,
    [t`Engine binary`]: engine?.resolved_binary,
    [t`Model access`]: code?.auth_mode ?? engine?.auth_mode,
    [t`Model`]: [session.model?.provider_id, session.model?.model_id].filter(Boolean).join('/'),
    [t`Engine session`]: code?.acp_session_id,
    [t`Worktree`]: code?.worktree_path,
    [t`Repository`]: code?.repo_root,
    [t`Branch`]: code?.branch,
    [t`Base branch`]: code?.base_branch,
    [t`Base commit`]: code?.base_commit,
  })
    .filter((f): f is [string, string] => Boolean(f[1]))
    .map(([label, value]) => ({ label, value, mono: true, title: value }));
  const pct =
    context?.used_tokens !== undefined && context.limit_tokens
      ? Math.round((context.used_tokens / context.limit_tokens) * 100)
      : null;
  return (
    <>
      {terminalLease(code) ? <CodeTerminalStatus /> : null}
      {Array.isArray(archives) && archives.length > 0 && <CodeArchives ids={archives} />}
      <Popover>
        <PopoverTrigger asChild>
          <Button
            aria-label={t`Context and engine: ${contextUsedSummary(context)}`}
            data-hint={code?.branch || t`Context`}
            className="h-8 gap-2 rounded-md px-1.5 text-meta font-normal text-muted-foreground tabular-nums hover:bg-hover aria-expanded:bg-hover"
            data-code-context
            type="button"
            variant="ghost"
          >
            <GitBranchIcon aria-hidden="true" className="size-4 text-action" />
            {code?.branch ? (
              <span
                className="hidden max-w-48 truncate font-mono text-meta text-foreground @md/code:block"
                data-code-branch
              >
                {code.branch}
              </span>
            ) : null}
            <span className="hidden flex-col items-center gap-0.5 @xs/code:flex">
              {pct === null ? t`Context` : t`${ph({ percent: pct })}%`}
              <ContextCompositionBar className="w-10" context={context} />
            </span>
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="w-80 max-w-[calc(100vw-1rem)] text-xs"
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            if (e.currentTarget instanceof HTMLElement) e.currentTarget.focus();
          }}
        >
          <SessionContextSummary
            context={context}
            emptyMessage={t`The engine reports its context after its first model call.`}
            sessionId={session.id}
            usage={{
              session_id: session.id,
              input_tokens: session.tokens_input,
              output_tokens: session.tokens_output,
              cost_usd: session.cost_usd ?? undefined,
            }}
          />
          <div className="mt-2 border-t pt-2 [overflow-wrap:anywhere]">
            <TechnicalDetailsFacts items={facts} />
          </div>
          {code?.engine_id || hooks?.length ? (
            <div className="mt-2 border-t pt-2">
              <DetailsSection aside={t`Latest turn`} title={t`Engine events`}>
                {hooks?.length ? (
                  <ol className="max-h-44 space-y-1 overflow-y-auto text-meta">
                    {hooks.toReversed().map((hook, i) => (
                      <li key={i} className="flex items-baseline justify-between gap-2">
                        {'reason' in hook ? (
                          <code className="break-all">{hook.reason}</code>
                        ) : (
                          <>
                            <code>{hook.event}</code>
                            <span className="text-muted-foreground tabular-nums">
                              {t`Step ${hook.step}`} /{' '}
                              {new Date(hook.timestamp).toLocaleTimeString()}
                            </span>
                          </>
                        )}
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="text-meta text-muted-foreground">{t`No engine events recorded.`}</p>
                )}
              </DetailsSection>
            </div>
          ) : null}
        </PopoverContent>
      </Popover>
    </>
  );
}
