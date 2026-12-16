import { useQuery } from '@tanstack/react-query';
import { useEffect, useEffectEvent, useState } from 'react';
import { ChevronDownIcon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useCodeTransport } from '@/hooks/use-code-transport';
import { listCodeSchedules } from '@/lib/code-schedules-api';
import { ScheduleIcon } from '@/lib/icon-vocabulary';
import { queryKeys } from '@/lib/query-keys';
import { OPERATIONS_POLL_MS } from '@/lib/runtime-limits';
import { ph, t } from '@lingui/core/macro';
import { repositoryName } from '../code-child-facts';
import { StatusIndicator } from '../primitives/status-indicator';
import { runLook } from '../run-presentation';
import { MetaGap, ScheduleWords } from '../settings-schedule-fields';
import { formatDateTime, scheduleStatus } from '../settings-schedule-time';

/** Scheduled Code jobs and the threads their recent runs made, newest first. */
export function CodeScheduledRuns(props: {
  activeSessionId: string | null;
  knownSessionIds: ReadonlySet<string>;
  onSelectSession: (sessionId: string) => void;
  onNewRun: () => void;
}) {
  const { activeSessionId, knownSessionIds } = props;
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  const { settings, transport } = useCodeTransport();
  const query = useQuery({
    queryKey: queryKeys.codeSchedules(settings.endpoint),
    queryFn: ({ signal }) => listCodeSchedules(transport, signal),
    staleTime: OPERATIONS_POLL_MS,
    refetchInterval: OPERATIONS_POLL_MS,
  });
  const jobs = query.data?.schedules ?? [];
  const error = query.error?.message ?? null;
  const askRefresh = useEffectEvent(() => {
    if (jobs.some((j) => j.runs.some((r) => !knownSessionIds.has(r.session_id)))) props.onNewRun();
  });
  useEffect(() => {
    if (query.data) askRefresh();
  }, [query.data]);

  if (!jobs.length && !error) return null;
  return (
    <details
      aria-label={t`Scheduled runs`}
      className="group/runs max-h-[45%] shrink-0 overflow-y-auto border-t"
      open
    >
      <summary className="sticky top-0 z-10 flex min-h-10 cursor-pointer items-center gap-2 bg-sidebar px-4 text-ui font-semibold text-muted-foreground hover:text-foreground">
        <ScheduleIcon aria-hidden="true" className="size-3.5 shrink-0" />
        <span className="flex-1 text-foreground">{t`Scheduled runs`}</span>
        <span className="text-meta font-normal tabular-nums">{jobs.length}</span>
        <ChevronDownIcon
          aria-hidden="true"
          className="size-3.5 -rotate-90 group-open/runs:rotate-0"
        />
      </summary>
      <div className="min-h-0 overflow-y-auto px-2 pb-2">
        {error ? (
          <p className="px-1.5 py-1 text-xs text-destructive">
            {t`Scheduled runs could not be read: ${ph({ error })}`}
          </p>
        ) : null}
        <ul className="flex flex-col gap-2">
          {jobs.map((job) => {
            const { detail, label, tone } = scheduleStatus(job, 'idle');
            const next = job.next_fire_at || job.run_at;
            const runs = expanded[job.id] ? job.runs : job.runs.slice(0, 1);
            return (
              <li key={job.id} className="flex flex-col gap-0.5">
                <div className="flex flex-col gap-1 px-2 pb-1 text-ui">
                  <span
                    className="line-clamp-2 font-medium text-foreground wrap-anywhere"
                    data-hint={job.question}
                  >
                    {job.question.trim() || t`Untitled job`}
                  </span>
                  <span className="truncate text-meta text-muted-foreground">
                    <span data-hint={job.code.repo_path}>{repositoryName(job.code.repo_path)}</span>
                    <MetaGap />
                    <ScheduleWords schedule={job} />
                  </span>
                  <span className="flex flex-wrap items-center gap-x-2 text-meta text-muted-foreground">
                    <StatusIndicator hoverName={detail || label} label={label} tone={tone} />
                    {job.enabled && next ? (
                      <span className="truncate">{t`Next ${ph({ time: formatDateTime(next, job.timezone, true) })}`}</span>
                    ) : null}
                  </span>
                </div>
                {runs.length ? (
                  <ul className="flex flex-col gap-0.5">
                    {runs.map(({ state, outcome, session_id, started_at }) => {
                      const settled =
                        outcome === 'succeeded'
                          ? 'completed'
                          : outcome === 'cancelled'
                            ? 'cancelled'
                            : 'failed';
                      const look = runLook({
                        state: state === 'running' || state === 'interrupted' ? state : settled,
                      });
                      return (
                        <li key={session_id}>
                          <Button
                            aria-current={session_id === activeSessionId ? 'page' : undefined}
                            className="h-8 w-full justify-between px-2 text-meta font-normal aria-[current=page]:bg-accent pointer-coarse:h-10"
                            data-hint={t`Open the thread this run made`}
                            onClick={() => props.onSelectSession(session_id)}
                            type="button"
                            variant="ghost"
                          >
                            <StatusIndicator label={look.word} tone={look.tone} />
                            {started_at && (
                              <span className="truncate text-faint tabular-nums">
                                {formatDateTime(started_at, job.timezone, true)}
                              </span>
                            )}
                          </Button>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="px-1.5 text-[11px] text-muted-foreground">{t`No runs yet`}</p>
                )}
                {job.runs.length > 1 && (
                  <Button
                    aria-expanded={Boolean(expanded[job.id])}
                    className="self-start px-2 text-meta text-muted-foreground pointer-coarse:h-11"
                    onClick={() => setExpanded((prev) => ({ ...prev, [job.id]: !prev[job.id] }))}
                    size="sm"
                    variant="ghost"
                  >
                    {expanded[job.id] ? t`Hide earlier runs` : t`Show earlier runs`}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </details>
  );
}
