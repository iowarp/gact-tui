import { useMemo, useState } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';
import type {
  CodeDeleteOptions,
  CodeEngineCatalog,
  CodeSessionRecord,
  PendingInteractionProjection,
} from '@clio/core/v3';
import { useQueryClient } from '@tanstack/react-query';
import { Sidebar, useSidebar } from '@/components/ui/sidebar';
import { Skeleton } from '@/components/ui/skeleton';
import { IconButton } from '@/components/clio/primitives/icon-button';
import { ItemRowTrigger } from '@/components/clio/primitives/item-row';
import { ListRow } from '@/components/clio/primitives/list-row';
import { StatusIndicator } from '@/components/clio/primitives/status-indicator';
import { useConnectionSettings } from '@/providers/connection-provider';
import { DeleteIcon } from '@/lib/icon-vocabulary';
import type { CreateCodeSessionInput } from '@/lib/code-api';
import { queryKeys } from '@/lib/query-keys';
import { useShortcut } from '@/lib/shortcuts/hooks';
import { useMenuAction } from '@/tauri/menu-actions';
import { t } from '@lingui/core/macro';
import { repositoryName } from '../code-child-facts';
import { NavigationHeader } from '../navigation-header';
import { ClioRelativeTime } from '../relative-time';
import { CodeNewThread } from './code-new-thread';
import { CodeScheduledRuns } from './code-scheduled-runs';
import { terminalLease } from './code-interactive';
import { CodeTerminalStatus } from './code-terminal-status';
import { CodeThreadDelete } from './code-thread-delete';
import { NEW_THREAD_PARAM } from './code-engine';
import { CodeThreadIcon, FolderGit2Icon } from './icons';

export interface CodeSidebarProps {
  engineCatalog: CodeEngineCatalog;
  byRepo: Readonly<Record<string, CodeSessionRecord[]>>;
  activeSessionId: string | null;
  needsResponse: boolean;
  loading: boolean;
  onSelectSession: (sessionId: string) => void;
  onCreateSession: (input: CreateCodeSessionInput) => Promise<CodeSessionRecord>;
  onDeleteSession: (sessionId: string, opts: CodeDeleteOptions) => Promise<void>;
  onRefresh: () => Promise<void>;
}

function threadStatus(status: string, waiting: boolean) {
  if (waiting) return <StatusIndicator label={t`Needs you`} tone="waiting" />;
  if (status === 'running') return <StatusIndicator label={t`Running`} tone="running" />;
  if (status === 'failed' || status === 'error')
    return <StatusIndicator label={t`Failed`} tone="error" />;
  if (status === 'interrupted') return <StatusIndicator label={t`Interrupted`} tone="stopped" />;
  if (status === 'cancelled' || status === 'stopped')
    return <StatusIndicator label={t`Stopped`} tone="stopped" />;
}

function revealThread(row: HTMLLIElement | null) {
  row?.scrollIntoView({ block: 'nearest' });
}

export function CodeSidebar(props: CodeSidebarProps) {
  const { byRepo, activeSessionId } = props;
  const { settings } = useConnectionSettings();
  const client = useQueryClient();
  const { state } = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const creating = searchParams.has(NEW_THREAD_PARAM);
  const { setOpenMobile } = useSidebar();
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const repos = useMemo(
    () => Object.entries(byRepo).sort(([a], [b]) => a.localeCompare(b)),
    [byRepo],
  );
  const threads = useMemo(() => repos.flatMap(([, items]) => items), [repos]);
  const knownIds = useMemo(() => new Set(threads.map((s) => s.id)), [threads]);
  const setCreating = (open: boolean) => {
    setOpenMobile(false);
    const next = new URLSearchParams(searchParams);
    if (open) next.set(NEW_THREAD_PARAM, '1');
    else next.delete(NEW_THREAD_PARAM);
    setSearchParams(next, { replace: true, state });
  };
  const openNew = () => setCreating(true);
  const select = (sid: string) => {
    setOpenMobile(false);
    props.onSelectSession(sid);
  };
  const step = (offset: number) => {
    const index = threads.findIndex((s) => s.id === activeSessionId);
    const next = index === -1 ? threads.at(offset === -1 ? -1 : 0) : threads[index + offset];
    if (next) select(next.id);
  };
  const stepOptions = { enabled: !creating && threads.length > 1, allowInTextField: true };
  useMenuAction('new-session', openNew);
  useShortcut('new-conversation-browser', openNew, { allowInTextField: true });
  useShortcut('previous-conversation', () => step(-1), stepOptions);
  useShortcut('next-conversation', () => step(1), stepOptions);

  function threadRow({ id, title, status, metadata, updated_at }: CodeSessionRecord) {
    const selected = id === activeSessionId;
    const waiting = selected
      ? props.needsResponse
      : client
          .getQueryData<PendingInteractionProjection>(
            queryKeys.pendingInteractions(settings.endpoint, id),
          )
          ?.interactions.some((item) => item.owner_session_id === id && item.status === 'pending');
    const leased = Boolean(terminalLease(metadata?.code));
    const indicator = leased ? <CodeTerminalStatus /> : threadStatus(status, Boolean(waiting));
    const branch = metadata?.code?.branch;
    const deleting = !leased && confirmDelete === id;
    return (
      <li key={id} ref={selected ? revealThread : undefined}>
        <ListRow
          actions={
            <IconButton
              aria-expanded={deleting}
              className="pointer-coarse:size-8"
              disabled={leased}
              icon={<DeleteIcon />}
              label={t`Delete code thread`}
              onClick={() => setConfirmDelete(deleting ? null : id)}
              size="sm"
            />
          }
          actionsOverlay
          actionsWidth={32}
          className="min-h-12 gap-2 py-1.5 text-ui data-selected:bg-action/10 data-selected:shadow-[inset_2px_0_var(--action)]"
          description={
            (branch || indicator) && (
              <>
                {indicator}
                <span className="truncate font-mono" data-hint={branch}>
                  {branch}
                </span>
              </>
            )
          }
          descriptionClassName="mt-0.5 flex items-center gap-2 [&>[data-slot=status-indicator]]:shrink-0"
          icon={<CodeThreadIcon engineId={metadata?.code?.engine_id} />}
          layout="stacked"
          meta={indicator ? null : <ClioRelativeTime compact timestamp={updated_at} />}
          selected={selected}
          title={
            <ItemRowTrigger
              aria-current={selected ? 'page' : undefined}
              className="block w-full after:rounded-[6px] focus-visible:after:ring-2 focus-visible:after:ring-ring aria-[current=page]:font-semibold"
              data-hint={title}
              onClick={() => select(id)}
            >
              {title || t`Untitled code thread`}
            </ItemRowTrigger>
          }
        />
        {deleting && (
          <CodeThreadDelete
            onCancel={() => setConfirmDelete(null)}
            onDelete={async (opts) => {
              await props.onDeleteSession(id, opts);
              setConfirmDelete(null);
            }}
          />
        )}
      </li>
    );
  }

  return (
    <>
      <Sidebar collapsible="icon" contained>
        <nav
          aria-label={t`Code repositories and threads`}
          className="flex h-full min-w-0 flex-1 flex-col text-sidebar-foreground [&_[data-sidebar=menu-button]]:pointer-coarse:min-h-10"
          data-code-surface=""
        >
          <NavigationHeader onNewSession={openNew} surface="code" />
          <div className="flex min-h-0 flex-1 flex-col border-t group-data-[collapsible=icon]:hidden">
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-2 py-3">
              {!repos.length && props.loading ? (
                <div className="space-y-3 px-2" role="status">
                  <span className="sr-only">{t`Loading code threads…`}</span>
                  <Skeleton className="h-4 w-2/3 motion-reduce:animate-none" />
                  <Skeleton className="h-11 motion-reduce:animate-none" />
                  <Skeleton className="h-11 motion-reduce:animate-none" />
                </div>
              ) : null}
              {repos.map(([root, items]) => (
                <section key={root} className="space-y-1.5">
                  <h2
                    className="flex items-center gap-2 px-2 text-ui font-semibold"
                    data-hint={root}
                  >
                    <FolderGit2Icon
                      aria-hidden="true"
                      className="size-4 shrink-0 text-muted-foreground"
                    />
                    <span className="min-w-0 flex-1 truncate">
                      {root ? repositoryName(root) : t`No repository`}
                    </span>
                    <span className="text-meta font-normal text-muted-foreground tabular-nums">
                      {items.length}
                    </span>
                  </h2>
                  <ul className="space-y-0.5">{items.map(threadRow)}</ul>
                </section>
              ))}
            </div>
            <CodeScheduledRuns
              activeSessionId={activeSessionId}
              knownSessionIds={knownIds}
              onNewRun={props.onRefresh}
              onSelectSession={select}
            />
          </div>
        </nav>
      </Sidebar>
      {creating ? (
        <CodeNewThread
          key={settings.endpoint}
          defaultRepo={threads.find((s) => s.id === activeSessionId)?.metadata?.code?.repo_root}
          engineCatalog={props.engineCatalog}
          onClose={() => setCreating(false)}
          onCreate={props.onCreateSession}
          onSelect={select}
        />
      ) : null}
    </>
  );
}
