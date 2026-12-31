import { queryKeys } from '@/lib/query-keys';
import { SETTINGS_COLUMN } from '@/lib/settings-fold';
import { cn } from '@clio/view-kit/react/cn';
import { OPERATIONS_POLL_MS } from '@/lib/runtime-limits';
import type { ServiceIntegrationHealth } from '@clio/core/v3';
import { useQuery } from '@tanstack/react-query';
import { ChevronDownIcon, HeartPulseIcon } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@clio/view-kit/react/collapsible';
import { useRepository } from '@/hooks/use-repository';
import { useConnectionSettings } from '@/providers/connection-provider';
import { DetailPane, ListDetailLayout } from './primitives/detail-pane';
import { ItemList, ItemRow } from './primitives/item-row';
import { StateView } from '@clio/view-kit/react/state-view';
import { StatusIndicator } from '@clio/view-kit/react/status-indicator';
import { rowArrowKeyDown } from '@/lib/row-arrow-keys';
import { SettingsLoadError, UnofferedParts } from './settings-health-load-error';
import { notOffered } from './settings-health-reason';
import { HooksGroup, MetricsGroup, StorageGroup } from './settings-health-views';
import { SettingsGroupLabel } from './settings-row';
import { SettingsSectionHeading } from './settings-section-heading';
import { integrationTitle, statusOf, statusValue } from './settings-health-labels';
import { healthNextAction, healthSummary } from '@/lib/health-messages';
import {
  preparationNotStartedCopy,
  preparationRetryable,
  preparationStalled,
  preparationStatus,
} from '@/lib/managed-packages-preparation';
import { useHealthWhilePreparing } from '@/hooks/use-document-preparation';
import { ManagedPackagesRetry } from './managed-packages-repair';
import { PreparationProgress, PreparationProgressLine } from './managed-packages-progress';
import { t, ph } from '@lingui/core/macro';

/** The row's sentence and next step in the interface language, by the server's message keys. */
function integrationCopy(integration: ServiceIntegrationHealth) {
  const notStarted = preparationNotStartedCopy(integration);
  if (notStarted) return notStarted;
  const stalled = preparationStalled(integration);
  return {
    summary:
      stalled?.summary ??
      healthSummary(integration) ??
      integration.detail ??
      t`No detail reported.`,
    nextAction: healthNextAction(integration) ?? stalled?.nextAction,
  };
}

/** One integration's summary, what to do next and the reported technical details. */
function IntegrationDetail({
  integration,
  onClose,
}: {
  integration: ServiceIntegrationHealth;
  onClose: () => void;
}) {
  const copy = integrationCopy(integration);
  const status = preparationStatus(integration) ?? statusOf(integration.status);
  const preparing = status.tone === 'running';
  const retry = preparationRetryable(integration);
  useHealthWhilePreparing(preparing);
  // A failed preparation reads its plain sentence; the service's own report (its cause and
  // the command behind Retry) stays technical.
  const report = preparationStalled(integration) ? integration.summary : undefined;
  const hasTechnicalDetails = Boolean(report || integration.detail || integration.endpoint);
  const next = copy.nextAction;
  return (
    <DetailPane
      icon={<HeartPulseIcon />}
      onClose={onClose}
      title={integrationTitle(integration.name)}
    >
      <div className="grid gap-3 pt-1 leading-5">
        <StatusIndicator label={status.label} tone={status.tone} />
        {preparing ? (
          <PreparationProgress integration={integration} withProgress />
        ) : (
          <p className="text-muted-foreground">{copy.summary}</p>
        )}
        {next ? (
          <div>
            <SettingsGroupLabel className="mt-0">{t`What to do next`}</SettingsGroupLabel>
            <p>{next}</p>
          </div>
        ) : null}
        {retry ? <ManagedPackagesRetry /> : null}
        {hasTechnicalDetails ? (
          <Collapsible>
            <CollapsibleTrigger asChild>
              <Button className="group -ml-2" size="sm" variant="ghost">
                {t`Technical details`}
                <ChevronDownIcon
                  aria-hidden="true"
                  className="motion-safe:transition-transform group-data-[state=open]:rotate-180"
                />
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent className="mt-1 grid gap-1.5 border-l border-border pl-3 text-xs text-muted-foreground">
              {report && report !== integration.detail ? (
                <p className="whitespace-pre-wrap break-words">{report}</p>
              ) : null}
              {integration.detail ? (
                <p className="whitespace-pre-wrap break-words">{integration.detail}</p>
              ) : null}
              {integration.endpoint ? (
                <p className="font-mono break-all">{integration.endpoint}</p>
              ) : null}
            </CollapsibleContent>
          </Collapsible>
        ) : null}
      </div>
    </DetailPane>
  );
}

function IntegrationList({
  integrations,
  openName,
  setOpenName,
}: {
  integrations: readonly ServiceIntegrationHealth[];
  openName?: string;
  setOpenName: (update: (current?: string) => string | undefined) => void;
}) {
  return (
    <>
      {integrations.length ? (
        <ItemList label={t`Integrations`}>
          {integrations.map((integration) => {
            const copy = integrationCopy(integration);
            const status = preparationStatus(integration) ?? statusOf(integration.status);
            const meta = copy.nextAction ?? copy.summary;
            const toggle = () =>
              setOpenName((current) =>
                current === integration.name ? undefined : integration.name,
              );
            return (
              <ItemRow
                aria-expanded={openName === integration.name}
                className="cursor-pointer"
                icon={<HeartPulseIcon />}
                key={integration.name}
                meta={
                  status.tone === 'running' ? (
                    <PreparationProgressLine integration={integration} />
                  ) : meta ? (
                    <span>{meta}</span>
                  ) : undefined
                }
                onClick={toggle}
                onKeyDown={(event) => {
                  if (event.key !== 'Enter' && event.key !== ' ') return;
                  event.preventDefault();
                  toggle();
                }}
                role="button"
                selected={openName === integration.name}
                status={<StatusIndicator label={status.label} tone={status.tone} />}
                statusWidth={140}
                tabIndex={0}
                title={integrationTitle(integration.name)}
                wrapTitle
              />
            );
          })}
        </ItemList>
      ) : (
        <StateView kind="empty" size="row" title={t`No integrations reported`} />
      )}
    </>
  );
}

function QueryState({
  error,
  pending,
  title,
  noun,
  loading,
  retry,
  retrying,
}: {
  error: Error | null;
  pending: boolean;
  title: string;
  noun: string;
  loading: string;
  retry: () => void;
  retrying: boolean;
}) {
  if (error)
    return (
      <SettingsLoadError
        error={error}
        noun={noun}
        onRetry={retry}
        retrying={retrying}
        title={title}
      />
    );
  return pending ? <StateView kind="loading" size="row" title={loading} /> : null;
}

const PARTS = ['health details', 'storage statistics', 'activity metrics', 'hook inspection'];

/** A feature the service does not offer will not appear by polling. */
const pollUnlessNotOffered = (query: { state: { error: Error | null } }) =>
  notOffered(query.state.error) ? false : OPERATIONS_POLL_MS;

/** Health, storage, metrics and hooks of the connected service as groups on one flat page. */
export function SystemSettings() {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const [openName, setOpenName] = useState<string>();
  const health = useQuery({
    queryKey: queryKeys.key('service-health', settings.endpoint),
    queryFn: ({ signal }) => repository.serviceHealth(signal),
    refetchInterval: pollUnlessNotOffered,
  });
  const metrics = useQuery({
    queryKey: queryKeys.key('runtime-metrics', settings.endpoint),
    queryFn: ({ signal }) => repository.runtimeMetrics(signal),
    refetchInterval: pollUnlessNotOffered,
  });
  const memory = useQuery({
    queryKey: queryKeys.key('memory-statistics', settings.endpoint),
    queryFn: ({ signal }) => repository.memoryStatistics(signal),
    refetchInterval: pollUnlessNotOffered,
  });
  const hooks = useQuery({
    queryKey: queryKeys.key('hook-inspection', settings.endpoint),
    queryFn: ({ signal }) => repository.hooks(signal),
    refetchInterval: pollUnlessNotOffered,
  });
  const integrations = health.data?.integrations ?? [];
  const open = integrations.find((integration) => integration.name === openName);
  const ready = integrations.filter((row) => statusValue(row.status) === 'healthy').length;
  // One list-width column, so the rows, counts and integrations share the ItemList edge.
  const list = (
    <UnofferedParts order={PARTS}>
      <div className={cn('@container min-w-0', !open && SETTINGS_COLUMN)}>
        {notOffered(health.error) ? null : (
          <SettingsGroupLabel
            className="mt-2"
            actions={
              integrations.length ? (
                <span className="tabular-nums">
                  {t`${ready} of ${ph({ total: integrations.length })} ready`}
                </span>
              ) : undefined
            }
            info={t`Each service the agent depends on. Open one for what to do next.`}
          >
            {t`Integrations`}
          </SettingsGroupLabel>
        )}
        {health.data ? (
          <IntegrationList
            integrations={integrations}
            openName={openName}
            setOpenName={setOpenName}
          />
        ) : null}
        <QueryState
          error={health.error}
          loading={t`Checking service health…`}
          pending={health.isPending}
          retry={() => void health.refetch()}
          retrying={health.isFetching}
          noun="health details"
          title={t`Health details unavailable.`}
        />
        {notOffered(memory.error) ? null : (
          <SettingsGroupLabel
            info={t`What the agent's memory store holds and how often its cache answers.`}
          >
            {t`Storage`}
          </SettingsGroupLabel>
        )}
        {memory.data ? <StorageGroup memory={memory.data} /> : null}
        <QueryState
          error={memory.error}
          loading={t`Loading memory statistics…`}
          pending={memory.isPending}
          retry={() => void memory.refetch()}
          retrying={memory.isFetching}
          noun="storage statistics"
          title={t`Storage statistics unavailable.`}
        />
        {notOffered(metrics.error) ? null : (
          <SettingsGroupLabel
            info={t`Totals since the agent started.`}
          >{t`Metrics`}</SettingsGroupLabel>
        )}
        {metrics.data ? <MetricsGroup metrics={metrics.data} /> : null}
        <QueryState
          error={metrics.error}
          loading={t`Loading activity…`}
          pending={metrics.isPending}
          retry={() => void metrics.refetch()}
          retrying={metrics.isFetching}
          noun="activity metrics"
          title={t`Activity metrics unavailable.`}
        />
        {notOffered(hooks.error) ? null : (
          <SettingsGroupLabel
            info={t`Automation that runs before or after tools, and what it recently did.`}
          >
            {t`Hooks`}
          </SettingsGroupLabel>
        )}
        {hooks.data ? <HooksGroup hooks={hooks.data} /> : null}
        <QueryState
          error={hooks.error}
          loading={t`Loading hooks…`}
          pending={hooks.isPending}
          retry={() => void hooks.refetch()}
          retrying={hooks.isFetching}
          noun="hook inspection"
          title={t`Hook inspection unavailable.`}
        />
      </div>
    </UnofferedParts>
  );
  return (
    <div className="min-w-0" data-row-keys="" onKeyDown={rowArrowKeyDown}>
      <SettingsSectionHeading
        info={t`Review service health, storage, activity and automation hooks. Status comes from your connected service.`}
        title={t`Health`}
      />
      <ListDetailLayout
        detail={
          open ? (
            <IntegrationDetail
              integration={open}
              key={open.name}
              onClose={() => setOpenName(undefined)}
            />
          ) : undefined
        }
        list={list}
      />
    </div>
  );
}
