import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from 'react';
import {
  isDesktopVoiceAvailable,
  listenVoiceModelProgress,
  voiceCaptureStart,
  voiceCaptureStop,
  voiceElevenLabsRemoveKey,
  voiceElevenLabsSaveKey,
  voiceElevenLabsStatus,
  voiceElevenLabsToken,
  voiceListDevices,
  voiceModelCancel,
  voiceModelDownload,
  voiceModelRemove,
  voiceModelsStatus,
  voiceOpenMicSettings,
  type VoiceCaptureChunk,
  type VoiceElevenLabsRemoveResult,
  type VoiceElevenLabsSaveResult,
  type VoiceElevenLabsTokenResult,
  type VoiceInputDevice,
  type VoiceMediaControlMode,
  type VoiceModelId,
  type VoiceModelState,
  type VoicePermissionStatus,
  type VoicePlatform,
  type VoiceProblem,
} from '@/tauri/voice';
import {
  listBrowserAudioDevices,
  startBrowserAudioCapture,
} from '@/lib/voice/browser-capture';
import { DesktopLocalVoiceEngine, startDesktopCaptureAudio } from '@/lib/voice/desktop-engine';
import { ElevenLabsVoiceEngine } from '@/lib/voice/elevenlabs';
import {
  httpVoiceRemoveKey,
  httpVoiceSaveKey,
  httpVoiceStatus,
  httpVoiceToken,
} from '@/lib/voice/http-client';
import {
  DEFAULT_VOICE_SETTINGS,
  VOICE_MODEL_METADATA,
  type VoiceEngine,
  type VoiceEngineKind,
  type VoiceSettings,
  type VoiceStrength,
  type VoiceTerm,
} from '@/lib/voice/types';
import { useConnectionSettings } from './connection-provider';

const STORAGE_KEY = 'clio.voice.v1';

function emptyModelState(id: VoiceModelId): VoiceModelState {
  return {
    id,
    phase: 'not_installed',
    bytes_downloaded: 0,
    total_bytes: VOICE_MODEL_METADATA[id].downloadBytes,
    bytes_per_second: null,
    error_code: null,
    required_bytes: null,
    error_message: null,
  };
}

function defaultModelsMap(): Record<VoiceModelId, VoiceModelState> {
  return {
    en: emptyModelState('en'),
    ml: emptyModelState('ml'),
  };
}

function parseVoiceSettings(raw: string | null): VoiceSettings {
  if (!raw) return DEFAULT_VOICE_SETTINGS;
  try {
    const data = JSON.parse(raw) as Record<string, unknown>;
    const engine: VoiceEngineKind =
      data.engine === 'elevenlabs' || data.engine === 'local'
        ? data.engine
        : DEFAULT_VOICE_SETTINGS.engine;
    const model: VoiceModelId = data.model === 'ml' ? 'ml' : 'en';
    const strength: VoiceStrength =
      data.strength === 'off' ||
      data.strength === 'light' ||
      data.strength === 'normal' ||
      data.strength === 'strong'
        ? data.strength
        : DEFAULT_VOICE_SETTINGS.strength;
    const rawTerms = Array.isArray(data.terms) ? data.terms : [];
    const terms: VoiceTerm[] = rawTerms
      .filter((entry): entry is Record<string, unknown> => Boolean(entry && typeof entry === 'object'))
      .map((entry, idx) => ({
        id: typeof entry.id === 'string' && entry.id ? entry.id : `term-${idx}`,
        term: typeof entry.term === 'string' ? entry.term : '',
        sounds: Array.isArray(entry.sounds)
          ? entry.sounds.filter((s): s is string => typeof s === 'string')
          : [],
      }))
      .filter((entry) => entry.term.trim().length > 0);

    return {
      engine,
      model,
      language: typeof data.language === 'string' && data.language ? data.language : null,
      deviceId: typeof data.deviceId === 'string' && data.deviceId ? data.deviceId : null,
      deviceName: typeof data.deviceName === 'string' && data.deviceName ? data.deviceName : null,
      strength,
      sessionNames:
        typeof data.sessionNames === 'boolean'
          ? data.sessionNames
          : DEFAULT_VOICE_SETTINGS.sessionNames,
      pushToTalk:
        typeof data.pushToTalk === 'boolean' ? data.pushToTalk : DEFAULT_VOICE_SETTINGS.pushToTalk,
      pauseMedia:
        typeof data.pauseMedia === 'boolean' ? data.pauseMedia : DEFAULT_VOICE_SETTINGS.pauseMedia,
      holdMs:
        typeof data.holdMs === 'number' && Number.isFinite(data.holdMs)
          ? Math.max(50, Math.min(2000, Math.round(data.holdMs)))
          : DEFAULT_VOICE_SETTINGS.holdMs,
      keepLoadedMinutes:
        typeof data.keepLoadedMinutes === 'number' && Number.isFinite(data.keepLoadedMinutes)
          ? Math.max(0, Math.min(120, Math.round(data.keepLoadedMinutes)))
          : DEFAULT_VOICE_SETTINGS.keepLoadedMinutes,
      threads:
        typeof data.threads === 'number' && Number.isFinite(data.threads)
          ? Math.max(1, Math.min(16, Math.round(data.threads)))
          : DEFAULT_VOICE_SETTINGS.threads,
      terms,
    };
  } catch {
    return DEFAULT_VOICE_SETTINGS;
  }
}

function readStoredSettings(): VoiceSettings {
  if (typeof window === 'undefined') return DEFAULT_VOICE_SETTINGS;
  try {
    return parseVoiceSettings(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return DEFAULT_VOICE_SETTINGS;
  }
}

export interface MicTestResult {
  ok: true;
  usingDefaultFallback: boolean;
  stop: () => Promise<void>;
}

export interface VoiceModelActionError {
  action: 'cancel' | 'remove';
  message: string | null;
}

export interface VoiceStartOverride {
  engine?: VoiceEngineKind;
  model?: VoiceModelId;
}

function isModelBusyPhase(phase: VoiceModelState['phase']): boolean {
  return phase === 'downloading' || phase === 'checking' || phase === 'unpacking';
}

function extractBridgeErrorMessage(error: unknown): string | null {
  if (typeof error === 'string') {
    const trimmed = error.trim();
    return trimmed || null;
  }
  if (error instanceof Error) {
    const trimmed = error.message.trim();
    return trimmed || null;
  }
  if (error && typeof error === 'object' && 'message' in error) {
    const message = (error as { message?: unknown }).message;
    if (typeof message === 'string' && message.trim()) {
      return message.trim();
    }
  }
  return null;
}

export interface VoiceSettingsContextValue {
  desktop: boolean;
  settings: VoiceSettings;
  /** Effective engine: always `'elevenlabs'` in a browser, user's selection on desktop. */
  effectiveEngine: VoiceEngineKind;
  models: Record<VoiceModelId, VoiceModelState>;
  cancellingModels: Record<VoiceModelId, boolean>;
  modelActionErrors: Record<VoiceModelId, VoiceModelActionError | null>;
  activeDownload: VoiceModelState | null;
  hasElevenLabsKey: boolean;
  elevenLabsStatusError: 'vault_locked' | null;
  devices: readonly VoiceInputDevice[];
  micPermission: VoicePermissionStatus;
  platform: VoicePlatform | 'browser';
  mediaControlMode: VoiceMediaControlMode | null;
  /** True when dictation is configured and ready to record immediately. */
  isReady: boolean;
  /** True when the preferred microphone is no longer plugged in. */
  preferredDeviceMissing: boolean;
  updateSettings: (patch: Partial<VoiceSettings>) => void;
  addTerm: (term: string, sounds?: readonly string[]) => VoiceTerm;
  updateTerm: (id: string, patch: { term?: string; sounds?: string[] }) => void;
  removeTerm: (id: string) => void;
  restoreTerms: (terms: VoiceTerm[]) => void;
  refreshDevices: () => Promise<void>;
  downloadModel: (modelId: VoiceModelId) => Promise<void>;
  cancelModelDownload: (modelId: VoiceModelId) => Promise<void>;
  removeModel: (modelId: VoiceModelId) => Promise<void>;
  saveElevenLabsKey: (apiKey: string) => Promise<VoiceElevenLabsSaveResult>;
  removeElevenLabsKey: () => Promise<VoiceElevenLabsRemoveResult>;
  fetchElevenLabsToken: () => Promise<VoiceElevenLabsTokenResult>;
  openMicSettings: () => Promise<void>;
  createEngine: (override?: VoiceStartOverride) => VoiceEngine;
  startMicTest: (
    onLevel: (level: number) => void,
    onProblem?: (problem: VoiceProblem) => void,
  ) => Promise<MicTestResult | { ok: false; problem: VoiceProblem }>;
}

const VoiceSettingsContext = createContext<VoiceSettingsContextValue | null>(null);

export function VoiceSettingsProvider({ children }: PropsWithChildren) {
  const desktop = isDesktopVoiceAvailable();
  const { settings: connection } = useConnectionSettings();
  const [settings, setSettings] = useState<VoiceSettings>(readStoredSettings);
  const [models, setModels] = useState<Record<VoiceModelId, VoiceModelState>>(defaultModelsMap);
  const [cancellingModels, setCancellingModels] = useState<Record<VoiceModelId, boolean>>({
    en: false,
    ml: false,
  });
  const [modelActionErrors, setModelActionErrors] = useState<
    Record<VoiceModelId, VoiceModelActionError | null>
  >({
    en: null,
    ml: null,
  });
  const [hasElevenLabsKey, setHasElevenLabsKey] = useState(false);

  const modelProgressSeqRef = useRef<Record<VoiceModelId, number>>({ en: 0, ml: 0 });
  const modelOpSeqRef = useRef<Record<VoiceModelId, number>>({ en: 0, ml: 0 });
  const optimisticDownloadRef = useRef<Record<VoiceModelId, boolean>>({ en: false, ml: false });
  const [elevenLabsStatusError, setElevenLabsStatusError] = useState<'vault_locked' | null>(null);
  const [devices, setDevices] = useState<VoiceInputDevice[]>([]);
  const [micPermission, setMicPermission] = useState<VoicePermissionStatus>('undetermined');
  const [platform, setPlatform] = useState<VoicePlatform | 'browser'>(
    desktop ? 'windows' : 'browser',
  );
  const [mediaControlMode, setMediaControlMode] = useState<VoiceMediaControlMode | null>(
    desktop ? 'pause' : null,
  );

  const connectionRef = useRef(connection);
  useEffect(() => {
    connectionRef.current = connection;
  }, [connection]);

  const settingsRef = useRef(settings);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  // Persist settings to localStorage and sync across open windows.
  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
      // Keep in-memory settings when storage is unavailable.
    }
  }, [settings]);

  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY) return;
      setSettings(parseVoiceSettings(event.newValue));
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const refreshDevices = useCallback(async () => {
    if (desktop) {
      try {
        const result = await voiceListDevices();
        if (!result) return;
        setDevices(result.devices);
        setMicPermission(result.permission);
        setPlatform(result.platform);
        setMediaControlMode(result.media_control_mode);
      } catch {
        // Ignore device refresh failures when desktop bridge isn't ready yet.
      }
      return;
    }
    const list = await listBrowserAudioDevices();
    setDevices(list);
    setPlatform('browser');
    setMediaControlMode(null);
  }, [desktop]);

  // Load initial model statuses, ElevenLabs key presence, and input devices.
  useEffect(() => {
    let cancelled = false;
    const loadDesktop = async () => {
      const startProgress = { ...modelProgressSeqRef.current };
      const startOp = { ...modelOpSeqRef.current };
      try {
        const list = await voiceModelsStatus();
        if (cancelled) return;
        setModels((prev) => {
          const next = { ...prev };
          for (const state of list) {
            if (
              (state.id === 'en' || state.id === 'ml') &&
              modelProgressSeqRef.current[state.id] === startProgress[state.id] &&
              modelOpSeqRef.current[state.id] === startOp[state.id]
            ) {
              optimisticDownloadRef.current[state.id] = false;
              next[state.id] = state;
            }
          }
          return next;
        });
      } catch {
        // Desktop command may not be registered in older builds.
      }
      try {
        const status = await voiceElevenLabsStatus();
        if (!cancelled) setHasElevenLabsKey(status.has_key);
      } catch {
        // Ignore status failure.
      }
    };

    const loadBrowser = async () => {
      if (!connection.endpoint) return;
      try {
        const status = await httpVoiceStatus({
          endpoint: connection.endpoint,
          token: connection.token,
        });
        if (!cancelled) {
          setHasElevenLabsKey(status.has_key);
          setElevenLabsStatusError(status.error_code === 'vault_locked' ? 'vault_locked' : null);
        }
      } catch {
        if (!cancelled) {
          setHasElevenLabsKey(false);
          setElevenLabsStatusError(null);
        }
      }
    };

    if (desktop) {
      void loadDesktop();
      void voiceListDevices()
        .then((result) => {
          if (cancelled || !result) return;
          setDevices(result.devices);
          setMicPermission(result.permission);
          setPlatform(result.platform);
          setMediaControlMode(result.media_control_mode);
        })
        .catch(() => {});
    } else {
      void loadBrowser();
      void listBrowserAudioDevices()
        .then((list) => {
          if (cancelled) return;
          setDevices(list);
          setPlatform('browser');
          setMediaControlMode(null);
        })
        .catch(() => {});
    }

    return () => {
      cancelled = true;
    };
  }, [connection.endpoint, connection.token, desktop, refreshDevices]);

  // Subscribe to live model download progress events on desktop.
  useEffect(() => {
    if (!desktop) return undefined;
    let unlisten: (() => void) | undefined;
    let active = true;
    void listenVoiceModelProgress((state) => {
      if (!active) return;
      modelProgressSeqRef.current[state.id] += 1;
      optimisticDownloadRef.current[state.id] = false;
      setModels((prev) => ({
        ...prev,
        [state.id]: state,
      }));
      if (!isModelBusyPhase(state.phase)) {
        setCancellingModels((prev) =>
          prev[state.id] ? { ...prev, [state.id]: false } : prev,
        );
        if (state.phase === 'not_installed' || state.phase === 'ready') {
          setModelActionErrors((prev) =>
            prev[state.id] ? { ...prev, [state.id]: null } : prev,
          );
        }
      }
    }).then((fn) => {
      if (!active) fn();
      else unlisten = fn;
    });
    return () => {
      active = false;
      unlisten?.();
    };
  }, [desktop]);

  // Refresh devices on window focus (e.g. after returning from OS mic settings or plugging in a headset).
  useEffect(() => {
    const onFocus = () => void refreshDevices();
    window.addEventListener('focus', onFocus);
    const mediaDevices = typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined;
    const onDeviceChange = () => void refreshDevices();
    mediaDevices?.addEventListener?.('devicechange', onDeviceChange);
    return () => {
      window.removeEventListener('focus', onFocus);
      mediaDevices?.removeEventListener?.('devicechange', onDeviceChange);
    };
  }, [refreshDevices]);

  const updateSettings = useCallback((patch: Partial<VoiceSettings>) => {
    settingsRef.current = { ...settingsRef.current, ...patch };
    setSettings((current) => {
      const next = { ...current, ...patch };
      settingsRef.current = next;
      return next;
    });
  }, []);

  const addTerm = useCallback((rawTerm: string, rawSounds: readonly string[] = []): VoiceTerm => {
    const term = rawTerm.trim();
    const sounds = rawSounds.map((s) => s.trim()).filter(Boolean);
    const id = `term-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const entry: VoiceTerm = { id, term, sounds };
    setSettings((current) => {
      const existingIndex = current.terms.findIndex(
        (item) => item.term.toLowerCase() === term.toLowerCase(),
      );
      if (existingIndex >= 0) {
        const existing = current.terms[existingIndex]!;
        const mergedSounds = [...new Set([...existing.sounds, ...sounds])];
        const next = [...current.terms];
        next[existingIndex] = { ...existing, term, sounds: mergedSounds };
        return { ...current, terms: next };
      }
      return { ...current, terms: [entry, ...current.terms] };
    });
    return entry;
  }, []);

  const updateTerm = useCallback(
    (id: string, patch: { term?: string; sounds?: string[] }) => {
      setSettings((current) => ({
        ...current,
        terms: current.terms.map((item) =>
          item.id === id
            ? {
                ...item,
                ...(patch.term !== undefined ? { term: patch.term.trim() } : {}),
                ...(patch.sounds !== undefined
                  ? { sounds: patch.sounds.map((s) => s.trim()).filter(Boolean) }
                  : {}),
              }
            : item,
        ),
      }));
    },
    [],
  );

  const removeTerm = useCallback((id: string) => {
    setSettings((current) => ({
      ...current,
      terms: current.terms.filter((item) => item.id !== id),
    }));
  }, []);

  const restoreTerms = useCallback((terms: VoiceTerm[]) => {
    setSettings((current) => ({ ...current, terms }));
  }, []);

  const downloadModel = useCallback(
    async (modelId: VoiceModelId) => {
      if (!desktop) return;
      const startProgressSeq = modelProgressSeqRef.current[modelId];
      const opSeq = ++modelOpSeqRef.current[modelId];
      setCancellingModels((prev) => (prev[modelId] ? { ...prev, [modelId]: false } : prev));
      setModelActionErrors((prev) => (prev[modelId] ? { ...prev, [modelId]: null } : prev));
      setModels((prev) => {
        const current = prev[modelId];
        if (isModelBusyPhase(current.phase)) {
          return prev;
        }
        optimisticDownloadRef.current[modelId] = true;
        return {
          ...prev,
          [modelId]: {
            ...current,
            phase: 'downloading',
            bytes_per_second: null,
            error_code: null,
            required_bytes: null,
            error_message: null,
          },
        };
      });
      try {
        await voiceModelDownload(modelId);
      } catch (error) {
        // Never overwrite newer authoritative progress or a newer user action.
        if (
          modelProgressSeqRef.current[modelId] !== startProgressSeq ||
          modelOpSeqRef.current[modelId] !== opSeq
        ) {
          return;
        }
        const list = await voiceModelsStatus().catch(() => null);
        if (
          modelProgressSeqRef.current[modelId] !== startProgressSeq ||
          modelOpSeqRef.current[modelId] !== opSeq
        ) {
          return;
        }
        const authoritative = list?.find((state) => state.id === modelId) ?? null;
        if (authoritative && authoritative.phase !== 'not_installed') {
          optimisticDownloadRef.current[modelId] = false;
          setModels((prev) => ({
            ...prev,
            [modelId]: authoritative,
          }));
          return;
        }
        optimisticDownloadRef.current[modelId] = false;
        const message = extractBridgeErrorMessage(error);
        setModels((prev) => ({
          ...prev,
          [modelId]: {
            ...(authoritative ?? prev[modelId]),
            phase: 'failed',
            bytes_per_second: null,
            error_code: 'unknown',
            required_bytes: null,
            error_message: message,
          },
        }));
      }
    },
    [desktop],
  );

  const cancelModelDownload = useCallback(
    async (modelId: VoiceModelId) => {
      if (!desktop) return;
      const startProgressSeq = modelProgressSeqRef.current[modelId];
      const opSeq = ++modelOpSeqRef.current[modelId];
      setModelActionErrors((prev) => (prev[modelId] ? { ...prev, [modelId]: null } : prev));
      setCancellingModels((prev) => ({ ...prev, [modelId]: true }));
      try {
        await voiceModelCancel(modelId);
        // Keep model state consistent with native progress: while the native worker
        // is still stopping, wait for its progress event rather than reporting the
        // model absent immediately.
        if (
          modelProgressSeqRef.current[modelId] !== startProgressSeq ||
          modelOpSeqRef.current[modelId] !== opSeq
        ) {
          return;
        }
        const list = await voiceModelsStatus().catch(() => null);
        if (
          modelProgressSeqRef.current[modelId] !== startProgressSeq ||
          modelOpSeqRef.current[modelId] !== opSeq
        ) {
          return;
        }
        const authoritative = list?.find((state) => state.id === modelId) ?? null;
        if (authoritative) {
          optimisticDownloadRef.current[modelId] = false;
          setModels((prev) => ({
            ...prev,
            [modelId]: authoritative,
          }));
          if (!isModelBusyPhase(authoritative.phase)) {
            setCancellingModels((prev) =>
              prev[modelId] ? { ...prev, [modelId]: false } : prev,
            );
          }
        }
      } catch (error) {
        if (modelOpSeqRef.current[modelId] !== opSeq) return;
        setCancellingModels((prev) => (prev[modelId] ? { ...prev, [modelId]: false } : prev));
        const message = extractBridgeErrorMessage(error);
        if (modelProgressSeqRef.current[modelId] === startProgressSeq) {
          const list = await voiceModelsStatus().catch(() => null);
          if (
            modelProgressSeqRef.current[modelId] === startProgressSeq &&
            modelOpSeqRef.current[modelId] === opSeq
          ) {
            const authoritative = list?.find((state) => state.id === modelId) ?? null;
            if (authoritative) {
              optimisticDownloadRef.current[modelId] = false;
              setModels((prev) => ({
                ...prev,
                [modelId]: authoritative,
              }));
            } else if (optimisticDownloadRef.current[modelId]) {
              // Cancel also rejected while only an optimistic downloading state existed:
              // surface a visible retryable failure rather than leaving it stuck.
              optimisticDownloadRef.current[modelId] = false;
              setModels((prev) => ({
                ...prev,
                [modelId]: {
                  ...prev[modelId],
                  phase: 'failed',
                  bytes_per_second: null,
                  error_code: 'unknown',
                  required_bytes: null,
                  error_message: message,
                },
              }));
              return;
            }
          }
        }
        if (modelOpSeqRef.current[modelId] === opSeq) {
          setModelActionErrors((prev) => ({
            ...prev,
            [modelId]: { action: 'cancel', message },
          }));
        }
      }
    },
    [desktop],
  );

  const removeModel = useCallback(
    async (modelId: VoiceModelId) => {
      if (!desktop) return;
      const startProgressSeq = modelProgressSeqRef.current[modelId];
      const opSeq = ++modelOpSeqRef.current[modelId];
      setModelActionErrors((prev) => (prev[modelId] ? { ...prev, [modelId]: null } : prev));
      try {
        await voiceModelRemove(modelId);
        if (
          modelProgressSeqRef.current[modelId] !== startProgressSeq ||
          modelOpSeqRef.current[modelId] !== opSeq
        ) {
          return;
        }
        const list = await voiceModelsStatus().catch(() => null);
        if (
          modelProgressSeqRef.current[modelId] !== startProgressSeq ||
          modelOpSeqRef.current[modelId] !== opSeq
        ) {
          return;
        }
        const authoritative = list?.find((state) => state.id === modelId) ?? null;
        optimisticDownloadRef.current[modelId] = false;
        setModels((prev) => ({
          ...prev,
          [modelId]: authoritative ?? emptyModelState(modelId),
        }));
      } catch (error) {
        if (modelOpSeqRef.current[modelId] !== opSeq) return;
        const message = extractBridgeErrorMessage(error);
        if (modelProgressSeqRef.current[modelId] === startProgressSeq) {
          const list = await voiceModelsStatus().catch(() => null);
          if (
            modelProgressSeqRef.current[modelId] === startProgressSeq &&
            modelOpSeqRef.current[modelId] === opSeq
          ) {
            const authoritative = list?.find((state) => state.id === modelId) ?? null;
            if (authoritative) {
              optimisticDownloadRef.current[modelId] = false;
              setModels((prev) => ({
                ...prev,
                [modelId]: authoritative,
              }));
            }
          }
        }
        if (modelOpSeqRef.current[modelId] === opSeq) {
          setModelActionErrors((prev) => ({
            ...prev,
            [modelId]: { action: 'remove', message },
          }));
        }
      }
    },
    [desktop],
  );

  const saveElevenLabsKey = useCallback(
    async (apiKey: string): Promise<VoiceElevenLabsSaveResult> => {
      const trimmed = apiKey.trim();
      if (!trimmed) return { ok: false, code: 'key_rejected' };
      const result = desktop
        ? await voiceElevenLabsSaveKey(trimmed)
        : await httpVoiceSaveKey(
            { endpoint: connectionRef.current.endpoint, token: connectionRef.current.token },
            trimmed,
          );
      if (result.ok) {
        setHasElevenLabsKey(true);
        setElevenLabsStatusError(null);
      }
      return result;
    },
    [desktop],
  );

  const removeElevenLabsKey = useCallback(async (): Promise<VoiceElevenLabsRemoveResult> => {
    if (desktop) {
      await voiceElevenLabsRemoveKey();
      setHasElevenLabsKey(false);
      return { ok: true };
    }
    const result = await httpVoiceRemoveKey({
      endpoint: connectionRef.current.endpoint,
      token: connectionRef.current.token,
    });
    if (result.ok) {
      setHasElevenLabsKey(false);
      setElevenLabsStatusError(null);
    }
    return result;
  }, [desktop]);

  const fetchElevenLabsToken = useCallback(
    async (options?: { signal?: AbortSignal }): Promise<VoiceElevenLabsTokenResult> => {
      if (desktop) {
        return voiceElevenLabsToken();
      }
      return httpVoiceToken({
        endpoint: connectionRef.current.endpoint,
        token: connectionRef.current.token,
        signal: options?.signal,
      });
    },
    [desktop],
  );

  const openMicSettings = useCallback(async () => {
    if (desktop) {
      await voiceOpenMicSettings();
    }
  }, [desktop]);

  const effectiveEngine: VoiceEngineKind = desktop ? settings.engine : 'elevenlabs';

  const createEngine = useCallback(
    (override?: VoiceStartOverride): VoiceEngine => {
      const current = settingsRef.current;
      const engineKind: VoiceEngineKind = desktop
        ? (override?.engine ?? current.engine)
        : 'elevenlabs';
      if (engineKind === 'local' && desktop) {
        return new DesktopLocalVoiceEngine({
          modelId: override?.model ?? current.model,
          deviceId: current.deviceId,
          pauseMedia: current.pauseMedia,
          threads: current.threads,
          keepLoadedMinutes: current.keepLoadedMinutes,
        });
      }
      return new ElevenLabsVoiceEngine({
        fetchToken: fetchElevenLabsToken,
        startAudio: async (
          onChunk: (chunk: VoiceCaptureChunk) => void,
          startOptions?: { signal?: AbortSignal },
        ) => {
          if (desktop) {
            return startDesktopCaptureAudio({
              deviceId: current.deviceId,
              pauseMedia: current.pauseMedia,
              onChunk,
              signal: startOptions?.signal,
            });
          }
          return startBrowserAudioCapture({
            deviceId: current.deviceId,
            mode: 'pcm',
            onChunk,
            signal: startOptions?.signal,
          });
        },
      });
    },
    [desktop, fetchElevenLabsToken],
  );

  const startMicTest = useCallback(
    async (
      onLevel: (level: number) => void,
      onProblem?: (problem: VoiceProblem) => void,
    ): Promise<MicTestResult | { ok: false; problem: VoiceProblem }> => {
      const current = settingsRef.current;
      const handleChunk = (chunk: VoiceCaptureChunk) => {
        if (chunk.kind === 'level' || chunk.kind === 'audio') {
          onLevel(chunk.level);
        } else if (chunk.kind === 'problem') {
          onProblem?.(chunk.problem);
        }
      };

      if (desktop) {
        const testId = `test-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
        const started = await voiceCaptureStart({
          sessionId: testId,
          deviceId: current.deviceId,
          pauseMedia: false,
          mode: 'level_only',
          onChunk: handleChunk,
        });
        if (!started.ok) return { ok: false, problem: started.problem };
        return {
          ok: true,
          usingDefaultFallback: started.using_default_fallback,
          stop: () => voiceCaptureStop(testId),
        };
      }

      const started = await startBrowserAudioCapture({
        deviceId: current.deviceId,
        mode: 'level_only',
        onChunk: handleChunk,
      });
      if (!started.ok) return { ok: false, problem: started.problem };
      return {
        ok: true,
        usingDefaultFallback: started.handle.usingDefaultFallback,
        stop: started.handle.stop,
      };
    },
    [desktop],
  );

  const activeDownload = useMemo(() => {
    for (const id of ['en', 'ml'] as const) {
      const phase = models[id].phase;
      if (phase === 'downloading' || phase === 'checking' || phase === 'unpacking') {
        return models[id];
      }
    }
    return null;
  }, [models]);

  const isReady = useMemo(() => {
    if (effectiveEngine === 'elevenlabs') return hasElevenLabsKey;
    return models[settings.model].phase === 'ready';
  }, [effectiveEngine, hasElevenLabsKey, models, settings.model]);

  const preferredDeviceMissing = useMemo(() => {
    if (!settings.deviceId || devices.length === 0) return false;
    return !devices.some((d) => d.id === settings.deviceId);
  }, [devices, settings.deviceId]);

  const value = useMemo<VoiceSettingsContextValue>(
    () => ({
      desktop,
      settings,
      effectiveEngine,
      models,
      cancellingModels,
      modelActionErrors,
      activeDownload,
      hasElevenLabsKey,
      elevenLabsStatusError,
      devices,
      micPermission,
      platform,
      mediaControlMode,
      isReady,
      preferredDeviceMissing,
      updateSettings,
      addTerm,
      updateTerm,
      removeTerm,
      restoreTerms,
      refreshDevices,
      downloadModel,
      cancelModelDownload,
      removeModel,
      saveElevenLabsKey,
      removeElevenLabsKey,
      fetchElevenLabsToken,
      openMicSettings,
      createEngine,
      startMicTest,
    }),
    [
      desktop,
      settings,
      effectiveEngine,
      models,
      cancellingModels,
      modelActionErrors,
      activeDownload,
      hasElevenLabsKey,
      elevenLabsStatusError,
      devices,
      micPermission,
      platform,
      mediaControlMode,
      isReady,
      preferredDeviceMissing,
      updateSettings,
      addTerm,
      updateTerm,
      removeTerm,
      restoreTerms,
      refreshDevices,
      downloadModel,
      cancelModelDownload,
      removeModel,
      saveElevenLabsKey,
      removeElevenLabsKey,
      fetchElevenLabsToken,
      openMicSettings,
      createEngine,
      startMicTest,
    ],
  );

  return <VoiceSettingsContext.Provider value={value}>{children}</VoiceSettingsContext.Provider>;
}

// Provider and hook intentionally share one private context identity.
// oxlint-disable-next-line react/only-export-components
export function useVoiceSettings(): VoiceSettingsContextValue {
  const value = useContext(VoiceSettingsContext);
  if (!value) {
    throw new Error('useVoiceSettings must be used inside VoiceSettingsProvider');
  }
  return value;
}
