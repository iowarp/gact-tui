export interface VoiceLanguageOption {
  code: string;
  /** Language name shown in the Multilingual picker. */
  label: string;
}

/**
 * The 32 languages and regions offered for the Multilingual model (Parakeet TDT 0.6B v3).
 */
export const MULTILINGUAL_VOICE_LANGUAGES: readonly VoiceLanguageOption[] = [
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Español (Spanish)' },
  { code: 'fr', label: 'Français (French)' },
  { code: 'de', label: 'Deutsch (German)' },
  { code: 'it', label: 'Italiano (Italian)' },
  { code: 'pt', label: 'Português (Portuguese)' },
  { code: 'pt-BR', label: 'Português (Brasil)' },
  { code: 'nl', label: 'Nederlands (Dutch)' },
  { code: 'pl', label: 'Polski (Polish)' },
  { code: 'ru', label: 'Русский (Russian)' },
  { code: 'uk', label: 'Українська (Ukrainian)' },
  { code: 'bg', label: 'Български (Bulgarian)' },
  { code: 'hr', label: 'Hrvatski (Croatian)' },
  { code: 'cs', label: 'Čeština (Czech)' },
  { code: 'da', label: 'Dansk (Danish)' },
  { code: 'et', label: 'Eesti (Estonian)' },
  { code: 'fi', label: 'Suomi (Finnish)' },
  { code: 'el', label: 'Ελληνικά (Greek)' },
  { code: 'hu', label: 'Magyar (Hungarian)' },
  { code: 'lv', label: 'Latviešu (Latvian)' },
  { code: 'lt', label: 'Lietuvių (Lithuanian)' },
  { code: 'mt', label: 'Malti (Maltese)' },
  { code: 'ro', label: 'Română (Romanian)' },
  { code: 'sk', label: 'Slovenčina (Slovak)' },
  { code: 'sl', label: 'Slovenščina (Slovenian)' },
  { code: 'sv', label: 'Svenska (Swedish)' },
  { code: 'nb', label: 'Norsk (Norwegian)' },
  { code: 'ca', label: 'Català (Catalan)' },
  { code: 'es-MX', label: 'Español (México)' },
  { code: 'fr-CA', label: 'Français (Canada)' },
  { code: 'en-GB', label: 'English (UK)' },
  { code: 'en-US', label: 'English (US)' },
];

const SUPPORTED_CODES = new Set(MULTILINGUAL_VOICE_LANGUAGES.map((item) => item.code));

/** Resolves the effective language code for the Multilingual model, defaulting to the app locale. */
export function resolveVoiceLanguage(configured: string | null, appLocale: string): string {
  if (configured && SUPPORTED_CODES.has(configured)) return configured;
  if (SUPPORTED_CODES.has(appLocale)) return appLocale;
  const primary = appLocale.split('-')[0] ?? 'en';
  if (SUPPORTED_CODES.has(primary)) return primary;
  return 'en';
}
