import { useQuery } from '@tanstack/react-query';
import { useRepository } from '@/hooks/use-repository';
import { useUpdateStatus } from '@/hooks/use-update-status';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { SETTINGS_COLUMN } from '@/lib/settings-fold';
import { cn } from '@/lib/utils';
import { useState, useSyncExternalStore } from 'react';
import { DownloadIcon, LoaderCircleIcon } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Progress } from '@/components/ui/progress';
import { Switch } from '@/components/ui/switch';
import { useSettingsBrandName } from '@/hooks/use-settings-agent-name';
import { setUpdateChannel, useUpdateChannel } from '@/lib/update-channel';
import { isUpdateInFlight, useUpdateFlowStore } from '@/store/update-flow-store';
import { formatBytes } from '@/lib/format';
import { displayReleaseVersion } from '@/lib/release-version';
import {
  checkForDesktopUpdate,
  describeUpdateError,
  DESKTOP_UPDATE_TOAST_ID,
  installDesktopUpdate,
  isDesktopUpdateInstalling,
  getDesktopUpdateSnapshot,
  subscribeDesktopUpdate,
  type DesktopUpdateProgress,
} from '@/tauri/desktop-updater';
import { StatusIndicator, type StatusTone } from './primitives/status-indicator';
import { RefreshButton } from './refresh-button';
import { SettingsGroupLabel, SettingsRow } from './settings-row';
import { desktopCheckIssue, isSourceBuild, versionCheckIssueDetail } from './version-check-issue';
import { useSystemVersionStatus } from '@/hooks/use-system-version-status';
import { t, ph } from '@lingui/core/macro';
import { formatLocale } from '@/lib/locale-format';

type UpdateKind =
  | 'unknown'
  | 'checking'
  | 'current'
  | 'source'
  | 'available'
  | 'mismatch'
  | 'unavailable'
  | 'error';

const STATUS: Record<UpdateKind, { label: string; tone: StatusTone }> = {
  unknown: { label: t`Not checked`, tone: 'idle' },
  checking: { label: t`Checking`, tone: 'running' },
  current: { label: t`Up to date`, tone: 'success' },
  source: { label: t`Built from source`, tone: 'info' },
  available: { label: t`Update available`, tone: 'info' },
  mismatch: { label: t`Version mismatch`, tone: 'warning' },
  unavailable: { label: t`Could not check`, tone: 'warning' },
  error: { label: t`Needs attention`, tone: 'error' },
};

/** Native app update rows, composed into General by the runtime gate. */
export function AppUpdateSettings() {
  const brandName = useSettingsBrandName();
  const desktopInstalling = useSyncExternalStore(
    subscribeDesktopUpdate,
    isDesktopUpdateInstalling,
    isDesktopUpdateInstalling,
  );
  const updateInFlight = useUpdateFlowStore((state) => isUpdateInFlight(state.step));
  const snapshot = useSyncExternalStore(
    subscribeDesktopUpdate,
    getDesktopUpdateSnapshot,
    getDesktopUpdateSnapshot,
  );
  const [progress, setProgress] = useState<DesktopUpdateProgress>({
    downloadedBytes: 0,
    finished: false,
  });

  const checkUpdate = async () => {
    try {
      const update = await checkForDesktopUpdate();
      if (!update) {
        // A manual check that finds the build current outranks a possibly
        // stale background toast (an earlier "available" reported a version
        // the person may have already installed some other way) — clear it.
        toast.dismiss(DESKTOP_UPDATE_TOAST_ID);
      }
    } catch (error) {
      toast.error(describeUpdateError(error));
    }
  };

  const installUpdate = async () => {
    setProgress({ downloadedBytes: 0, finished: false });
    try {
      await installDesktopUpdate(setProgress);
    } catch (error) {
      toast.error(describeUpdateError(error));
    }
  };

  const available = snapshot.status === 'available' ? snapshot.update : undefined;
  const { mismatch, message } = useSystemVersionStatus();
  const kind: UpdateKind = isSourceBuild(snapshot)
    ? 'source'
    : mismatch
      ? 'mismatch'
      : snapshot.status === 'error'
        ? (desktopCheckIssue(snapshot)?.state ?? 'error')
        : snapshot.status === 'available'
          ? 'available'
          : snapshot.status === 'checking' || snapshot.status === 'current'
            ? snapshot.status
            : 'unknown';
  const updating = desktopInstalling || updateInFlight;
  const status = updating ? { label: t`Updating`, tone: 'running' as const } : STATUS[kind];
  const issueText = mismatch ? undefined : desktopCheckIssue(snapshot)?.text;
  const detail = issueText !== undefined ? versionCheckIssueDetail(issueText) : undefined;
  const versions =
    mismatch?.runtime && mismatch.app
      ? t`runtime v${ph({ runtime: mismatch.runtime })}, app v${ph({ app: mismatch.app })}`
      : available
        ? `v${displayReleaseVersion(available.currentVersion)} → v${displayReleaseVersion(available.version)}`
        : undefined;
  const canInstall = kind === 'available' || Boolean(mismatch?.repairAvailable);
  const currentProgress = available && desktopInstalling ? progress : undefined;
  const percent = currentProgress?.totalBytes
    ? Math.min(
        100,
        Math.round((currentProgress.downloadedBytes / currentProgress.totalBytes) * 100),
      )
    : undefined;

  return (
    <>
      <SettingsGroupLabel>{t`Updates`}</SettingsGroupLabel>
      <SettingsRow
        error={detail && kind !== 'source' ? <span>{detail}</span> : undefined}
        note={kind === 'source' ? detail : mismatch ? message : undefined}
        title={t`${brandName} app`}
      >
        <span aria-label={t`Update status`} className="inline-flex min-w-0" role="status">
          <StatusIndicator
            className="text-xs text-muted-foreground"
            label={status.label}
            tone={status.tone}
          />
        </span>
        {versions ? (
          <span className="min-w-0 truncate font-mono text-xs font-semibold tabular-nums">
            {versions}
          </span>
        ) : null}
        {canInstall || updating ? (
          <Button
            className="shrink-0"
            disabled={updating}
            onClick={() => void installUpdate()}
            size="sm"
          >
            {updating ? (
              <LoaderCircleIcon aria-hidden="true" className="motion-safe:animate-spin" />
            ) : (
              <DownloadIcon aria-hidden="true" />
            )}
            {updating ? t`Updating` : mismatch ? t`Repair` : t`Update ${brandName}`}
          </Button>
        ) : kind === 'source' ? null : (
          <RefreshButton
            className="shrink-0"
            disabled={updateInFlight || desktopInstalling}
            label={t`Check for updates`}
            onRefresh={checkUpdate}
            refreshing={kind === 'checking'}
            size="sm"
            variant="outline"
          />
        )}
      </SettingsRow>
      {available?.body || available?.date ? (
        <div
          className={cn('@container w-full', SETTINGS_COLUMN)}
          data-slot="settings-release-notes"
        >
          <div className="grid gap-1 border-b border-border/70 py-2.5">
            <div className="flex min-w-0 items-center gap-2 text-ui whitespace-nowrap">
              <h3 className="truncate font-normal">{t`Release notes`}</h3>
              {available.date ? (
                <span className="ml-auto shrink-0 text-xs text-muted-foreground">
                  {t`Released ${ph({ date: formatReleaseDate(available.date) })}`}
                </span>
              ) : null}
            </div>
            {available.body ? (
              <p className="line-clamp-6 text-xs leading-normal whitespace-pre-line text-muted-foreground">
                {available.body}
              </p>
            ) : null}
          </div>
        </div>
      ) : null}
      {currentProgress ? (
        <SettingsRow title={t`Download`}>
          {percent === undefined ? null : (
            <Progress aria-label={t`Update download`} className="w-28 shrink-0" value={percent} />
          )}
          <span aria-live="polite" className="text-xs text-muted-foreground tabular-nums">
            {currentProgress.finished
              ? t`Installing update`
              : percent === undefined
                ? t`${ph({ downloaded: formatBytes(currentProgress.downloadedBytes) })} downloaded`
                : t`${percent}% downloaded`}
          </span>
        </SettingsRow>
      ) : null}
      {/* A build with no update feed has no channel to choose. */}
      {kind === 'source' ? null : (
        <BetaUpdatesRow
          disabled={updateInFlight || desktopInstalling || kind === 'checking'}
          onChange={() => void checkUpdate()}
        />
      )}
    </>
  );
}

/** Compact web update status + check button, shared by General and About on Web. */
export function WebUpdateCheckRow({
  runtimeVersion,
  onChecked,
}: {
  runtimeVersion: string | undefined;
  onChecked?: () => void;
}) {
  const brandName = useSettingsBrandName();
  const update = useUpdateStatus(runtimeVersion);
  // A source checkout is described by its commit; the release feed cannot judge it.
  const { recheck, sourceLabel } = useSystemVersionStatus();
  const kind: UpdateKind = sourceLabel
    ? 'source'
    : update?.state === 'available'
      ? 'available'
      : update?.state === 'checking'
        ? 'checking'
        : update?.state === 'current'
          ? 'current'
          : update?.state === 'error'
            ? 'error'
            : 'unknown';
  const status = STATUS[kind];
  const versions =
    kind === 'source'
      ? sourceLabel
      : update?.state === 'available' && runtimeVersion && update.targetVersion
        ? `v${displayReleaseVersion(runtimeVersion)} → v${displayReleaseVersion(update.targetVersion)}`
        : undefined;

  return (
    <SettingsRow
      error={kind === 'error' && update?.message ? <span>{update.message}</span> : undefined}
      title={t`${brandName} updates`}
    >
      <span aria-label={t`Update status`} className="inline-flex min-w-0" role="status">
        <StatusIndicator
          className="text-xs text-muted-foreground"
          label={status.label}
          tone={status.tone}
        />
      </span>
      {versions ? (
        <span
          className={
            kind === 'source'
              ? 'min-w-0 truncate text-xs text-foreground'
              : 'min-w-0 truncate font-mono text-xs font-semibold tabular-nums'
          }
        >
          {versions}
        </span>
      ) : null}
      <RefreshButton
        className="shrink-0"
        disabled={!update}
        label={t`Check for updates`}
        onRefresh={() => {
          update?.check();
          if (kind === 'source') void recheck();
          onChecked?.();
        }}
        refreshing={kind === 'checking'}
        size="sm"
        variant="outline"
      />
    </SettingsRow>
  );
}

/** Web update rows composed into General when running in a browser. */
export function WebUpdateSettings() {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const capabilities = useQuery({
    queryKey: queryKeys.key('capabilities', settings.endpoint),
    queryFn: ({ signal }) => repository.capabilities(signal),
  });
  const runtimeVersion = capabilities.data?.service?.version;
  const update = useUpdateStatus(runtimeVersion);

  return (
    <>
      <SettingsGroupLabel>{t`Updates`}</SettingsGroupLabel>
      <WebUpdateCheckRow runtimeVersion={runtimeVersion} />
      <BetaUpdatesRow disabled={update?.state === 'checking'} onChange={() => update?.check()} />
    </>
  );
}

/** The release channel for app and agent update checks; the web app has no other place to set it. */
export function BetaUpdatesRow({
  disabled,
  onChange,
}: {
  disabled?: boolean;
  onChange?: () => void;
}) {
  const updateChannel = useUpdateChannel();
  return (
    <SettingsRow
      htmlFor="enable-beta-updates"
      inlineControl
      note={
        <span id="beta-updates-warning">{t`Include prereleases. Beta versions may be unstable.`}</span>
      }
      title={t`Beta updates`}
    >
      <Switch
        aria-describedby="beta-updates-warning"
        checked={updateChannel === 'beta'}
        disabled={disabled}
        id="enable-beta-updates"
        onCheckedChange={(enabled) => {
          setUpdateChannel(enabled ? 'beta' : 'stable');
          onChange?.();
        }}
      />
    </SettingsRow>
  );
}

function formatReleaseDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? value
    : new Intl.DateTimeFormat(formatLocale(), { dateStyle: 'medium' }).format(date);
}
