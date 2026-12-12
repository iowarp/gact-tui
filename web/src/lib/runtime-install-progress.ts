import { t } from '@lingui/core/macro';
/**
 * What a first-use runtime install is doing, read from the installer's own progress
 * lines (`install.ps1` / `install.sh`, streamed as `clio:install-progress`).
 */
export type RuntimeInstallPhase =
  | 'resolving'
  | 'downloading'
  | 'unpacking'
  | 'packages'
  | 'store'
  | 'finishing';

export interface RuntimeInstallProgress {
  phase: RuntimeInstallPhase;
  /** Megabytes downloaded (or, unpacking a local archive, read) so far. */
  downloadedMb?: number;
  /** Megabytes the whole archive takes, once the installer has said. */
  totalMb?: number;
  /** When the installer last reported (ms since the epoch). */
  at: number;
}

const PHASES: readonly { phase: RuntimeInstallPhase; pattern: RegExp }[] = [
  { phase: 'resolving', pattern: /^Resolving /i },
  { phase: 'unpacking', pattern: /^(Unpacking|Finishing unpacking|Checking and activating)\b/i },
  {
    phase: 'packages',
    pattern:
      /^(Installing managed |Finishing the managed packages|Preparing the managed packages)/i,
  },
  {
    phase: 'store',
    pattern: /^(Checking which .* version wrote your data|Migrating the .* store)/i,
  },
  {
    phase: 'finishing',
    pattern: /^(Provisioning |Web UI bundle installed|Installing launcher|Installing uninstaller)/i,
  },
];

const DOWNLOADING = /^Downloading and unpacking the .* runtime \(.*?, (\d+) MB\)/i;
const DOWNLOADED = /^Downloaded (\d+)(?: of (\d+))? MB/i;
/** The desktop's own runtime preparation: the pack is unpacked as it downloads. */
const STREAMING =
  /^(Downloading and unpacking the .* runtime\.\.\.|Unpacking the .* runtime while it downloads)/i;
const READ = /^Unpacking and checking .*runtime: .*?(\d+) of (\d+) MB read/i;
const PHASE_ORDER: readonly RuntimeInstallPhase[] = [
  'resolving',
  'downloading',
  'unpacking',
  'packages',
  'store',
  'finishing',
];

/** The progress after one installer line; lines that say nothing new keep it. */
export function readInstallLine(
  previous: RuntimeInstallProgress | undefined,
  rawLine: string,
  now: number = Date.now(),
): RuntimeInstallProgress | undefined {
  const line = rawLine.replace(/^\s*==>\s*/, '').trim();
  // Each source the desktop tries starts the download afresh.
  if (STREAMING.test(line)) return { phase: 'downloading', downloadedMb: 0, at: now };
  const read = READ.exec(line);
  if (read) {
    const totalMb = Number(read[2]) || undefined;
    const phase = previous?.phase === 'downloading' ? 'downloading' : 'unpacking';
    return { phase, downloadedMb: Number(read[1]), totalMb, at: now };
  }
  const started = DOWNLOADING.exec(line);
  if (started)
    return { phase: 'downloading', downloadedMb: 0, totalMb: Number(started[1]), at: now };
  const downloaded = DOWNLOADED.exec(line);
  if (downloaded) {
    const totalMb = downloaded[2] ? Number(downloaded[2]) : previous?.totalMb;
    // The installer reports bytes; a late line never moves an install backwards.
    if (previous && rank(previous.phase) > rank('downloading')) return previous;
    return { phase: 'downloading', downloadedMb: Number(downloaded[1]), totalMb, at: now };
  }
  const match = PHASES.find(({ pattern }) => pattern.test(line));
  if (!match) return previous;
  if (previous && rank(match.phase) < rank(previous.phase)) return { ...previous, at: now };
  return { phase: match.phase, at: now };
}

function rank(phase: RuntimeInstallPhase): number {
  return PHASE_ORDER.indexOf(phase);
}

/**
 * Older installers say nothing between their last download line and the package step,
 * while the archive's tail is unpacked. Download lines come every few seconds, so a
 * longer silence after the last one means the download has ended.
 */
export const DOWNLOAD_SILENCE_MS = 12_000;

/** One line for the step that is preparing the runtime, and its bar while downloading. */
export function describeInstallProgress(
  progress: RuntimeInstallProgress,
  now: number,
): { line: string; fraction?: number } {
  switch (progress.phase) {
    case 'resolving':
      return { line: t`Finding the release to install` };
    case 'downloading': {
      const total = progress.totalMb;
      const done = Math.min(progress.downloadedMb ?? 0, total ?? Number.POSITIVE_INFINITY);
      if (now - progress.at >= DOWNLOAD_SILENCE_MS && (progress.downloadedMb ?? 0) > 0)
        return { line: t`Unpacking the runtime` };
      if (!total) return { line: t`Downloading the runtime: ${done} MB` };
      return { line: t`Downloading the runtime: ${done} of ${total} MB`, fraction: done / total };
    }
    case 'unpacking': {
      const total = progress.totalMb;
      if (progress.downloadedMb === undefined || !total) return { line: t`Unpacking the runtime` };
      const done = Math.min(progress.downloadedMb, total);
      return { line: t`Unpacking the runtime: ${done} of ${total} MB`, fraction: done / total };
    }
    case 'packages':
      return { line: t`Preparing the managed packages and Office` };
    case 'store':
      return { line: t`Updating your local data` };
    case 'finishing':
      return { line: t`Finishing the installation` };
  }
}
