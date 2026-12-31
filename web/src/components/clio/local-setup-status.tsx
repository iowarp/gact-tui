import { useQuery } from '@tanstack/react-query';
import { TriangleAlertIcon } from 'lucide-react';
import { useContext, useState, type ReactNode } from 'react';
import type { ServiceHealth } from '@clio/core/v3';
import { Button } from '@clio/view-kit/react/button';
import {
  Popover,
  PopoverContent,
  PopoverHeader,
  PopoverTitle,
  PopoverTrigger,
} from '@clio/view-kit/react/popover';
import { Progress } from '@clio/view-kit/react/progress';
import { useSidebar } from '@/components/ui/sidebar';
import { useRepository } from '@/hooks/use-repository';
import { vocab } from '@/lib/brand-vocabulary';
import { STARTUP_STEP_OF, type DesktopBootStage } from '@/lib/desktop-boot-stage';
import { LocalStartupContext, type LocalStartup } from '@/lib/local-startup-context';
import { MANAGED_PACKAGES, preparationFromHealth } from '@/lib/managed-packages-preparation';
import { queryKeys } from '@/lib/query-keys';
import { QUERY_RESULT_FIELDS } from '@/lib/query-notify';
import { describeInstallProgress } from '@/lib/runtime-install-progress';
import { inTauri } from '@/lib/transport/tauri-runtime';
import { cn } from '@clio/view-kit/react/cn';
import { useConnectionSettings } from '@/providers/connection-provider';
import { LocalStartupSteps } from './local-startup-steps';
import { useStepClock } from './use-step-clock';
import { PreparationProgress, PreparationProgressLine } from './managed-packages-progress';
import { NamedTooltip } from '@clio/view-kit/react/icon-button';
import { ProgressRing, RingSpinner } from '@clio/view-kit/react/ring-spinner';
import { useStartupLog } from './use-startup-log';
import { t, ph } from '@lingui/core/macro';

const STAGE_DETAIL: Record<DesktopBootStage, string> = {
  checking_existing: t`Looking for a local ${ph({ agent: vocab.agent })} service`,
  installing_runtime: t`Preparing ${ph({ agent: vocab.agent })} for first use`,
  starting_service: t`Loading the bundled scientific workspace`,
  opening_workspace: t`Restoring your local workspace`,
};

/** How often health is read again while the service still sets something up. Unit: ms. */
const SETUP_POLL_MS = 2_000;

/**
 * The left bar's setup item: one quiet row above the profile while the desktop's own
 * service starts, or while the service still installs its tools and agents in the
 * background. A click opens the steps. It leaves once everything is ready.
 */
export function LocalSetupStatus() {
  const startup = useContext(LocalStartupContext);
  return startup ? <StartupItem startup={startup} /> : <BackgroundSetupItem />;
}

function StartupItem({ startup }: { startup: LocalStartup }) {
  const { failure, install, stage } = startup;
  const [open, setOpen] = useState(false);
  const current = STARTUP_STEP_OF[stage];
  const timing = useStepClock(current, !failure);
  const log = useStartupLog(inTauri() && open, !failure);
  const installing = !failure && stage === 'installing_runtime' && install !== undefined;
  const progress = installing ? describeInstallProgress(install, timing.now) : undefined;
  const detail = startup.detail ?? STAGE_DETAIL[stage];
  const line = failure ? failure.message : (progress?.line ?? detail);
  return (
    <SetupItem
      brief={line}
      busy={!failure}
      failed={Boolean(failure)}
      fraction={progress?.fraction}
      line={line}
      onOpenChange={setOpen}
      open={open}
      title={
        failure
          ? t`${ph({ agent: vocab.agent })} couldn't start`
          : t`Starting ${ph({ agent: vocab.agent })}`
      }
    >
      <LocalStartupSteps
        current={current}
        detail={failure ? undefined : detail}
        failed={Boolean(failure)}
        log={log}
        progress={progress}
        running={!failure}
        timing={timing}
      />
      {failure ? (
        <div className="flex flex-col gap-2.5">
          <p className="m-0 text-menu break-words whitespace-pre-line text-destructive">{failure.message}</p>
          <div className="flex flex-wrap gap-2">
            {failure.onRetry ? (
              <Button onClick={failure.onRetry} size="sm" type="button">
                {t`Try again`}
              </Button>
            ) : null}
            <Button onClick={failure.onConnectElsewhere} size="sm" type="button" variant="ghost">
              {t`Connect by address`}
            </Button>
          </div>
        </div>
      ) : null}
    </SetupItem>
  );
}

/** What the connected service still sets up after it answers, from its health. */
function backgroundSetup(health: ServiceHealth | undefined) {
  if (!health) return undefined;
  const starting = health.readiness === 'starting';
  const packages = health.integrations.find((row) => row.name === MANAGED_PACKAGES);
  const preparing = preparationFromHealth(packages)?.state === 'preparing' ? packages : undefined;
  const marketplace = health.integrations.find(
    (row) => row.name === 'default_marketplace' && row.status !== 'ready' && !row.reason,
  );
  if (!starting && !preparing && !marketplace) return undefined;
  return { starting, preparing, marketplace };
}

function BackgroundSetupItem() {
  const repository = useRepository();
  const { credentialsReady, settings } = useConnectionSettings();
  const [open, setOpen] = useState(false);
  const health = useQuery({
    queryKey: queryKeys.key('service-health', settings.endpoint),
    queryFn: ({ signal }) => repository.serviceHealth(signal),
    enabled: credentialsReady,
    notifyOnChangeProps: QUERY_RESULT_FIELDS,
    refetchInterval: (query) => (backgroundSetup(query.state.data) ? SETUP_POLL_MS : false),
  });
  const setup = backgroundSetup(credentialsReady ? health.data : undefined);
  if (!setup) return null;
  const { starting, preparing, marketplace } = setup;
  const brief = preparing
    ? (preparationFromHealth(preparing)?.step ?? t`Setting up tools`)
    : starting
      ? t`Finishing startup`
      : t`Installing the default agents`;
  return (
    <SetupItem
      brief={brief}
      busy
      line={
        preparing ? (
          <PreparationProgressLine integration={preparing} fallback={t`Setting up tools`} />
        ) : starting ? (
          t`Finishing startup`
        ) : (
          t`Installing the default agents`
        )
      }
      onOpenChange={setOpen}
      open={open}
      title={t`Setting up ${ph({ agent: vocab.agent })}`}
    >
      <div className="flex flex-col gap-3 text-menu">
        <p className="m-0 text-muted-foreground">
          {t`You can work while this finishes. Conversations that need these tools wait for them.`}
        </p>
        {starting ? <BackgroundStep label={t`Finishing startup`} /> : null}
        {preparing ? (
          <BackgroundStep label={t`Tools: Python, Node.js, the browser and document previews`}>
            <PreparationProgress integration={preparing} withProgress />
          </BackgroundStep>
        ) : null}
        {marketplace ? (
          <BackgroundStep label={t`Default agents`}>
            <p className="m-0 text-muted-foreground">
              {t`Installing in the background. Conversations start with the built-in agent until then.`}
            </p>
          </BackgroundStep>
        ) : null}
      </div>
    </SetupItem>
  );
}

function BackgroundStep({ label, children }: { label: string; children?: ReactNode }) {
  return (
    <section className="flex min-w-0 flex-col gap-1.5">
      <h3 className="m-0 flex items-center gap-2 text-menu font-medium text-foreground">
        <RingSpinner />
        {label}
      </h3>
      {children ? <div className="pl-5">{children}</div> : null}
    </section>
  );
}

/** The row in the left bar and its details popover. */
function SetupItem({
  busy,
  failed = false,
  title,
  line,
  brief,
  fraction,
  open,
  onOpenChange,
  children,
}: {
  busy: boolean;
  failed?: boolean;
  title: string;
  line: ReactNode;
  /** `line` as plain words, for the collapsed rail's hover name. */
  brief: string;
  /** 0 to 1, while a download or unpack counts. */
  fraction?: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  const { state: sidebarState, isMobile } = useSidebar();
  const collapsed = sidebarState === 'collapsed' && !isMobile;
  const icon = failed ? (
    <TriangleAlertIcon aria-hidden="true" className="size-3.5 shrink-0 text-destructive" />
  ) : busy && collapsed && fraction !== undefined ? (
    <ProgressRing fraction={fraction} />
  ) : busy ? (
    <RingSpinner />
  ) : null;
  const percent =
    fraction === undefined ? undefined : Math.round(Math.max(0, Math.min(1, fraction)) * 100);
  return (
    <div
      data-slot="local-setup-status"
      className="shrink-0 border-t border-sidebar-border px-2 pt-2 group-data-[collapsible=icon]:px-1"
    >
      <Popover open={open} onOpenChange={onOpenChange}>
        {/* The rail shows only the icon, so its hover name carries the state the row would. */}
        <NamedTooltip
          detail={
            collapsed
              ? percent === undefined
                ? brief
                : t`${ph({ brief })}, ${ph({ percent })}%`
              : undefined
          }
          detailTone="text"
          label={collapsed ? title : t`Show setup details`}
          side="right"
        >
          <PopoverTrigger asChild>
            <button
              aria-label={collapsed ? title : undefined}
              type="button"
              className="flex w-full min-w-0 items-start gap-[9px] rounded-[8px] px-1.5 py-1.5 text-left outline-none hover:bg-hover focus-visible:ring-1 focus-visible:ring-ring group-data-[collapsible=icon]:justify-center"
            >
              <span className="flex h-5 items-center">{icon}</span>
              <span className="flex min-w-0 flex-1 flex-col gap-1 group-data-[collapsible=icon]:hidden">
                <span
                  role={failed ? 'alert' : 'status'}
                  className={cn(
                    'truncate text-ui',
                    failed ? 'text-destructive' : 'text-foreground',
                  )}
                >
                  {title}
                </span>
                <span className="truncate text-caption text-faint">{line}</span>
                {fraction !== undefined ? (
                  <Progress
                    aria-label={title}
                    className="h-1"
                    value={Math.round(Math.max(0, Math.min(1, fraction)) * 100)}
                  />
                ) : null}
              </span>
            </button>
          </PopoverTrigger>
        </NamedTooltip>
        <PopoverContent align="end" className="w-80 max-w-[calc(100vw-1rem)]" side="right">
          <PopoverHeader>
            <PopoverTitle>{title}</PopoverTitle>
          </PopoverHeader>
          {children}
        </PopoverContent>
      </Popover>
    </div>
  );
}
