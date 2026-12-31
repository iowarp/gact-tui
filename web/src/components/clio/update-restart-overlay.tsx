import { useState } from 'react';
import { brand } from '@brand';
import { CircleAlertIcon } from 'lucide-react';
import { formatBytes, formatDuration } from '@clio/view-kit/react/format';
import { vocab } from '@/lib/brand-vocabulary';
import {
  clearPendingUpdateMarker,
  useUpdateFlowStore,
  type UpdateAction,
  type UpdateDownloadProgress,
  type UpdateStep,
} from '@/store/update-flow-store';
import { BrandStatusHeader } from './brand-status-header';
import { DialogFrame } from '@clio/view-kit/react/dialog-frame';
import { StateView } from '@clio/view-kit/react/state-view';
import { StepList, type StepListStep } from './primitives/step-list';
import { updatePageShown, useUpdatePaneHosted } from './update-page-host';
import { t, ph } from '@lingui/core/macro';

type PageStep = 'checking' | 'downloading' | 'installing' | 'restart' | 'verifying';

const STEP_OF: Partial<Record<UpdateStep, PageStep>> = {
  checking: 'checking',
  downloading: 'downloading',
  installing: 'installing',
  restarting: 'restart',
  reconnecting: 'restart',
  verifying: 'verifying',
};

const LABEL: Record<PageStep, string> = {
  checking: t`Checking for updates`,
  downloading: t`Downloading`,
  installing: t`Installing`,
  restart: t`Restarting and reconnecting`,
  verifying: t`Verifying the update`,
};

const MEBIBYTE = 1024 * 1024;

function downloadLabel(progress?: UpdateDownloadProgress): string {
  if (!progress) return LABEL.downloading;
  const { downloadedBytes, totalBytes } = progress;
  if (totalBytes && totalBytes >= MEBIBYTE)
    return t`Downloading, ${ph({ downloaded: Math.round(downloadedBytes / MEBIBYTE) })} of ${ph({ total: Math.round(totalBytes / MEBIBYTE) })} MB`;
  const downloaded = formatBytes(downloadedBytes);
  return totalBytes
    ? t`Downloading, ${downloaded} of ${ph({ total: formatBytes(totalBytes) })}`
    : t`Downloading, ${downloaded}`;
}

function stepStart(times: Partial<Record<UpdateStep, number>>, step: PageStep): number | undefined {
  return step === 'restart' ? (times.restarting ?? times.reconnecting) : times[step];
}

/** The page's steps: an agent-only update downloads nothing of its own. */
function updateSteps({
  step,
  action,
  progress,
  lines,
  stepStartedAt,
}: {
  step: UpdateStep;
  action?: UpdateAction;
  progress?: UpdateDownloadProgress;
  lines: readonly string[];
  stepStartedAt: Partial<Record<UpdateStep, number>>;
}): StepListStep[] {
  const order: PageStep[] = (
    ['checking', 'downloading', 'installing', 'restart', 'verifying'] as const
  ).filter((id) => id !== 'downloading' || action !== 'agent');
  const current = order.indexOf(STEP_OF[step] ?? 'checking');
  return order.map((id, index) => {
    const state = index < current ? 'done' : index === current ? 'current' : 'todo';
    const started = stepStart(stepStartedAt, id);
    const next = order.slice(index + 1).find((later) => stepStart(stepStartedAt, later));
    const ended = next ? stepStart(stepStartedAt, next) : undefined;
    const percent =
      id === 'downloading' && progress?.totalBytes
        ? Math.min(1, progress.downloadedBytes / progress.totalBytes)
        : undefined;
    return {
      id,
      state,
      label: id === 'downloading' && state !== 'todo' ? downloadLabel(progress) : LABEL[id],
      meta:
        state === 'done' && started && ended
          ? formatDuration(ended - started, 'compact')
          : state === 'current' && percent !== undefined
            ? `${Math.round(percent * 100)}%`
            : undefined,
      progress: state === 'current' ? percent : undefined,
      log: state === 'current' && id === 'installing' ? lines.at(-1) : undefined,
    };
  });
}

/**
 * The update in the content pane: the steps while it runs, observed rather
 * than timed, and the error state if it did not finish. A process-replacing
 * restart resumes it from the persisted marker (`UpdateRestartRecovery`).
 */
export function UpdatePage() {
  const step = useUpdateFlowStore((state) => state.step);
  const action = useUpdateFlowStore((state) => state.action);
  const version = useUpdateFlowStore((state) => state.version);
  const progress = useUpdateFlowStore((state) => state.progress);
  const lines = useUpdateFlowStore((state) => state.lines);
  const stepStartedAt = useUpdateFlowStore((state) => state.stepStartedAt);
  const reason = useUpdateFlowStore((state) => state.reason);
  const reset = useUpdateFlowStore((state) => state.reset);
  const [details, setDetails] = useState(false);
  const { wordmark } = brand;
  const { agent } = vocab;

  if (!updatePageShown(step)) return null;

  if (step === 'failed') {
    return (
      <div
        data-slot="update-page"
        className="clio-scrollbar grid size-full min-h-0 overflow-y-auto bg-background"
      >
        {/* The running page's column, so the error lands where its steps were. */}
        <section className="mx-auto flex w-full max-w-[420px] flex-col justify-center px-6 py-16">
          <BrandStatusHeader
            tone="error"
            status={version ? t`Not updated to ${version}` : t`Not updated`}
          />
          <StateView
            kind="error"
            title={t`Update did not finish`}
            className="min-h-0 py-0"
            action={{
              label: t`Dismiss`,
              icon: null,
              onClick: () => {
                clearPendingUpdateMarker();
                reset();
              },
            }}
            link={{ label: t`Details`, onClick: () => setDetails(true) }}
          />
        </section>
        <DialogFrame
          open={details}
          onOpenChange={setDetails}
          icon={<CircleAlertIcon />}
          title={t`Update details`}
          description={version ? t`Updating ${wordmark} to ${version}` : undefined}
        >
          <p className="text-ui leading-5 break-words">
            {reason || t`${agent} could not be reached after the update.`}
          </p>
          {lines.length ? (
            <pre className="clio-scrollbar mt-3 max-h-48 overflow-auto rounded-md bg-muted px-2.5 py-2 font-mono text-label whitespace-pre-wrap break-words text-muted-foreground">
              {lines.slice(-40).join('\n')}
            </pre>
          ) : null}
        </DialogFrame>
      </div>
    );
  }

  // One name on the page: the header's wordmark ("Updating CLIO to 0.11.4" under "CLIO").
  const title = version ? t`Updating ${wordmark} to ${version}` : t`Updating ${wordmark}`;
  return (
    <div
      data-slot="update-page"
      className="clio-scrollbar grid size-full min-h-0 overflow-y-auto bg-background"
    >
      {/* The local startup page's column, so both step lists read alike. */}
      <section className="mx-auto flex w-full max-w-[420px] flex-col justify-center px-6 py-16">
        <BrandStatusHeader status={version ? t`Updating to ${version}` : t`Updating`} />
        <StateView kind="loading" title={title} className="min-h-0 py-0 pb-3" />
        <StepList
          label={title}
          steps={updateSteps({ step, action, progress, lines, stepStartedAt })}
        />
      </section>
    </div>
  );
}

/**
 * The update page for routes without an app shell (the connection page,
 * Infrastructure): it covers the window, title bar included, without blur.
 * Where a shell is mounted the page sits in its content pane instead.
 */
export function UpdateRestartOverlay() {
  const shown = useUpdateFlowStore((state) => updatePageShown(state.step));
  const hosted = useUpdatePaneHosted();
  if (!shown || hosted) return null;
  return (
    <div className="fixed inset-x-0 top-[var(--app-banner-offset,0px)] bottom-0 z-[100] bg-background">
      <UpdatePage />
    </div>
  );
}
