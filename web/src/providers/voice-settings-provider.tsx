import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PropsWithChildren,
} from 'react';
import {
  isDesktopVoiceAvailable,
  listenVoiceModelProgress,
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
  buildElevenLabsScopeKey,
  ElevenLabsKeyController,
} from '@/lib/voice/elevenlabs-key-controller';
import {
  extractBridgeErrorMessage,
  isModelBusyPhase,
  VoiceModelController,
  type VoiceModelActionError,
} from '@/lib/voice/model-controller';
import {
  DEFAULT_VOICE_SETTINGS,
  type VoiceEngine,
  type VoiceEngineKind,
  type VoiceSettings,
  type VoiceStrength,
  type VoiceTerm,
} from '@/lib/voice/types';
import { useConnectionSettings } from './connection-provider';

const STORAGE_KEY = 'clio.voice.v1';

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

export type { VoiceModelActionError };

export interface VoiceStartOverride {
  engine?: VoiceEngineKind;
  model?: VoiceModelId;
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
  elevenLabsScopeKey: string;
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
    options?: { signal?: AbortSignal },
  ) => Promise<MicTestResult | { ok: false; problem: VoiceProblem }>;
}

const VoiceSettingsContext = createContext<VoiceSettingsContextValue | null>(null);

export function VoiceSettingsProvider({ children }: PropsWithChildren) {
  const desktop = isDesktopVoiceAvailable();
  const {
    credentialsReady = true,
    hasActiveConnection = true,
    settings: connection,
  } = useConnectionSettings();
  const [settings, setSettings] = useState<VoiceSettings>(readStoredSettings);
  const [modelController] = useState(
    () =>
      new VoiceModelController({
        modelsStatus: voiceModelsStatus,
        modelDownload: voiceModelDownload,
        modelCancel: voiceModelCancel,
        modelRemove: voiceModelRemove,
      }),
  );
  const { models, cancellingModels, modelActionErrors } = useSyncExternalStore(
    modelController.subscribe,
    modelController.getSnapshot,
  );
  const [keyController] = useState(
    () => new ElevenLabsKeyController(buildElevenLabsScopeKey(desktop, connection)),
  );
  const keySnapshot = useSyncExternalStore(
    keyController.subscribe,
    keyController.getSnapshot,
  );
  const elevenLabsScopeKey = buildElevenLabsScopeKey(desktop, connection);
  const keyScopeMatches = keySnapshot.scopeKey === elevenLabsScopeKey;
  const hasElevenLabsKey = keyScopeMatches ? keySnapshot.hasKey : false;
  const elevenLabsStatusError = keyScopeMatches ? keySnapshot.statusError : null;
  const [progressListenFailed, setProgressListenFailed] = useState(false);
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

  // Load desktop input devices immediately without waiting on model progress
  // subscription, model status reads, or ElevenLabs key status.
  useEffect(() => {
    if (!desktop) return undefined;
    let cancelled = false;

    void voiceListDevices()
      .then((result) => {
        if (cancelled || !result) return;
        setDevices(result.devices);
        setMicPermission(result.permission);
        setPlatform(result.platform);
        setMediaControlMode(result.media_control_mode);
      })
      .catch(() => {
        // Ignore device refresh failures when desktop bridge isn't ready yet.
      });

    return () => {
      cancelled = true;
    };
  }, [desktop]);

  // Load browser audio devices independently of connection changes.
  useEffect(() => {
    if (desktop) return undefined;
    let cancelled = false;

    void listBrowserAudioDevices()
      .then((list) => {
        if (cancelled) return;
        setDevices(list);
        setPlatform('browser');
        setMediaControlMode(null);
      })
      .catch(() => {});

    return () => {
      cancelled = true;
    };
  }, [desktop]);

  // Synchronize scope immediately on connection changes so neither renders nor
  // early Save/Remove clicks observe a previous endpoint's key state.
  useLayoutEffect(() => {
    keyController.setScope(elevenLabsScopeKey);
  }, [elevenLabsScopeKey, keyController]);

  // Load ElevenLabs key status scoped to the active desktop or browser
  // connection. Stale responses from mount or a previous connection cannot
  // overwrite a newer successful Save/Remove or bleed across endpoints.
  useEffect(() => {
    if (desktop) {
      return keyController.loadStatus(
        elevenLabsScopeKey,
        async () => {
          const status = await voiceElevenLabsStatus();
          return { hasKey: status.has_key };
        },
        { clearOnError: false },
      );
    }

    const endpoint = connection.endpoint.trim();
    if (!credentialsReady || !hasActiveConnection || !endpoint) {
      keyController.setScope(elevenLabsScopeKey);
      return undefined;
    }

    const token = connection.token;
    return keyController.loadStatus(
      elevenLabsScopeKey,
      async (signal) => {
        const status = await httpVoiceStatus({ endpoint, token, signal });
        return {
          hasKey: status.has_key,
          statusError: status.error_code === 'vault_locked' ? 'vault_locked' : null,
        };
      },
      { clearOnError: true },
    );
  }, [
    connection.endpoint,
    connection.token,
    credentialsReady,
    desktop,
    elevenLabsScopeKey,
    hasActiveConnection,
    keyController,
  ]);

  // Subscribe to live model download progress events on desktop before reading
  // the definitive model status snapshot, so an auto-resumed transfer that
  // finishes during startup cannot leave the UI stuck busy. Capturing the
  // controller baseline right before voiceModelsStatus() distinguishes a fast
  // native completion/failure during listener startup from an optimistic
  // download that is still awaiting native registration, while still guarding
  // against newer live events or user actions during a delayed status read.
  useEffect(() => {
    if (!desktop) return undefined;
    let active = true;
    let unlisten: (() => void) | undefined;

    const safeUnlisten = (fn: () => void) => {
      try {
        fn();
      } catch {
        // Ignore teardown errors from late or stale Tauri unlisten handles.
      }
    };

    void (async () => {
      try {
        const fn = await listenVoiceModelProgress((state) => {
          if (!active) return;
          modelController.applyProgress(state);
        });
        if (!active) {
          safeUnlisten(fn);
          return;
        }
        unlisten = fn;
        setProgressListenFailed(false);
      } catch (error) {
        if (!active) return;
        setProgressListenFailed(true);
        console.error('[voice] Could not subscribe to voice model progress', error);
      }

      if (!active) return;

      const baseline = modelController.captureStatusBaseline();
      try {
        const list = await voiceModelsStatus();
        if (!active) return;
        modelController.applyInitialStatus(list, baseline);
      } catch (error) {
        if (!active) return;
        console.warn('[voice] Could not load voice model status', error);
      }
    })();

    return () => {
      active = false;
      if (unlisten) {
        const fn = unlisten;
        unlisten = undefined;
        safeUnlisten(fn);
      }
    };
  }, [desktop, modelController]);

  const hasBusyModel = isModelBusyPhase(models.en.phase) || isModelBusyPhase(models.ml.phase);

  // Fallback completion path when desktop model progress subscription fails:
  // poll voiceModelsStatus() while any model is busy so auto-resumed or newly
  // started transfers still progress and settle instead of staying busy forever.
  useEffect(() => {
    if (!desktop || !progressListenFailed || !hasBusyModel) return undefined;
    let active = true;
    let inFlight = false;
    let consecutiveFailures = 0;

    const pollStatus = async () => {
      if (!active || inFlight) return;
      inFlight = true;
      const baseline = modelController.captureStatusBaseline();
      try {
        const list = await voiceModelsStatus();
        if (!active) return;
        consecutiveFailures = 0;
        modelController.applyInitialStatus(list, baseline);
      } catch (error) {
        if (!active) return;
        consecutiveFailures += 1;
        console.warn('[voice] Could not refresh voice model status', error);
        if (consecutiveFailures >= 3) {
          modelController.failBusyModels(error);
        }
      } finally {
        inFlight = false;
      }
    };

    const timer = window.setInterval(() => {
      void pollStatus();
    }, 1000);

    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [desktop, hasBusyModel, modelController, progressListenFailed]);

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
      await modelController.downloadModel(modelId);
    },
    [desktop, modelController],
  );

  const cancelModelDownload = useCallback(
    async (modelId: VoiceModelId) => {
      if (!desktop) return;
      await modelController.cancelModelDownload(modelId);
    },
    [desktop, modelController],
  );

  const removeModel = useCallback(
    async (modelId: VoiceModelId) => {
      if (!desktop) return;
      await modelController.removeModel(modelId);
    },
    [desktop, modelController],
  );

  const saveElevenLabsKey = useCallback(
    async (apiKey: string): Promise<VoiceElevenLabsSaveResult> => {
      const trimmed = apiKey.trim();
      if (!trimmed) return { ok: false, code: 'key_rejected' };
      const endpoint = connection.endpoint.trim();
      const token = connection.token;
      if (!desktop && !endpoint) {
        return { ok: false, code: 'unreachable' };
      }
      return keyController.saveKey(elevenLabsScopeKey, async () => {
        if (desktop) {
          try {
            return await voiceElevenLabsSaveKey(trimmed);
          } catch (error) {
            return {
              ok: false,
              code: 'unreachable',
              message: extractBridgeErrorMessage(error) ?? undefined,
            };
          }
        }
        return httpVoiceSaveKey({ endpoint, token }, trimmed);
      });
    },
    [connection.endpoint, connection.token, desktop, elevenLabsScopeKey, keyController],
  );

  const removeElevenLabsKey = useCallback(async (): Promise<VoiceElevenLabsRemoveResult> => {
    const endpoint = connection.endpoint.trim();
    const token = connection.token;
    if (!desktop && !endpoint) {
      return { ok: false, code: 'unreachable' };
    }
    return keyController.removeKey(elevenLabsScopeKey, async () => {
      if (desktop) {
        try {
          await voiceElevenLabsRemoveKey();
          return { ok: true };
        } catch (error) {
          return {
            ok: false,
            code: 'unreachable',
            message: extractBridgeErrorMessage(error) ?? undefined,
          };
        }
      }
      return httpVoiceRemoveKey({ endpoint, token });
    });
  }, [connection.endpoint, connection.token, desktop, elevenLabsScopeKey, keyController]);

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
      options?: { signal?: AbortSignal },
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
        const started = await startDesktopCaptureAudio({
          deviceId: current.deviceId,
          pauseMedia: false,
          mode: 'level_only',
          onChunk: handleChunk,
          signal: options?.signal,
          createCaptureId: () => `test-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        });
        if (!started.ok) return { ok: false, problem: started.problem };
        return {
          ok: true,
          usingDefaultFallback: started.handle.usingDefaultFallback,
          stop: () => started.handle.stop({ flush: false }),
        };
      }

      try {
        const started = await startBrowserAudioCapture({
          deviceId: current.deviceId,
          mode: 'level_only',
          onChunk: handleChunk,
          signal: options?.signal,
        });
        if (!started.ok) return { ok: false, problem: started.problem };
        return {
          ok: true,
          usingDefaultFallback: started.handle.usingDefaultFallback,
          stop: () => started.handle.stop({ flush: false }),
        };
      } catch {
        return { ok: false, problem: { code: 'capture_failed' } };
      }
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
      elevenLabsScopeKey,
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
      elevenLabsScopeKey,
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
