import type { Term } from './fix-terms';
import type { VoiceStrength, VoiceTerm } from './types';

export const ELEVENLABS_MAX_KEYTERMS = 100;
export const ELEVENLABS_MAX_KEYTERMS_CHARS = 1000;

export interface TermBuckets {
  mine: readonly VoiceTerm[];
  conversation: readonly string[];
  workspace: readonly string[];
  plugins: readonly string[];
}

/**
 * Combines terms in priority order — the person's own, the conversation's,
 * the workspace's, the plugins' — removing case-insensitive duplicates while
 * keeping the first (highest-priority) spelling.
 */
export function buildOrderedTerms(
  buckets: TermBuckets,
  includeSessionNames: boolean,
): {
  fixList: Term[];
  engineTerms: string[];
} {
  const seen = new Set<string>();
  const fixList: Term[] = [];
  const engineTerms: string[] = [];

  const addMine = (entry: VoiceTerm) => {
    const trimmed = entry.term.trim();
    if (!trimmed) return;
    const norm = trimmed.toLowerCase();
    if (seen.has(norm)) return;
    seen.add(norm);
    const sounds = entry.sounds.map((s) => s.trim()).filter(Boolean);
    fixList.push({ term: trimmed, sounds, mine: true });
    engineTerms.push(trimmed);
  };

  const addAuto = (raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    const norm = trimmed.toLowerCase();
    if (seen.has(norm)) return;
    seen.add(norm);
    fixList.push({ term: trimmed, sounds: [], mine: false });
    engineTerms.push(trimmed);
  };

  for (const item of buckets.mine) addMine(item);
  if (includeSessionNames) {
    for (const item of buckets.conversation) addAuto(item);
    for (const item of buckets.workspace) addAuto(item);
    for (const item of buckets.plugins) addAuto(item);
  }

  return { fixList, engineTerms };
}

/**
 * ElevenLabs accepts at most 100 keyterms and 1,000 characters in total.
 * Sent for every strength except `off`.
 */
export function buildElevenLabsKeyterms(
  orderedTerms: readonly string[],
  strength: VoiceStrength,
): string[] {
  if (strength === 'off') return [];
  const result: string[] = [];
  let chars = 0;
  for (const raw of orderedTerms) {
    if (result.length >= ELEVENLABS_MAX_KEYTERMS) break;
    const term = raw.trim();
    if (!term) continue;
    if (chars + term.length > ELEVENLABS_MAX_KEYTERMS_CHARS) break;
    result.push(term);
    chars += term.length;
  }
  return result;
}

/**
 * Local engine hotwords list; omitted when strength is `off`.
 */
export function buildLocalHotwords(
  orderedTerms: readonly string[],
  strength: VoiceStrength,
): string[] {
  if (strength === 'off') return [];
  return orderedTerms.map((item) => item.trim()).filter(Boolean);
}
