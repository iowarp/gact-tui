import { t } from '@lingui/core/macro';
import { vocab } from '@/lib/brand-vocabulary';
import type {
  VoiceElevenLabsRemoveResult,
  VoiceElevenLabsSaveResult,
  VoiceModelState,
  VoicePlatform,
  VoiceProblem,
} from '@/tauri/voice';

export function formatVoiceBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return t`0 MB`;
  const gb = 1_000_000_000;
  const mb = 1_000_000;
  if (bytes >= gb) {
    const value = (bytes / gb).toFixed(1);
    return t`${value} GB`;
  }
  const value = Math.max(1, Math.round(bytes / mb));
  return t`${value} MB`;
}

export function formatVoiceSpeed(bytesPerSecond: number | null): string | null {
  if (bytesPerSecond === null || !Number.isFinite(bytesPerSecond) || bytesPerSecond <= 0) {
    return null;
  }
  const mbps = (bytesPerSecond / 1_000_000).toFixed(1);
  return t`${mbps} MB/s`;
}

export function formatVoiceEta(
  bytesDownloaded: number,
  totalBytes: number,
  bytesPerSecond: number | null,
): string | null {
  if (
    bytesPerSecond === null ||
    !Number.isFinite(bytesPerSecond) ||
    bytesPerSecond <= 0 ||
    !Number.isFinite(totalBytes) ||
    totalBytes <= bytesDownloaded
  ) {
    return null;
  }
  const remainingSeconds = Math.max(1, Math.ceil((totalBytes - bytesDownloaded) / bytesPerSecond));
  if (remainingSeconds < 60) {
    return t`${remainingSeconds} s left`;
  }
  const minutes = Math.ceil(remainingSeconds / 60);
  return t`${minutes} min left`;
}

export function formatVoiceDuration(elapsedMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(elapsedMs / 1000));
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function formatVoiceProblemMessage(problem: VoiceProblem): string {
  switch (problem.code) {
    case 'mic_permission_denied':
      return t`Microphone access is off.`;
    case 'no_microphone':
      return t`No microphone found.`;
    case 'insecure_context':
      return t`The microphone needs a secure address (https).`;
    case 'insufficient_space': {
      const needed = formatVoiceBytes(problem.required_bytes ?? 1_100_000_000);
      return t`Needs ${needed} free.`;
    }
    case 'download_interrupted':
      return t`Couldn't download the voice model.`;
    case 'helper_stopped':
    case 'capture_failed':
      return t`Dictation stopped. Your text is still here.`;
    case 'elevenlabs_key_rejected':
      return t`ElevenLabs didn't accept this key.`;
    case 'elevenlabs_quota_exceeded':
      return t`Your ElevenLabs credit is used up.`;
    case 'elevenlabs_unreachable':
      return problem.message?.trim() || t`ElevenLabs can't be reached.`;
    case 'nothing_heard':
      return t`Nothing was heard.`;
    case 'capture_superseded':
      return '';
  }
}

export function formatModelError(model: VoiceModelState): string {
  if (model.error_code === 'insufficient_space') {
    const needed = formatVoiceBytes(model.required_bytes ?? 1_100_000_000);
    return t`Needs ${needed} free.`;
  }
  if (model.error_code === 'checksum_mismatch') {
    return t`The download was damaged`;
  }
  if (model.error_code === 'network_interrupted') {
    return t`The connection dropped`;
  }
  return model.error_message?.trim() || t`Couldn't download the voice model.`;
}

export function formatModelActionError(error: {
  action: 'cancel' | 'remove';
  message: string | null;
}): string {
  if (error.message?.trim()) return error.message.trim();
  if (error.action === 'cancel') return t`Couldn't cancel the download.`;
  return t`Couldn't remove the voice model.`;
}

export function formatElevenLabsSaveError(
  result: Extract<VoiceElevenLabsSaveResult, { ok: false }>,
): string {
  const product = vocab.product;
  switch (result.code) {
    case 'quota_exceeded':
      return t`Your ElevenLabs credit is used up.`;
    case 'key_rejected':
      return t`ElevenLabs didn't accept this key.`;
    case 'rate_limited':
      return t`ElevenLabs is temporarily rate-limiting requests. Try again shortly.`;
    case 'machine_only':
      return t`The ElevenLabs API key can only be changed from the machine running ${product}.`;
    case 'vault_locked':
      return t`Unlock your ${product} vault before changing the ElevenLabs API key.`;
    case 'unreachable':
      return t`ElevenLabs can't be reached.`;
  }
}

export function formatElevenLabsRemoveError(
  result: Extract<VoiceElevenLabsRemoveResult, { ok: false }>,
): string {
  const product = vocab.product;
  switch (result.code) {
    case 'machine_only':
      return t`The ElevenLabs API key can only be changed from the machine running ${product}.`;
    case 'vault_locked':
      return t`Unlock your ${product} vault before changing the ElevenLabs API key.`;
    case 'unreachable':
      return t`Couldn't remove the ElevenLabs API key right now.`;
  }
}

export function formatMicPermissionGuidance(platform: VoicePlatform | 'browser'): string {
  switch (platform) {
    case 'macos':
    case 'windows':
      return t`Allow it in system settings, then press the mic again.`;
    case 'linux':
      return t`Allow microphone access in your system audio settings, then press the mic again.`;
    case 'browser':
      return t`Allow it for this site in your browser, then press the mic again.`;
  }
}
