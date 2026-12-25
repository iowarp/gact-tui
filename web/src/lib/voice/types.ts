import type { VoiceModelId, VoiceProblem } from '@/tauri/voice';

export type VoiceEngineKind = 'local' | 'elevenlabs';

export type VoiceStrength = 'off' | 'light' | 'normal' | 'strong';

export const VOICE_STRENGTH_SCORE: Record<VoiceStrength, number> = {
  off: 0,
  light: 1,
  normal: 2,
  strong: 3,
};

export interface VoiceTerm {
  id: string;
  term: string;
  sounds: string[];
}

export interface VoiceSettings {
  engine: VoiceEngineKind;
  model: VoiceModelId;
  /** BCP-47 language code for the Multilingual model (or ElevenLabs when set). Null = follow app language. */
  language: string | null;
  /** Preferred input device ID, or null for System default. */
  deviceId: string | null;
  /** Remembered label for the preferred input device so unplugged fallback can name it. */
  deviceName: string | null;
  strength: VoiceStrength;
  sessionNames: boolean;
  pushToTalk: boolean;
  pauseMedia: boolean;
  holdMs: number;
  keepLoadedMinutes: number;
  threads: number;
  terms: VoiceTerm[];
}

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  engine: 'local',
  model: 'en',
  language: null,
  deviceId: null,
  deviceName: null,
  strength: 'normal',
  sessionNames: true,
  pushToTalk: true,
  pauseMedia: false,
  holdMs: 300,
  keepLoadedMinutes: 10,
  threads: 2,
  terms: [],
};

export interface VoiceEngineStartOptions {
  language?: string;
  terms: readonly string[];
  strength: VoiceStrength;
}

export interface VoiceEngine {
  /** Number of trailing words to display faint while unsettled (local engine = 3). */
  readonly faintTailWords?: number;
  start(options: VoiceEngineStartOptions): Promise<{ usingDefaultFallback: boolean }>;
  finish(): Promise<string>;
  discard(): Promise<void>;
  onText(handler: (text: string, settled: boolean) => void): () => void;
  onLevel(handler: (level: number) => void): () => void;
  onProblem(handler: (problem: VoiceProblem) => void): () => void;
}

export const VOICE_MODEL_METADATA: Record<
  VoiceModelId,
  {
    id: VoiceModelId;
    downloadBytes: number;
    unpackedMb: number;
    downloadLabelMb: number;
    publisher: string;
    modelName: string;
    licenseName: string;
    licenseUrl: string;
  }
> = {
  en: {
    id: 'en',
    downloadBytes: 463_945_051,
    unpackedMb: 633,
    downloadLabelMb: 464,
    publisher: 'NVIDIA',
    modelName: 'Nemotron Speech Streaming EN 0.6B (INT8)',
    licenseName: 'NVIDIA Open Model License',
    licenseUrl: 'https://www.nvidia.com/en-us/agreements/enterprise-services/nvidia-open-model-license/',
  },
  ml: {
    id: 'ml',
    downloadBytes: 475_271_763,
    unpackedMb: 653,
    downloadLabelMb: 475,
    publisher: 'NVIDIA',
    modelName: 'Nemotron 3.5 ASR Streaming 0.6B (INT8)',
    licenseName: 'OpenMDW 1.1',
    licenseUrl: 'https://openmdw.ai/license/openmdw-1.1',
  },
};
