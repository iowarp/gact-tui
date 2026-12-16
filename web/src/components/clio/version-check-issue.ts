import type { useSystemVersionStatus } from '@/hooks/use-system-version-status';
import type { LatestRelease } from '@clio/core/v3';
import { ReleaseFeedRateLimited } from '@/lib/github-releases';
import type { DesktopUpdateSnapshot } from '@/tauri/desktop-updater';
import { t, ph } from '@lingui/core/macro';

/**
 * Why a version check did not produce an answer, in words for the person.
 *
 * `unavailable` is a check that ran and could not finish -- usually transient
 * (a release published before its update manifest was uploaded) and never a
 * red alarm. `error` is reserved for what genuinely needs the person: an
 * update whose signature did not match.
 */
export interface VersionCheckIssue {
  state: 'unavailable' | 'mismatch' | 'error';
  text: string;
}

const STILL_PUBLISHING = t`Could not check for updates: the latest release is still being published.`;

/** The CLIO row: the server's typed `latest-release` degradation, or a failed request. */
export function agentCheckIssue(
  release: LatestRelease | undefined,
  requestFailed: boolean,
  error?: unknown,
): VersionCheckIssue | undefined {
  const reason = release?.degradation?.reason;
  if (reason === 'manifest_not_published') return { state: 'unavailable', text: STILL_PUBLISHING };
  if (requestFailed && error instanceof ReleaseFeedRateLimited) {
    return {
      state: 'unavailable',
      text: t`Could not check for updates: ${ph({ message: error.message })}`,
    };
  }
  if (reason || requestFailed) {
    return {
      state: 'unavailable',
      text: t`Could not check for updates: the release server could not be reached.`,
    };
  }
  return undefined;
}

/** A source build carries no update feed: like a browser, it has no desktop update check. */
export function isSourceBuild(snapshot: DesktopUpdateSnapshot): boolean {
  return snapshot.status === 'error' && snapshot.reason === 'no_update_feed';
}

/** The desktop row: the updater's typed failure reason. */
export function desktopCheckIssue(snapshot: DesktopUpdateSnapshot): VersionCheckIssue | undefined {
  if (snapshot.status !== 'error') return undefined;
  switch (snapshot.reason) {
    case 'version_mismatch':
      return { state: 'error', text: snapshot.message };
    case 'signature_mismatch':
      return { state: 'error', text: t`The update was rejected: its signature did not match.` };
    case 'manifest_not_published':
      return { state: 'unavailable', text: STILL_PUBLISHING };
    case 'rate_limited':
      return {
        state: 'unavailable',
        text: t`Could not check for updates: ${ph({ message: snapshot.message })}`,
      };
    case 'no_update_feed':
      return {
        state: 'unavailable',
        text: t`This app was built from source, so it does not check for or install updates.`,
      };
    case 'platform_not_published':
      return {
        state: 'unavailable',
        text: t`Could not check for updates: no update is published for this computer yet.`,
      };
    case 'release_not_published':
      // The check finished: nothing newer exists and this app's own release
      // is not published to restore the runtime from. A version mismatch,
      // not a check that failed.
      return { state: 'mismatch', text: snapshot.message };
    default:
      return {
        state: 'unavailable',
        text: t`Could not check for updates: the update server could not be reached.`,
      };
  }
}

/** An issue's reason on its own, for a row already titled "Couldn't check for updates". */
export function versionCheckIssueDetail(text: string): string {
  return text.replace(/^Could not check for updates:\s*(.)/i, (_match, initial: string) =>
    initial.toUpperCase(),
  );
}

export type SystemVersionStatus = ReturnType<typeof useSystemVersionStatus>;

/**
 * What the bell says about updates: an actionable "Update ready" only for a
 * newer release; a runtime older than this app as its own row, counted only
 * when a repair is offered; and a check that could not finish said once
 * without an action -- there is nothing to install, so it is not counted.
 */
export function attentionUpdate(versions: SystemVersionStatus): {
  updateReady: boolean;
  mismatch: string | undefined;
  checkIssue: string | undefined;
  shown: boolean;
} {
  const mismatch = versions.state === 'mismatch' ? versions.message : undefined;
  const updateReady =
    versions.state === 'available' || Boolean(mismatch && versions.mismatch?.repairAvailable);
  const checkIssue =
    versions.state === 'unavailable' && versions.message
      ? versionCheckIssueDetail(versions.message)
      : undefined;
  return {
    updateReady,
    mismatch,
    checkIssue,
    shown: updateReady || mismatch !== undefined || checkIssue !== undefined,
  };
}
