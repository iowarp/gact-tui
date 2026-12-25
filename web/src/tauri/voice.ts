import { Channel, invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { inTauri } from '@/lib/transport/tauri-runtime';

export type VoiceModelId = 'en' | 'ml';

export type VoiceModelPhase =
  | 'not_installed'
  | 'downloading'
  | 'checking'
  | 'unpacking'
  | 'ready'
  | 'failed';

export type VoiceModelErrorCode =
  | 'network_interrupted'
  | 'checksum_mismatch'
  | 'insufficient_space'
  | 'unpack_failed'
  | 'unknown';

export interface VoiceModelState {
  id: VoiceModelId;
  phase: VoiceModelPhase;
  bytes_downloaded: number;
  total_bytes: number;
  bytes_per_second: number | null;
  error_code: VoiceModelErrorCode | null;
  required_bytes: number | null;
  error_message: string | null;
}

export interface VoiceInputDevice {
  id: string;
  name: string;
  is_default: boolean;
}

export type VoicePermissionStatus = 'granted' | 'denied' | 'undetermined' | 'unsupported';
export type VoicePlatform = 'windows' | 'macos' | 'linux';
export type VoiceMediaControlMode = 'pause' | 'mute';

export interface VoiceDevicesResult {
  devices: VoiceInputDevice[];
  permission: VoicePermissionStatus;
  platform: VoicePlatform;
  media_control_mode: VoiceMediaControlMode;
}

export type VoiceProblemCode =
  | 'mic_permission_denied'
  | 'no_microphone'
  | 'insecure_context'
  | 'download_interrupted'
  | 'insufficient_space'
  | 'helper_stopped'
  | 'elevenlabs_key_rejected'
  | 'elevenlabs_quota_exceeded'
  | 'elevenlabs_unreachable'
  | 'nothing_heard'
  | 'capture_failed'
  | 'capture_superseded';

export interface VoiceProblem {
  code: VoiceProblemCode;
  message?: string;
  required_bytes?: number;
}

export type VoiceStartResult =
  | { ok: true; using_default_fallback: boolean }
  | { ok: false; problem: VoiceProblem };

export type VoiceCaptureChunk =
  | { kind: 'audio'; pcm16_base64: string; level: number }
  | { kind: 'level'; level: number }
  | { kind: 'problem'; problem: VoiceProblem };

export interface VoiceElevenLabsStatus {
  has_key: boolean;
}

export type VoiceElevenLabsSaveResult =
  | { ok: true }
  | {
      ok: false;
      code:
        | 'key_rejected'
        | 'quota_exceeded'
        | 'rate_limited'
        | 'machine_only'
        | 'vault_locked'
        | 'unreachable';
      message?: string;
    };

export type VoiceElevenLabsRemoveResult =
  | { ok: true }
  | { ok: false; code: 'machine_only' | 'vault_locked' | 'unreachable'; message?: string };

export type VoiceElevenLabsTokenResult =
  | { ok: true; token: string }
  | {
      ok: false;
      code:
        | 'no_key'
        | 'key_rejected'
        | 'quota_exceeded'
        | 'rate_limited'
        | 'vault_locked'
        | 'unreachable';
      message?: string;
    };

export interface VoiceLocalStartArgs {
  sessionId: string;
  modelId: VoiceModelId;
  language: string | null;
  hotwords: string[];
  strength: number;
  deviceId: string | null;
  pauseMedia: boolean;
  threads: number;
  keepLoadedMinutes: number;
}

export interface VoiceCaptureStartArgs {
  sessionId: string;
  deviceId: string | null;
  pauseMedia: boolean;
  mode: 'pcm' | 'level_only';
  onChunk: (chunk: VoiceCaptureChunk) => void;
}

export interface VoiceLocalTextEvent {
  session_id: string;
  text: string;
}

export interface VoiceLevelEvent {
  session_id: string;
  level: number;
}

export interface VoiceLocalProblemEvent {
  session_id: string;
  problem: VoiceProblem;
}

export const VOICE_EVENTS = {
  modelProgress: 'clio:voice-model-progress',
  localText: 'clio:voice-local-text',
  level: 'clio:voice-level',
  localProblem: 'clio:voice-local-problem',
} as const;

export function isDesktopVoiceAvailable(): boolean {
  return inTauri();
}

export async function voiceModelsStatus(): Promise<VoiceModelState[]> {
  if (!inTauri()) return [];
  return invoke<VoiceModelState[]>('voice_models_status');
}

export async function voiceModelDownload(modelId: VoiceModelId): Promise<void> {
  if (!inTauri()) return;
  await invoke('voice_model_download', { modelId });
}

export async function voiceModelCancel(modelId: VoiceModelId): Promise<void> {
  if (!inTauri()) return;
  await invoke('voice_model_cancel', { modelId });
}

export async function voiceModelRemove(modelId: VoiceModelId): Promise<void> {
  if (!inTauri()) return;
  await invoke('voice_model_remove', { modelId });
}

export async function voiceListDevices(): Promise<VoiceDevicesResult | null> {
  if (!inTauri()) return null;
  return invoke<VoiceDevicesResult>('voice_list_devices');
}

export async function voiceOpenMicSettings(): Promise<void> {
  if (!inTauri()) return;
  await invoke('voice_open_mic_settings');
}

export async function voiceLocalStart(args: VoiceLocalStartArgs): Promise<VoiceStartResult> {
  if (!inTauri()) {
    return { ok: false, problem: { code: 'capture_failed' } };
  }
  return invoke<VoiceStartResult>('voice_local_start', {
    sessionId: args.sessionId,
    modelId: args.modelId,
    language: args.language,
    hotwords: args.hotwords,
    strength: args.strength,
    deviceId: args.deviceId,
    pauseMedia: args.pauseMedia,
    threads: args.threads,
    keepLoadedMinutes: args.keepLoadedMinutes,
  });
}

export async function voiceLocalFinish(sessionId: string): Promise<{ text: string }> {
  if (!inTauri()) return { text: '' };
  return invoke<{ text: string }>('voice_local_finish', { sessionId });
}

export async function voiceLocalDiscard(sessionId: string): Promise<void> {
  if (!inTauri()) return;
  await invoke('voice_local_discard', { sessionId });
}

export async function voiceCaptureStart(args: VoiceCaptureStartArgs): Promise<VoiceStartResult> {
  if (!inTauri()) {
    return { ok: false, problem: { code: 'capture_failed' } };
  }
  const onChunk = new Channel<VoiceCaptureChunk>();
  onChunk.onmessage = args.onChunk;
  return invoke<VoiceStartResult>('voice_capture_start', {
    sessionId: args.sessionId,
    deviceId: args.deviceId,
    pauseMedia: args.pauseMedia,
    mode: args.mode,
    onChunk,
  });
}

export async function voiceCaptureStop(sessionId: string): Promise<void> {
  if (!inTauri()) return;
  await invoke('voice_capture_stop', { sessionId });
}

export async function voiceElevenLabsStatus(): Promise<VoiceElevenLabsStatus> {
  if (!inTauri()) return { has_key: false };
  return invoke<VoiceElevenLabsStatus>('voice_elevenlabs_status');
}

export async function voiceElevenLabsSaveKey(apiKey: string): Promise<VoiceElevenLabsSaveResult> {
  if (!inTauri()) return { ok: false, code: 'unreachable' };
  return invoke<VoiceElevenLabsSaveResult>('voice_elevenlabs_save_key', { apiKey });
}

export async function voiceElevenLabsRemoveKey(): Promise<void> {
  if (!inTauri()) return;
  await invoke('voice_elevenlabs_remove_key');
}

export async function voiceElevenLabsToken(): Promise<VoiceElevenLabsTokenResult> {
  if (!inTauri()) return { ok: false, code: 'unreachable' };
  return invoke<VoiceElevenLabsTokenResult>('voice_elevenlabs_token');
}

export async function listenVoiceModelProgress(
  handler: (state: VoiceModelState) => void,
): Promise<UnlistenFn> {
  if (!inTauri()) return () => {};
  return listen<VoiceModelState>(VOICE_EVENTS.modelProgress, (event) => handler(event.payload));
}

export async function listenVoiceLocalText(
  handler: (payload: VoiceLocalTextEvent) => void,
): Promise<UnlistenFn> {
  if (!inTauri()) return () => {};
  return listen<VoiceLocalTextEvent>(VOICE_EVENTS.localText, (event) => handler(event.payload));
}

export async function listenVoiceLevel(
  handler: (payload: VoiceLevelEvent) => void,
): Promise<UnlistenFn> {
  if (!inTauri()) return () => {};
  return listen<VoiceLevelEvent>(VOICE_EVENTS.level, (event) => handler(event.payload));
}

export async function listenVoiceLocalProblem(
  handler: (payload: VoiceLocalProblemEvent) => void,
): Promise<UnlistenFn> {
  if (!inTauri()) return () => {};
  return listen<VoiceLocalProblemEvent>(VOICE_EVENTS.localProblem, (event) =>
    handler(event.payload),
  );
}
