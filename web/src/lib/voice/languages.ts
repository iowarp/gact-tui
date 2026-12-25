export interface VoiceLanguageOption {
  code: string;
  /** Language name shown in the Multilingual picker. */
  label: string;
}

/**
 * The 32 out-of-box languages and regions supported by Nemotron 3.5 ASR Streaming 0.6B
 * (19 transcription-ready + 13 broad-coverage; excludes the 8 adaptation-ready locales
 * that require fine-tuning).
 */
export const MULTILINGUAL_VOICE_LANGUAGES: readonly VoiceLanguageOption[] = [
  // Transcription-ready (19 locales)
  { code: 'en-US', label: 'English (US)' },
  { code: 'en-GB', label: 'English (UK)' },
  { code: 'es-US', label: 'Español (Estados Unidos)' },
  { code: 'es-ES', label: 'Español (España)' },
  { code: 'fr-FR', label: 'Français (France)' },
  { code: 'fr-CA', label: 'Français (Canada)' },
  { code: 'it-IT', label: 'Italiano (Italian)' },
  { code: 'pt-BR', label: 'Português (Brasil)' },
  { code: 'pt-PT', label: 'Português (Portugal)' },
  { code: 'nl-NL', label: 'Nederlands (Dutch)' },
  { code: 'de-DE', label: 'Deutsch (German)' },
  { code: 'tr-TR', label: 'Türkçe (Turkish)' },
  { code: 'ru-RU', label: 'Русский (Russian)' },
  { code: 'ar-AR', label: 'العربية (Arabic)' },
  { code: 'hi-IN', label: 'हिन्दी (Hindi)' },
  { code: 'ja-JP', label: '日本語 (Japanese)' },
  { code: 'ko-KR', label: '한국어 (Korean)' },
  { code: 'vi-VN', label: 'Tiếng Việt (Vietnamese)' },
  { code: 'uk-UA', label: 'Українська (Ukrainian)' },
  // Broad-coverage (13 locales)
  { code: 'pl-PL', label: 'Polski (Polish)' },
  { code: 'sv-SE', label: 'Svenska (Swedish)' },
  { code: 'cs-CZ', label: 'Čeština (Czech)' },
  { code: 'nb-NO', label: 'Norsk bokmål (Norwegian Bokmål)' },
  { code: 'da-DK', label: 'Dansk (Danish)' },
  { code: 'bg-BG', label: 'Български (Bulgarian)' },
  { code: 'fi-FI', label: 'Suomi (Finnish)' },
  { code: 'hr-HR', label: 'Hrvatski (Croatian)' },
  { code: 'sk-SK', label: 'Slovenčina (Slovak)' },
  { code: 'zh-CN', label: '中文 (Mandarin)' },
  { code: 'hu-HU', label: 'Magyar (Hungarian)' },
  { code: 'ro-RO', label: 'Română (Romanian)' },
  { code: 'et-EE', label: 'Eesti (Estonian)' },
];

const CANONICAL_BY_LOWER = new Map<string, string>(
  MULTILINGUAL_VOICE_LANGUAGES.map((item) => [item.code.toLowerCase(), item.code]),
);

/**
 * Legacy stored or regional variants mapped to their closest Nemotron 3.5 out-of-box locale.
 */
const REGIONAL_ALIAS_TO_NEMOTRON: Record<string, string> = {
  'es-mx': 'es-US',
  'es-419': 'es-US',
  'es-ar': 'es-US',
  'es-co': 'es-US',
  'es-cl': 'es-US',
  'es-pe': 'es-US',
  'es-ve': 'es-US',
  'zh-hans': 'zh-CN',
  'zh-sg': 'zh-CN',
  'no-no': 'nb-NO',
};

/**
 * Primary ISO-639 subtags mapped to their default Nemotron 3.5 out-of-box regional locale
 * (covers UI app locales like `en`, `es`, `ja` and legacy stored 2-letter choices).
 */
const PRIMARY_SUBTAG_TO_NEMOTRON: Record<string, string> = {
  en: 'en-US',
  es: 'es-ES',
  fr: 'fr-FR',
  it: 'it-IT',
  pt: 'pt-BR',
  nl: 'nl-NL',
  de: 'de-DE',
  tr: 'tr-TR',
  ru: 'ru-RU',
  ar: 'ar-AR',
  hi: 'hi-IN',
  ja: 'ja-JP',
  ko: 'ko-KR',
  vi: 'vi-VN',
  uk: 'uk-UA',
  pl: 'pl-PL',
  sv: 'sv-SE',
  cs: 'cs-CZ',
  nb: 'nb-NO',
  no: 'nb-NO',
  da: 'da-DK',
  bg: 'bg-BG',
  fi: 'fi-FI',
  hr: 'hr-HR',
  sk: 'sk-SK',
  zh: 'zh-CN',
  hu: 'hu-HU',
  ro: 'ro-RO',
  et: 'et-EE',
};

const DEFAULT_MULTILINGUAL_LANGUAGE = 'en-US';
const ELEVENLABS_LANGUAGE_PATTERN = /^[a-z]{2,3}$/;

function normalizeTag(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().replace(/_/g, '-');
  if (!trimmed || trimmed.toLowerCase() === 'auto') return null;
  return trimmed;
}

/**
 * Matches a configured or UI locale to one of the 32 Nemotron 3.5 out-of-box locales,
 * returning `null` if the language is unsupported out of the box (for example `el`).
 */
export function matchNemotronVoiceLanguage(code: string | null | undefined): string | null {
  const normalized = normalizeTag(code);
  if (!normalized) return null;
  const lower = normalized.toLowerCase();
  const exact = CANONICAL_BY_LOWER.get(lower);
  if (exact) return exact;
  const alias = REGIONAL_ALIAS_TO_NEMOTRON[lower];
  if (alias) return alias;
  const primary = lower.split('-')[0] ?? '';
  return PRIMARY_SUBTAG_TO_NEMOTRON[primary] ?? null;
}

/**
 * Resolves the effective regional language code for the local Nemotron 3.5 Multilingual model.
 * Honors explicit choices (including legacy 2-letter stored values), follows the app locale
 * when unset, and falls back to `en-US` so unavailable UI locales (such as Greek) stay usable.
 */
export function resolveVoiceLanguage(configured: string | null, appLocale: string): string {
  return (
    matchNemotronVoiceLanguage(configured) ??
    matchNemotronVoiceLanguage(appLocale) ??
    DEFAULT_MULTILINGUAL_LANGUAGE
  );
}

/**
 * Normalizes an explicitly selected language into ElevenLabs Scribe Realtime's accepted
 * ISO-639-1 / ISO-639-3 `language_code` form (e.g. `ja-JP` -> `ja`, `es-US` -> `es`).
 * Returns `undefined` when no explicit language is selected so ElevenLabs auto-detects.
 */
export function resolveElevenLabsLanguageCode(
  configured: string | null | undefined,
): string | undefined {
  const normalized = normalizeTag(configured);
  if (!normalized) return undefined;
  const primary = (normalized.toLowerCase().split('-')[0] ?? '').trim();
  if (!primary || primary === 'auto') return undefined;
  return ELEVENLABS_LANGUAGE_PATTERN.test(primary) ? primary : undefined;
}
