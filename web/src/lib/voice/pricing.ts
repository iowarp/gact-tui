/**
 * ElevenLabs Scribe realtime list prices (effective 2026-12-24).
 * Kept in one module so the composer menu, Settings, and tooltips stay consistent.
 */

export const ELEVENLABS_BASE_HOURLY_USD = 0.22;
export const ELEVENLABS_VOCABULARY_EXTRA_HOURLY_USD = 0.05;
export const ELEVENLABS_WITH_VOCABULARY_HOURLY_USD = Number(
  (ELEVENLABS_BASE_HOURLY_USD + ELEVENLABS_VOCABULARY_EXTRA_HOURLY_USD).toFixed(2),
);

export const ELEVENLABS_BASE_HOURLY_LABEL = `$${ELEVENLABS_BASE_HOURLY_USD.toFixed(2)}`;
export const ELEVENLABS_WITH_VOCABULARY_HOURLY_LABEL = `$${ELEVENLABS_WITH_VOCABULARY_HOURLY_USD.toFixed(2)}`;

export const ELEVENLABS_ACCOUNT_URL = 'https://elevenlabs.io/app/subscription';
export const ELEVENLABS_API_KEYS_URL = 'https://elevenlabs.io/app/developers/api-keys';
