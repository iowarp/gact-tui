import type { MemoryDocument } from '@clio/core/v3';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  BrainIcon,
  DownloadIcon,
  HistoryIcon,
  InboxIcon,
  SparklesIcon,
  UploadIcon,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Switch } from '@/components/ui/switch';
import { useConnectionActionOrigin } from '@/hooks/use-connection-action-origin';
import { useRepository } from '@/hooks/use-repository';
import { useSessionDirectory } from '@/hooks/use-session-directory';
import { memoryQueryKeys } from '@/lib/memory-cache';
import { queryKeys } from '@/lib/query-keys';
import { preservedSettingsRouteState } from '@/lib/settings-window-route';
import { useShortcut } from '@/lib/shortcuts/hooks';
import { defineShortcuts } from '@/lib/shortcuts/registry';
import { narrowerThan, useElementWidth } from '@/hooks/use-element-width';
import { useSettingsWorkspaceName } from '@/hooks/use-settings-workspace-name';
import { useConnectionSettings } from '@/providers/connection-provider';
import { MemoryCreate } from './memory-create';
import { MemoryCreationLog } from './memory-creation-log';
import {
  MemoryDeleteDialog,
  MemoryDocumentPane,
  type MemoryPaneTab,
} from './memory-document-dialog';
import { memoryErrorText, memoryScopeTitle, saveMemoryArchive } from './memory-document-helpers';
import { MemoryDocuments } from './memory-documents';
import { MemoryImportDialog } from './memory-import-dialog';
import { MemoryInbox } from './memory-inbox';
import { ListDetailLayout } from './primitives/detail-pane';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { SegmentedControl } from '@clio/view-kit/react/segmented-control';
import { StatusIndicator } from '@clio/view-kit/react/status-indicator';
import { SettingsIcon } from '@clio/view-kit/react/icon-vocabulary';
import { rowArrowKeyDown } from '@/lib/row-arrow-keys';
import { RuntimeSettingsPanel } from './settings-runtime';
import { SettingsRow } from './settings-row';
import { SettingsSectionHeading } from './settings-section-heading';
import { ph, t } from '@lingui/core/macro';

const TABS = ['settings', 'memories', 'review', 'create', 'log'] as const;
type Tab = (typeof TABS)[number];

const IMPORT_SHORTCUT = 'memory-import';
const SEARCH_SHORTCUT = 'memory-search';

/** Whether a workspace also reads account memory; one switch on the Memories tab. */
function AccountMemoryRow({
  workspaceId,
  workspaceName,
}: {
  workspaceId?: string;
  workspaceName: string;
}) {
  const repository = useRepository();
  const { scope, captureOrigin, isOriginConnection } = useConnectionActionOrigin();
  const client = useQueryClient();
  const key = memoryQueryKeys.workspaceSettings(scope, workspaceId);
  // Without a workspace yet (the list is still loading) the row waits in "Loading".
  const setting = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => repository.workspaceMemory(workspaceId!, signal),
    enabled: Boolean(workspaceId),
  });
  const update = useMutation({
    mutationFn: ({ next, workspaceId: targetWorkspaceId }: { next: boolean; workspaceId: string }) =>
      repository.setWorkspaceMemory(targetWorkspaceId, next),
    onMutate: () => captureOrigin(),
    onSuccess: (result, { workspaceId: targetWorkspaceId }, origin) => {
      client.setQueryData(
        memoryQueryKeys.workspaceSettings(origin?.scope ?? scope, targetWorkspaceId),
        result,
      );
    },
    onError: (error, _variables, origin) => {
      if (isOriginConnection(origin)) toast.error(memoryErrorText(error));
    },
  });
  const pendingForWorkspace = update.isPending && update.variables?.workspaceId === workspaceId;
  const checked = pendingForWorkspace
    ? Boolean(update.variables?.next)
    : (setting.data?.use_account_memory ?? false);
  return (
    <SettingsRow
      htmlFor="memory-use-account"
      info={t`Facts about you that every workspace can use. This switch applies to ${workspaceName}.`}
      fullWidth
      inlineControl
      note={
        setting.error
          ? t`Could not read this setting. ${ph({ error: memoryErrorText(setting.error) })}`
          : undefined
      }
      title={t`Use account memory`}
    >
      {setting.isPending ? (
        // Never show "off" for a setting that hasn't been read yet.
        <StatusIndicator label={t`Loading`} tone="running" />
      ) : (
        <Switch
          checked={checked}
          disabled={Boolean(setting.error) || pendingForWorkspace}
          id="memory-use-account"
          onCheckedChange={(next) => {
            if (workspaceId) update.mutate({ next, workspaceId });
          }}
        />
      )}
    </SettingsRow>
  );
}

/** Long-term memory: what the agent keeps, what waits for review, import and export. */
export function MemorySettings({ workspaceId }: { workspaceId?: string } = {}) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const { scope, captureOrigin, isOriginConnection } = useConnectionActionOrigin();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const routeState = preservedSettingsRouteState(location, settings);
  const rootRef = useRef<HTMLDivElement>(null);
  const [toolbar, toolbarWidth] = useElementWidth<HTMLDivElement>();
  const [actions, actionsWidth] = useElementWidth<HTMLSpanElement>();
  // The views fold to named icons once their names and the actions no longer fit
  // on one line. An unfolded copy measures that, in every language and size.
  const [viewsProbe, viewsWidth] = useElementWidth<HTMLDivElement>();
  const foldViews = narrowerThan(toolbarWidth, viewsWidth);
  // Narrower still than the folded strip at its smallest (the current name's longest
  // word), every view is a named icon.
  const [foldedProbe, foldedWidth] = useElementWidth<HTMLDivElement>();
  const iconViews = narrowerThan(toolbarWidth, foldedWidth);
  const searchRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);
  const [paneTab, setPaneTab] = useState<MemoryPaneTab>('facts');
  const [deleting, setDeleting] = useState<MemoryDocument>();
  const opened = params.get('doc') ?? '';
  const explicitView = params.get('view');
  const tab: Tab =
    explicitView && (TABS as readonly string[]).includes(explicitView)
      ? (explicitView as Tab)
      : opened
        ? 'memories'
        : 'settings';
  const setTab = useCallback(
    (value: Tab) =>
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          if (value === 'settings' && !current.get('doc')) next.delete('view');
          else next.set('view', value);
          return next;
        },
        { state: routeState },
      ),
    [routeState, setParams],
  );
  const open = (name: string, view?: Tab, pane: MemoryPaneTab = 'facts') => {
    setPaneTab(pane);
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        const wasImplicitMemories = !current.get('view') && Boolean(current.get('doc'));
        if (name) next.set('doc', name);
        else next.delete('doc');
        next.delete('fact');
        if (view === 'settings' && !name) next.delete('view');
        else if (view) next.set('view', view);
        else if (!name && wasImplicitMemories) next.set('view', 'memories');
        return next;
      },
      { state: routeState },
    );
  };
  const summary = useQuery({
    queryKey: memoryQueryKeys.summary(scope),
    queryFn: ({ signal }) => repository.memorySummary(signal),
    refetchInterval: 15_000,
  });
  const documents = useQuery({
    queryKey: memoryQueryKeys.documentsOverview(scope),
    queryFn: ({ signal }) => repository.memoryDocumentsOverview('all', signal),
  });
  const documentList = documents.data?.documents;
  const promptBudget = documents.data?.prompt_budget ?? null;
  const workspaces = useQuery({
    queryKey: queryKeys.workspaces(settings.endpoint, scope),
    queryFn: ({ signal }) => repository.workspaces(signal),
  });
  const openWorkspace = useSettingsWorkspaceName(workspaceId);
  // Sessions the memory views name, read by id as they are shown (never every session).
  const sessions = useSessionDirectory();
  const exportAll = useMutation({
    mutationFn: () => repository.exportMemory({ scope: 'all' }),
    onMutate: () => captureOrigin(),
    onSuccess: (bytes, _variables, origin) => {
      if (isOriginConnection(origin)) saveMemoryArchive(bytes, 'all');
    },
    onError: (error, _variables, origin) => {
      if (isOriginConnection(origin)) toast.error(memoryErrorText(error));
    },
  });
  useEffect(
    () =>
      defineShortcuts([
        { id: IMPORT_SHORTCUT, name: t`Import memory`, group: 'tab', keys: ['I'] },
        { id: SEARCH_SHORTCUT, name: t`Search memories`, group: 'tab', keys: ['/'] },
      ]),
    [],
  );
  // The window's content pane holds focus when Settings opens on this page.
  const region = {
    get current() {
      return rootRef.current?.closest('[data-window-content]') ?? rootRef.current;
    },
  };
  useShortcut(IMPORT_SHORTCUT, () => setImporting(true), { enabled: !importing, region });
  useShortcut(SEARCH_SHORTCUT, () => searchRef.current?.focus(), {
    enabled: tab === 'memories' && !importing,
    region,
  });
  const sessionHref = (sessionId: string) => {
    const session = sessions.get(sessionId);
    return session ? `/workspaces/${session.workspace_id}/sessions/${session.id}` : undefined;
  };
  const workspaceNames = new Map(
    (workspaces.data ?? []).map((workspace) => [workspace.id, workspace.name]),
  );
  const scopeOf = (name: string) =>
    name.startsWith('user/') ? 'user' : name.split('/').slice(0, 2).join('/');
  const targetLabel = (name: string, description?: string) =>
    `${memoryScopeTitle(scopeOf(name), workspaceNames)}: ${description || name.split('/').at(-1)?.replaceAll('-', ' ')}`;
  // The account-memory switch belongs to a workspace: the open one (known before
  // the workspace list arrives), else the first workspace that keeps memories.
  const candidates = (workspaces.data ?? []).filter((workspace) => workspace.id !== 'ws_global');
  const accountTarget =
    (workspaceId && workspaceId !== 'ws_global'
      ? { id: workspaceId, name: openWorkspace.label }
      : undefined) ??
    candidates.find((workspace) =>
      documentList?.some((document) => document.scope === `project/${workspace.id}`),
    ) ??
    candidates[0];
  const inbox = summary.data?.inbox ?? 0;
  const viewOptions = (folded: boolean) => [
    {
      value: 'settings' as const,
      label: t`Settings`,
      icon: folded ? <SettingsIcon /> : undefined,
    },
    { value: 'memories' as const, label: t`Memories`, icon: folded ? <BrainIcon /> : undefined },
    {
      value: 'review' as const,
      label: t`Under review`,
      icon: folded ? <InboxIcon /> : undefined,
      count: inbox || undefined,
      badge: inbox ? (
        <span
          aria-label={t`${inbox} waiting`}
          className="ml-1.5 inline-grid h-4 min-w-4 place-items-center rounded-full bg-destructive px-1 text-[0.65625rem] leading-none font-semibold text-background tabular-nums"
        >
          {inbox}
        </span>
      ) : undefined,
    },
    {
      value: 'create' as const,
      label: t`Create`,
      icon: folded ? <SparklesIcon /> : undefined,
    },
    { value: 'log' as const, label: t`Creation log`, icon: folded ? <HistoryIcon /> : undefined },
  ];
  const body = {
    settings: (
      <RuntimeSettingsPanel
        description=""
        headingLevel={2}
        insertBefore={
          accountTarget || workspaces.isPending
            ? {
                group: 'Memory',
                content: (
                  <AccountMemoryRow
                    workspaceId={accountTarget?.id}
                    workspaceName={accountTarget?.name ?? openWorkspace.label}
                  />
                ),
              }
            : undefined
        }
        only="Memory"
        title={t`Memory`}
      />
    ),
    memories: (
      <MemoryDocuments
        budget={promptBudget}
        documents={documentList}
        error={documents.error}
        onCreate={() => setTab('create')}
        onDelete={setDeleting}
        onOpen={(name, pane) => open(name, undefined, pane)}
        onOpenSettings={() => setTab('settings')}
        onRetry={() => void documents.refetch()}
        opened={opened}
        pending={documents.isPending}
        ref={searchRef}
        scope={params.get('scope') ?? undefined}
        workspaceNames={workspaceNames}
      />
    ),
    review: (
      <MemoryInbox
        onSessionIds={sessions.request}
        sessionHref={sessionHref}
        targetLabel={(proposal) => targetLabel(proposal.target, proposal.target_label)}
      />
    ),
    create: (
      <MemoryCreate
        onCreated={(name) => open(name, 'memories')}
        onRetryWorkspaces={() => void workspaces.refetch()}
        workspaces={workspaces.data ?? []}
        workspacesError={workspaces.error ? memoryErrorText(workspaces.error) : undefined}
        workspacesLoading={workspaces.isPending}
      />
    ),
    log: (
      <MemoryCreationLog
        onSessionIds={sessions.request}
        sessionHref={sessionHref}
        sessionTitle={(id) => sessions.get(id)?.title || t`Conversation not loaded`}
        targetLabel={(name) => targetLabel(name)}
      />
    ),
  }[tab];
  return (
    <div
      className="grid min-w-0 grid-cols-[minmax(0,1fr)]"
      data-row-keys=""
      onKeyDown={rowArrowKeyDown}
      ref={rootRef}
    >
      <SettingsSectionHeading
        info={t`Saved facts and preferences the agent can use in later conversations.`}
        title={t`Memory and instructions`}
      />
      <div
        className="mb-1.5 flex min-h-[2.125rem] min-w-0 flex-wrap items-center gap-2 gap-y-1.5"
        ref={toolbar}
      >
        <SegmentedControl
          iconOnly={iconViews ? true : foldViews ? 'others' : false}
          label={t`Memory views`}
          onValueChange={setTab}
          options={viewOptions(foldViews)}
          value={tab}
        />
        <div
          aria-hidden="true"
          className="pointer-events-none invisible absolute size-0 overflow-hidden"
          inert
        >
          <div className="flex w-max items-center gap-2" ref={viewsProbe}>
            <SegmentedControl
              label={t`Memory views`}
              onValueChange={setTab}
              options={viewOptions(false)}
              value={tab}
            />
            <span className="shrink-0" style={{ width: actionsWidth }} />
          </div>
          <div className="flex w-min" ref={foldedProbe}>
            <SegmentedControl
              iconOnly="others"
              label={t`Memory views`}
              onValueChange={setTab}
              options={viewOptions(true)}
              value={tab}
            />
          </div>
        </div>
        <span className="ml-auto flex items-center gap-2" ref={actions}>
          {tab === 'review' ? (
            <IconButton
              icon={<UploadIcon />}
              label={t`Import memory`}
              onClick={() => setImporting(true)}
              shortcut={IMPORT_SHORTCUT}
            />
          ) : null}
          <IconButton
            disabled={exportAll.isPending || !documentList?.length}
            icon={<DownloadIcon />}
            label={t`Export all memory`}
            onClick={() => exportAll.mutate()}
          />
        </span>
      </div>
      {summary.data && !summary.data.enabled ? (
        <div className="flex min-w-0 items-center gap-2 py-2 text-menu text-muted-foreground">
          <StatusIndicator label={t`Memory is off`} tone="stopped" />
          <span className="min-w-0 truncate">
            {t`Saved memories are kept. Turn memory on under Settings.`}
          </span>
        </div>
      ) : null}
      <ListDetailLayout
        detail={
          opened ? (
            <MemoryDocumentPane
              highlight={params.get('fact') ?? ''}
              name={opened}
              onClose={() => open('')}
              onDelete={setDeleting}
              onSessionIds={sessions.request}
              onTabChange={setPaneTab}
              scopeLabel={
                opened.startsWith('user/')
                  ? t`Account memory`
                  : t`Workspace memory: ${ph({ scope: memoryScopeTitle(scopeOf(opened), workspaceNames) })}`
              }
              sessionHref={sessionHref}
              tab={paneTab}
            />
          ) : undefined
        }
        list={<div className="@container min-w-0">{body}</div>}
      />
      <MemoryDeleteDialog
        document={deleting}
        onDeleted={(name) => (name === opened ? open('') : undefined)}
        onOpenChange={(next) => (next ? undefined : setDeleting(undefined))}
      />
      <MemoryImportDialog
        onOpenChange={setImporting}
        onRetryWorkspaces={() => void workspaces.refetch()}
        onStarted={() => setTab('log')}
        open={importing}
        workspaces={workspaces.data ?? []}
        workspacesError={workspaces.error ? memoryErrorText(workspaces.error) : undefined}
        workspacesLoading={workspaces.isPending}
      />
    </div>
  );
}
