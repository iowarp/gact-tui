import { t } from '@lingui/core/macro';
import { ExternalLinkIcon, Loader2Icon, MicIcon, SquareIcon } from 'lucide-react';
import { CloseIcon } from '@/lib/icon-vocabulary';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { NamedTooltip } from './primitives/icon-button';
import { VoiceLevelMeter } from './voice-level-meter';
import { VoiceMenu, type VoiceMenuReason } from './voice-menu';
import { ELEVENLABS_ACCOUNT_URL } from '@/lib/voice/pricing';
import type { VoiceModelState, VoiceProblem } from '@/tauri/voice';
import { formatVoiceDuration, formatVoiceProblemMessage } from './voice-copy';

/**
 * Mic trigger in the composer toolbar (sits between the model control and
 * submit square). When a local model is downloading and the menu is closed,
 * renders a circular progress ring and compact percentage beside the icon.
 */
export function VoiceButton({
  active,
  finishing,
  disabled,
  menuOpen,
  menuReason,
  activeDownload,
  onMenuOpenChange,
  onClick,
  onStartDictation,
  onOpenVoiceSettings,
}: {
  active: boolean;
  finishing: boolean;
  disabled?: boolean;
  menuOpen: boolean;
  menuReason: VoiceMenuReason;
  activeDownload: VoiceModelState | null;
  onMenuOpenChange: (open: boolean) => void;
  onClick: () => void;
  onStartDictation: () => void;
  onOpenVoiceSettings: () => void;
}) {
  const showDownloadProgress = Boolean(activeDownload && !menuOpen && !active);
  const percent =
    activeDownload && activeDownload.total_bytes > 0
      ? Math.min(100, Math.round((activeDownload.bytes_downloaded / activeDownload.total_bytes) * 100))
      : 0;
  const ringRadius = 11;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringDashOffset = ringCircumference * (1 - percent / 100);

  const label = active
    ? finishing
      ? t`Finishing dictation`
      : t`Finish dictation`
    : showDownloadProgress
      ? t`Downloading voice model (${percent}%)`
      : t`Dictate`;

  const button = (
    <NamedTooltip label={label} shortcut={active ? undefined : 'dictate'}>
      <Button
        aria-label={label}
        aria-pressed={active}
        className={cn(
          'relative shrink-0 rounded-full',
          showDownloadProgress ? 'h-8 gap-1.5 px-2.5' : 'size-8',
          active
            ? 'bg-primary text-primary-foreground hover:bg-primary/90'
            : 'text-muted-foreground hover:bg-hover hover:text-foreground',
        )}
        data-slot="composer-voice-button"
        disabled={disabled || finishing}
        onClick={onClick}
        onMouseDown={(event) => event.preventDefault()}
        size={showDownloadProgress ? 'sm' : 'icon-sm'}
        type="button"
        variant={active ? 'default' : 'ghost'}
      >
        {showDownloadProgress ? (
          <>
            <span className="relative inline-flex size-6 items-center justify-center">
              <svg
                aria-hidden="true"
                className="absolute inset-0 -rotate-90"
                height="24"
                viewBox="0 0 26 26"
                width="24"
              >
                <circle
                  className="text-muted-foreground/25"
                  cx="13"
                  cy="13"
                  fill="none"
                  r={ringRadius}
                  stroke="currentColor"
                  strokeWidth="2"
                />
                <circle
                  className="text-primary transition-[stroke-dashoffset] duration-150"
                  cx="13"
                  cy="13"
                  fill="none"
                  r={ringRadius}
                  stroke="currentColor"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringDashOffset}
                  strokeLinecap="round"
                  strokeWidth="2"
                />
              </svg>
              <MicIcon className="size-3.5" />
            </span>
            <span className="text-micro tabular-nums">{percent}%</span>
          </>
        ) : finishing ? (
          <Loader2Icon className="size-4 animate-spin" />
        ) : active ? (
          <SquareIcon className="size-3 fill-current" />
        ) : (
          <MicIcon className="size-4" />
        )}
      </Button>
    </NamedTooltip>
  );

  return (
    <VoiceMenu
      onOpenChange={onMenuOpenChange}
      onOpenVoiceSettings={onOpenVoiceSettings}
      onStartDictation={onStartDictation}
      open={menuOpen}
      reason={menuReason}
    >
      {button}
    </VoiceMenu>
  );
}

/**
 * Replaces the left side of the composer toolbar while listening or finishing:
 * 9-bar level meter, elapsed timer (or "Finishing"), and Discard control.
 */
export function VoiceListeningControls({
  finishing,
  levels,
  elapsedMs,
  onDiscard,
}: {
  finishing: boolean;
  levels: readonly number[];
  elapsedMs: number;
  onDiscard: () => void;
}) {
  return (
    <div
      className="flex min-w-0 flex-1 items-center gap-2.5 px-1"
      data-slot="composer-voice-listening"
    >
      <VoiceLevelMeter active={!finishing} levels={levels} />
      <span className="text-meta text-foreground tabular-nums">
        {finishing ? t`Finishing` : formatVoiceDuration(elapsedMs)}
      </span>
      <Button
        className="h-7 px-2 text-meta text-muted-foreground hover:text-foreground"
        disabled={finishing}
        onClick={onDiscard}
        size="sm"
        type="button"
        variant="ghost"
      >
        {t`Discard`}
      </Button>
    </div>
  );
}

/**
 * Compact inline toolbar notice for voice recovery problems or "{term} added · Undo".
 */
export function VoiceInlineNotice({
  problem,
  addedTerm,
  onRetry,
  onOpenVoiceSettings,
  onUndoTerm,
  onDismiss,
}: {
  problem: VoiceProblem | null;
  addedTerm: { term: string } | null;
  onRetry: () => void;
  onOpenVoiceSettings: () => void;
  onUndoTerm: () => void;
  onDismiss: () => void;
}) {
  if (addedTerm) {
    const term = addedTerm.term;
    return (
      <div
        className="flex min-w-0 items-center gap-2 px-1 text-meta text-muted-foreground"
        data-slot="composer-voice-notice"
        role="status"
      >
        <span className="truncate">{t`${term} added`}</span>
        <button
          className="shrink-0 font-medium text-foreground underline-offset-4 hover:underline"
          onClick={onUndoTerm}
          type="button"
        >
          {t`Undo`}
        </button>
      </div>
    );
  }

  if (!problem) return null;
  const message = formatVoiceProblemMessage(problem);
  if (!message) return null;

  return (
    <div
      className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 px-1 text-meta text-destructive"
      data-slot="composer-voice-problem"
      role="status"
    >
      <span className="min-w-0 truncate">{message}</span>
      {problem.code === 'no_microphone' ? (
        <button
          className="shrink-0 font-medium text-foreground underline-offset-4 hover:underline"
          onClick={onOpenVoiceSettings}
          type="button"
        >
          {t`Voice settings`}
        </button>
      ) : problem.code === 'elevenlabs_quota_exceeded' ? (
        <a
          className="inline-flex shrink-0 items-center gap-1 font-medium text-foreground underline-offset-4 hover:underline"
          href={ELEVENLABS_ACCOUNT_URL}
          rel="noreferrer"
          target="_blank"
        >
          {t`ElevenLabs account`}
          <ExternalLinkIcon className="size-3" />
        </a>
      ) : problem.code === 'helper_stopped' ||
        problem.code === 'capture_failed' ||
        problem.code === 'elevenlabs_unreachable' ||
        problem.code === 'download_interrupted' ||
        problem.code === 'insufficient_space' ? (
        <button
          className="shrink-0 font-medium text-foreground underline-offset-4 hover:underline"
          onClick={onRetry}
          type="button"
        >
          {problem.code === 'insufficient_space' ? t`Retry` : t`Try again`}
        </button>
      ) : null}
      <button
        aria-label={t`Dismiss`}
        className="inline-flex shrink-0 items-center justify-center rounded p-0.5 text-muted-foreground hover:text-foreground"
        onClick={onDismiss}
        type="button"
      >
        <CloseIcon className="size-3.5" />
      </button>
    </div>
  );
}
