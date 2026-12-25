import type { Message, WorkspaceReference } from '@clio/core/v3';

const URL_RE = /\b(?:https?:\/\/|wss?:\/\/|mailto:|ftp:\/\/|file:\/\/)\S+/giu;
const EMAIL_RE = /\b[\w.+-]+@[\w-]+(?:\.[\w-]+)+\b/gu;
const HEX_HASH_RE = /^(?:0x)?[0-9a-f]{7,}$/iu;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const PLAIN_NUMBER_RE = /^[+-]?\d+(?:[.,:_/-]\d+)*$/u;
const CODE_FENCE_RE = /```[\s\S]*?```/gu;
const INLINE_CODE_RE = /`([^`\n]{2,64})`/gu;
const TOKEN_RE = /[\p{L}\p{N}][\p{L}\p{N}_./-]{1,63}/gu;

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'from',
  'that',
  'this',
  'into',
  'your',
  'have',
  'will',
  'what',
  'when',
  'where',
  'which',
  'while',
  'about',
  'there',
  'their',
  'these',
  'those',
  'please',
  'thanks',
  'hello',
  'http',
  'https',
  'true',
  'false',
  'null',
  'undefined',
  'index',
  'main',
  'test',
  'tests',
  'utils',
  'types',
  'config',
  'readme',
]);

function isExcludedToken(token: string): boolean {
  if (token.length < 2 || token.length > 64) return true;
  if (PLAIN_NUMBER_RE.test(token)) return true;
  if (HEX_HASH_RE.test(token)) return true;
  if (UUID_RE.test(token)) return true;
  if (token.includes('://') || token.includes('@')) return true;
  if (STOP_WORDS.has(token.toLowerCase())) return true;
  return false;
}

/**
 * Keeps technical identifiers and proper names:
 * - camelCase / PascalCase / internal uppercase (`XCompact3D`, `ParaView`, `NetCDF`)
 * - mixed letters + digits (`HDF5`, `IO500`, `mpi4py`, `run2`)
 * - hyphenated or underscored identifiers (`clio-core`, `wing-sweep`, `test_results`)
 * - all-caps acronyms (`GROMACS`, `SLURM`, `MPI`)
 * - mid-sentence capitalized names (`Aurora`, `Delta`)
 */
function isInterestingName(token: string, atSentenceStart: boolean, fromCode: boolean): boolean {
  if (isExcludedToken(token)) return false;
  if (token.includes('/')) return false;

  const hasUpper = /\p{Lu}/u.test(token);
  const hasLower = /\p{Ll}/u.test(token);
  const hasDigit = /\d/.test(token);
  const hasJoiner = /[_-]/u.test(token);

  if (/\p{Ll}\p{Lu}|\p{Lu}{2}\p{Ll}/u.test(token)) return true;
  if (hasDigit && (hasUpper || hasLower)) return true;
  if (hasJoiner && (hasUpper || hasLower)) return true;
  if (hasUpper && !hasLower && token.length >= 2 && token.length <= 16) return true;
  if (fromCode && (hasUpper || hasLower) && token.length >= 3) return true;
  if (!atSentenceStart && /^\p{Lu}\p{Ll}+$/u.test(token) && token.length >= 3) return true;

  return false;
}

function cleanTextForScan(text: string): string {
  return text.replace(URL_RE, ' ').replace(EMAIL_RE, ' ');
}

export function extractTermsFromText(text: string): string[] {
  if (!text) return [];
  const results: string[] = [];
  const seen = new Set<string>();
  const add = (candidate: string) => {
    const trimmed = candidate.replace(/^[._/-]+|[._/-]+$/gu, '');
    if (!trimmed || trimmed.length < 2) return;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    results.push(trimmed);
  };

  for (const match of text.matchAll(INLINE_CODE_RE)) {
    const inner = match[1];
    if (!inner) continue;
    for (const tok of cleanTextForScan(inner).matchAll(TOKEN_RE)) {
      const value = tok[0];
      if (isInterestingName(value, false, true)) add(value);
    }
  }

  const withoutFences = text.replace(CODE_FENCE_RE, (block) => {
    for (const tok of cleanTextForScan(block).matchAll(TOKEN_RE)) {
      const value = tok[0];
      if (isInterestingName(value, false, true)) add(value);
    }
    return '\n';
  });

  const cleaned = cleanTextForScan(withoutFences);
  for (const match of cleaned.matchAll(TOKEN_RE)) {
    const token = match[0];
    const index = match.index ?? 0;
    const before = cleaned.slice(Math.max(0, index - 4), index);
    const atSentenceStart = index === 0 || /(?:^|[\n.?!:])\s*$/u.test(before);
    if (isInterestingName(token, atSentenceStart, false)) {
      add(token);
    }
  }

  return results;
}

export function extractTermsFromWorkspaceReferences(
  references: readonly WorkspaceReference[],
): string[] {
  const results: string[] = [];
  const seen = new Set<string>();
  for (const ref of references) {
    const raw = ref.label || ref.detail || '';
    if (!raw) continue;
    const base = raw.split(/[\\/]/u).pop() ?? raw;
    const stem = base.replace(/\.[^.]{1,10}$/u, '');
    if (!stem || isExcludedToken(stem)) continue;
    const key = stem.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    results.push(stem);
  }
  return results;
}

export function extractConversationTerms(
  composerText: string,
  messagesOldestFirst: readonly string[],
): string[] {
  const results: string[] = [];
  const seen = new Set<string>();
  const pushAll = (items: readonly string[]) => {
    for (const item of items) {
      const key = item.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      results.push(item);
    }
  };
  pushAll(extractTermsFromText(composerText));
  for (let i = messagesOldestFirst.length - 1; i >= 0; i -= 1) {
    pushAll(extractTermsFromText(messagesOldestFirst[i] ?? ''));
  }
  return results;
}

export function extractMessagePlainTexts(messages: readonly Message[]): string[] {
  const texts: string[] = [];
  for (const message of messages) {
    const parts: string[] = [];
    for (const block of message.blocks) {
      if (block.type === 'text' && block.text) {
        parts.push(block.text);
      }
    }
    const combined = parts.join('\n').trim();
    if (combined) texts.push(combined);
  }
  return texts;
}

export function extractPluginTerms(names: readonly string[]): string[] {
  const results: string[] = [];
  const seen = new Set<string>();
  for (const raw of names) {
    const trimmed = raw.trim();
    if (!trimmed || isExcludedToken(trimmed)) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    results.push(trimmed);
  }
  return results;
}
