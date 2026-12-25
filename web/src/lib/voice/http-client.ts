import { scheduleBackgroundRead } from '@/lib/background-read-scheduler';
import type {
  VoiceElevenLabsRemoveResult,
  VoiceElevenLabsSaveResult,
  VoiceElevenLabsTokenResult,
} from '@/tauri/voice';

export interface VoiceHttpConfig {
  endpoint: string;
  token?: string;
}

interface GactErrorEnvelope {
  error?: {
    error?: string;
    message?: string;
    recoverable?: boolean;
  };
}

function buildHeaders(token?: string, jsonBody = false): Record<string, string> {
  const headers: Record<string, string> = {};
  if (jsonBody) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

function voiceUrl(endpoint: string, path: string): string {
  return `${endpoint.replace(/\/+$/u, '')}${path}`;
}

async function readErrorEnvelope(response: Response): Promise<{ code?: string; message?: string }> {
  try {
    const body = (await response.json()) as GactErrorEnvelope;
    return {
      code: body?.error?.error,
      message: body?.error?.message,
    };
  } catch {
    return {};
  }
}

export interface VoiceHttpStatusResult {
  has_key: boolean;
  error_code?: 'vault_locked' | 'unreachable';
  message?: string;
}

export async function httpVoiceStatus(
  config: VoiceHttpConfig & { signal?: AbortSignal },
): Promise<VoiceHttpStatusResult> {
  return scheduleBackgroundRead(
    config.endpoint,
    config.signal,
    async () => {
      const response = await fetch(voiceUrl(config.endpoint, '/v1/voice'), {
        method: 'GET',
        headers: buildHeaders(config.token),
        signal: config.signal,
      });
      if (!response.ok) {
        const { code, message } = await readErrorEnvelope(response);
        if (
          code === 'vault_locked' ||
          code === 'secret_store_policy_blocked' ||
          response.status === 423 ||
          response.status === 409
        ) {
          return { has_key: false, error_code: 'vault_locked', message };
        }
        return { has_key: false, error_code: 'unreachable', message };
      }
      const data = (await response.json()) as { has_key?: unknown };
      return { has_key: data.has_key === true };
    },
    'normal',
  );
}

export async function httpVoiceSaveKey(
  config: VoiceHttpConfig,
  key: string,
): Promise<VoiceElevenLabsSaveResult> {
  try {
    const response = await fetch(voiceUrl(config.endpoint, '/v1/voice/key'), {
      method: 'PUT',
      headers: buildHeaders(config.token, true),
      body: JSON.stringify({ key }),
    });
    if (response.ok) {
      return { ok: true };
    }
    const { code, message } = await readErrorEnvelope(response);
    if (code === 'voice_quota_exceeded' || response.status === 402) {
      return { ok: false, code: 'quota_exceeded', message };
    }
    if (code === 'voice_key_machine_only') {
      return { ok: false, code: 'machine_only', message };
    }
    if (
      code === 'vault_locked' ||
      code === 'secret_store_policy_blocked' ||
      response.status === 423 ||
      response.status === 409
    ) {
      return { ok: false, code: 'vault_locked', message };
    }
    if (code === 'voice_rate_limited' || response.status === 429) {
      return { ok: false, code: 'rate_limited', message };
    }
    if (code === 'voice_key_rejected' || code === 'validation_error' || response.status === 422) {
      return { ok: false, code: 'key_rejected', message };
    }
    return { ok: false, code: 'unreachable', message };
  } catch {
    return { ok: false, code: 'unreachable' };
  }
}

export async function httpVoiceRemoveKey(
  config: VoiceHttpConfig,
): Promise<VoiceElevenLabsRemoveResult> {
  try {
    const response = await fetch(voiceUrl(config.endpoint, '/v1/voice/key'), {
      method: 'DELETE',
      headers: buildHeaders(config.token),
    });
    if (response.ok) {
      return { ok: true };
    }
    const { code, message } = await readErrorEnvelope(response);
    if (code === 'voice_key_machine_only') {
      return { ok: false, code: 'machine_only', message };
    }
    if (
      code === 'vault_locked' ||
      code === 'secret_store_policy_blocked' ||
      response.status === 423 ||
      response.status === 409
    ) {
      return { ok: false, code: 'vault_locked', message };
    }
    return { ok: false, code: 'unreachable', message };
  } catch {
    return { ok: false, code: 'unreachable' };
  }
}

export const VOICE_HTTP_TOKEN_TIMEOUT_MS = 10_000;

export async function httpVoiceToken(
  config: VoiceHttpConfig & { timeoutMs?: number; signal?: AbortSignal },
): Promise<VoiceElevenLabsTokenResult> {
  const timeoutMs = config.timeoutMs ?? VOICE_HTTP_TOKEN_TIMEOUT_MS;
  const controller = new AbortController();
  const externalSignal = config.signal;
  const onExternalAbort = () => controller.abort();
  if (externalSignal) {
    if (externalSignal.aborted) {
      return { ok: false, code: 'unreachable' };
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer =
    timeoutMs > 0 && Number.isFinite(timeoutMs)
      ? setTimeout(() => controller.abort(), timeoutMs)
      : null;

  try {
    const response = await fetch(voiceUrl(config.endpoint, '/v1/voice/token'), {
      method: 'POST',
      headers: buildHeaders(config.token),
      signal: controller.signal,
    });
    if (response.ok) {
      const data = (await response.json()) as { token?: unknown };
      if (typeof data.token === 'string' && data.token.length > 0) {
        return { ok: true, token: data.token };
      }
      return { ok: false, code: 'unreachable' };
    }
    const { code, message } = await readErrorEnvelope(response);
    if (code === 'voice_key_missing' || response.status === 404) {
      return { ok: false, code: 'no_key', message };
    }
    if (code === 'voice_key_rejected' || response.status === 422) {
      return { ok: false, code: 'key_rejected', message };
    }
    if (code === 'voice_quota_exceeded' || response.status === 402) {
      return { ok: false, code: 'quota_exceeded', message };
    }
    if (code === 'voice_rate_limited' || response.status === 429) {
      return { ok: false, code: 'rate_limited', message };
    }
    if (
      code === 'vault_locked' ||
      code === 'secret_store_policy_blocked' ||
      response.status === 423 ||
      response.status === 409
    ) {
      return { ok: false, code: 'vault_locked', message };
    }
    return { ok: false, code: 'unreachable', message };
  } catch {
    return { ok: false, code: 'unreachable' };
  } finally {
    if (timer !== null) clearTimeout(timer);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}
