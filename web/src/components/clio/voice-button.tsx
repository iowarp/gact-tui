import { t } from '@lingui/core/macro';
import { CheckIcon, ExternalLinkIcon, Loader2Icon, MicIcon } from 'lucide-react';
import { CloseIcon } from '@clio/view-kit/react/icon-vocabulary';
import { Button } from '@clio/view-kit/react/button';
import { cn } from '@clio/view-kit/react/cn';
import { NamedTooltip } from '@clio/view-kit/react/icon-button';
import { VoiceLevelMeter } from './voice-level-meter';
import { VoiceMenu, type VoiceMenuReason } from './voice-menu';
import { ELEVENLABS_ACCOUNT_URL } from '@/lib/voice/pricing';
import type { VoiceStartOverride } from '@/providers/voice-settings-provider';
import type { VoiceModelState, VoiceProblem } from '@/tauri/voice';
import { formatVoiceDuration, formatVoiceProblemMessage } from './voice-copy';

/**
 * Mic trigger in the composer toolbar (sits between the model control and
 * submit square). When a local model is downloading and the menu is closed,
 * renders a circular progress ring on the mic and compact percentage beside it.
 */
export function VoiceButton({
  ready,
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
  ready: boolean;
  active: boolean;
  finishing: boolean;
  disabled?: boolean;
  menuOpen: boolean;
  menuReason: VoiceMenuReason;
  activeDownload: VoiceModelState | null;
  onMenuOpenChange: (open: boolean) => void;
  onClick: () => void;
  onStartDictation: (override?: VoiceStartOverride) => void;
  onOpenVoiceSettings: () => void;
}) {
  const showRing = Boolean(activeDownload && !active);
  const showPercent = Boolean(showRing && !menuOpen);
  const percent =
    activeDownload && activeDownload.total_bytes > 0
      ? Math.min(100, Math.round((activeDownload.bytes_downloaded / activeDownload.total_bytes) * 100))
      : 0;
  const ringRadius = 12.5;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringDashOffset = ringCircumference * (1 - percent / 100);

  const label = active
    ? finishing
      ? t`Finishing`
      : t`Finish`
    : ready
      ? t`Dictate`
      : showRing && activeDownload
        ? activeDownload.id === 'en'
          ? t`Downloading English`
          : t`Downloading Multilingual`
        : t`Set up voice dictation`;

  const button = (
    <NamedTooltip label={label} shortcut={ready && !active && !menuOpen ? 'dictate' : undefined}>
      <Button
        aria-expanded={menuOpen}
        aria-label={label}
        aria-pressed={active}
        className={cn(
          'relative size-7 shrink-0',
          active
            ? 'rounded-lg bg-primary text-primary-foreground hover:bg-primary/90'
            : menuOpen
              ? 'rounded-md bg-menu-highlight text-foreground hover:bg-menu-highlight'
              : 'rounded-md text-muted-foreground hover:bg-hover hover:text-foreground',
        )}
        data-slot="composer-voice-button"
        disabled={disabled || finishing}
        onClick={onClick}
        onMouseDown={(event) => event.preventDefault()}
        size="icon-sm"
        type="button"
        variant={active ? 'default' : 'ghost'}
      >
        {showRing ? (
          <svg
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 -rotate-90"
            height="28"
            viewBox="0 0 28 28"
            width="28"
          >
            <circle
              className="text-border"
              cx="14"
              cy="14"
              fill="none"
              r={ringRadius}
              stroke="currentColor"
              strokeWidth="1.5"
            />
            <circle
              className="text-primary transition-[stroke-dashoffset] duration-150"
              cx="14"
              cy="14"
              fill="none"
              r={ringRadius}
              stroke="currentColor"
              strokeDasharray={ringCircumference}
              strokeDashoffset={ringDashOffset}
              strokeLinecap="round"
              strokeWidth="1.5"
            />
          </svg>
        ) : null}
        {finishing ? (
          <Loader2Icon className="size-4 animate-spin" />
        ) : (
          <MicIcon className="size-4" />
        )}
      </Button>
    </NamedTooltip>
  );

  return (
    <span className="mx-0.5 inline-flex shrink-0 items-center gap-1.5">
      {showPercent ? (
        <span
          className="text-meta text-foreground tabular-nums"
          data-slot="composer-voice-percent"
        >
          {percent}%
        </span>
      ) : null}
      <VoiceMenu
        onOpenChange={onMenuOpenChange}
        onOpenVoiceSettings={onOpenVoiceSettings}
        onStartDictation={onStartDictation}
        open={menuOpen}
        reason={menuReason}
      >
        {button}
      </VoiceMenu>
    </span>
  );
}

/**
 * Replaces the right-side model chip while listening or finishing:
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
      className="flex shrink-0 items-center gap-1.5"
      data-slot="composer-voice-listening"
    >
      <VoiceLevelMeter active={!finishing} levels={levels} />
      <span className="min-w-9 text-right text-meta text-foreground tabular-nums">
        {finishing ? t`Finishing` : formatVoiceDuration(elapsedMs)}
      </span>
      <NamedTooltip label={t`Discard`}>
        <Button
          aria-label={t`Discard`}
          className="size-7 rounded-md text-muted-foreground hover:bg-hover hover:text-foreground"
          disabled={finishing}
          onClick={onDiscard}
          onMouseDown={(event) => event.preventDefault()}
          size="icon-sm"
          type="button"
          variant="ghost"
        >
          <CloseIcon className="size-4" />
        </Button>
      </NamedTooltip>
    </div>
  );
}

/**
 * Compact inline toolbar notice for voice recovery problems or "{term} added · Undo".
 */
export function VoiceInlineNotice({
  problem,
  addedTerm,
  retryDisabled = false,
  onRetry,
  onOpenVoiceSettings,
  onUndoTerm,
  onDismiss,
}: {
  problem: VoiceProblem | null;
  addedTerm: { term: string } | null;
  retryDisabled?: boolean;
  onRetry: () => void;
  onOpenVoiceSettings: () => void;
  onUndoTerm: () => void;
  onDismiss: () => void;
}) {
  if (addedTerm) {
    const term = addedTerm.term;
    return (
      <div
        className="flex min-w-0 items-center gap-1.5 px-1 text-meta text-foreground"
        data-slot="composer-voice-notice"
        role="status"
      >
        <CheckIcon aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
        <span className="truncate">{t`${term} added`}</span>
        <button
          className="shrink-0 rounded px-1.5 py-0.5 font-medium text-muted-foreground hover:bg-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
          className="shrink-0 rounded font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          onClick={onOpenVoiceSettings}
          type="button"
        >
          {t`Voice settings`}
        </button>
      ) : problem.code === 'elevenlabs_quota_exceeded' ? (
        <a
          className="inline-flex shrink-0 items-center gap-1 rounded font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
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
          className="shrink-0 rounded font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-50"
          disabled={retryDisabled}
          onClick={onRetry}
          type="button"
        >
          {problem.code === 'insufficient_space' ? t`Retry` : t`Try again`}
        </button>
      ) : null}
      <button
        aria-label={t`Dismiss`}
        className="inline-flex shrink-0 items-center justify-center rounded p-0.5 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        onClick={onDismiss}
        type="button"
      >
        <CloseIcon className="size-3.5" />
      </button>
    </div>
  );
}
