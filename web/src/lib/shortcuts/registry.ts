import { isMacOS } from '@clio/view-kit/react/platform';
import { inTauri } from '@/lib/transport/tauri-runtime';
import { SHORTCUT_CATALOG, type ShortcutDefinition } from './catalog';
import {
  chordAria,
  chordKeyLabel,
  chordLabels,
  chordMatches,
  chordPosition,
  chordReleasedByEvent,
  chordsOverlap,
  chordText,
  heldChordText,
  isEditableTarget,
  isTextFieldChord,
  parseChord,
  type KeyPlatform,
  type ParsedChord,
} from '@clio/view-kit/react/keys';

/** The platform this page runs on, for showing and matching keys. */
export function detectKeyPlatform(): KeyPlatform {
  return isMacOS() ? 'mac' : 'windows';
}

export function detectHost(): 'desktop' | 'browser' {
  try {
    return inTauri() ? 'desktop' : 'browser';
  } catch {
    return 'browser';
  }
}

// ---- Definitions -----------------------------------------------------------

const CUSTOM_SHORTCUTS_STORAGE_KEY = 'clio.shortcuts.custom.v1';

interface CustomShortcutEntry {
  keys: readonly string[];
  mac?: readonly string[];
}

const baseDefinitions = new Map<string, ShortcutDefinition>(
  SHORTCUT_CATALOG.map((definition) => [definition.id, definition]),
);
const definitions = new Map<string, ShortcutDefinition>(baseDefinitions);
let customShortcuts: Record<string, CustomShortcutEntry> = readCustomShortcuts();
applyCustomShortcutsToDefinitions();

let definitionsVersion = 0;
const definitionListeners = new Set<() => void>();
let captureSuspendedCount = 0;

function readCustomShortcuts(): Record<string, CustomShortcutEntry> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(CUSTOM_SHORTCUTS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    const result: Record<string, CustomShortcutEntry> = {};
    for (const [id, entry] of Object.entries(parsed as Record<string, unknown>)) {
      if (!entry || typeof entry !== 'object') continue;
      const obj = entry as Record<string, unknown>;
      if (!Array.isArray(obj.keys) || !obj.keys.every((k) => typeof k === 'string')) continue;
      const mac =
        Array.isArray(obj.mac) && obj.mac.every((k) => typeof k === 'string') ? obj.mac : undefined;
      result[id] = mac ? { keys: obj.keys, mac } : { keys: obj.keys };
    }
    return result;
  } catch {
    return {};
  }
}

function writeCustomShortcuts(): void {
  if (typeof window === 'undefined') return;
  try {
    if (Object.keys(customShortcuts).length === 0) {
      window.localStorage.removeItem(CUSTOM_SHORTCUTS_STORAGE_KEY);
    } else {
      window.localStorage.setItem(CUSTOM_SHORTCUTS_STORAGE_KEY, JSON.stringify(customShortcuts));
    }
  } catch {
    // Keep in-memory overrides when storage is unavailable.
  }
}

function applyCustomShortcutsToDefinitions(): void {
  for (const [id, base] of baseDefinitions) {
    const override = customShortcuts[id];
    definitions.set(
      id,
      override
        ? {
            ...base,
            keys: override.keys,
            ...(override.mac !== undefined ? { mac: override.mac } : { mac: undefined }),
          }
        : base,
    );
  }
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (event) => {
    if (event.key !== CUSTOM_SHORTCUTS_STORAGE_KEY) return;
    customShortcuts = readCustomShortcuts();
    applyCustomShortcutsToDefinitions();
    notifyDefinitions();
  });
}

/** Temporarily pauses shortcut dispatch while the person is recording a new shortcut. */
export function setShortcutCaptureActive(active: boolean): void {
  captureSuspendedCount = Math.max(0, captureSuspendedCount + (active ? 1 : -1));
}

/** Finds another shortcut on this host whose chord overlaps `chord`, if any. */
export function findShortcutConflict(
  chord: string,
  excludeId: string,
  platform = detectKeyPlatform(),
  host = detectHost(),
): ShortcutDefinition | undefined {
  const candidate = parseChord(chord, platform, platform === 'mac');
  for (const definition of listShortcuts(host)) {
    if (definition.id === excludeId) continue;
    for (const existing of shortcutChords(definition, platform)) {
      if (chordsOverlap(candidate, existing)) return definition;
    }
  }
  return undefined;
}

/** Saves the person's own key for a shortcut, refusing combinations already used by another action. */
export function setCustomShortcut(
  id: string,
  chord: string,
  platform = detectKeyPlatform(),
): { ok: true } | { ok: false; conflict: ShortcutDefinition } {
  const conflict = findShortcutConflict(chord, id, platform);
  if (conflict) return { ok: false, conflict };
  const entry: CustomShortcutEntry =
    platform === 'mac' ? { keys: [chord.replace(/\bCmd\b/gu, 'Ctrl')], mac: [chord] } : { keys: [chord] };
  customShortcuts = { ...customShortcuts, [id]: entry };
  applyCustomShortcutsToDefinitions();
  writeCustomShortcuts();
  notifyDefinitions();
  return { ok: true };
}

/** Restores a shortcut to its built-in key. */
export function resetCustomShortcut(id: string): void {
  if (!(id in customShortcuts)) return;
  const next = { ...customShortcuts };
  delete next[id];
  customShortcuts = next;
  applyCustomShortcutsToDefinitions();
  writeCustomShortcuts();
  notifyDefinitions();
}

export function hasCustomShortcut(id: string): boolean {
  return id in customShortcuts;
}

/** Adds or replaces definitions; the sheet and every key label follow. */
export function defineShortcuts(added: readonly ShortcutDefinition[]): () => void {
  const previous = added.map((definition) => baseDefinitions.get(definition.id));
  for (const definition of added) baseDefinitions.set(definition.id, definition);
  applyCustomShortcutsToDefinitions();
  notifyDefinitions();
  return () => {
    added.forEach((definition, index) => {
      const before = previous[index];
      if (before) baseDefinitions.set(definition.id, before);
      else {
        baseDefinitions.delete(definition.id);
        definitions.delete(definition.id);
      }
    });
    applyCustomShortcutsToDefinitions();
    notifyDefinitions();
  };
}

function notifyDefinitions() {
  definitionsVersion += 1;
  for (const listener of definitionListeners) listener();
}

export function subscribeShortcutDefinitions(listener: () => void): () => void {
  definitionListeners.add(listener);
  return () => definitionListeners.delete(listener);
}

export function shortcutDefinitionsVersion(): number {
  return definitionsVersion;
}

export function getShortcut(id: string): ShortcutDefinition | undefined {
  return definitions.get(id);
}

/** Definitions that apply on this host, in catalog order. */
export function listShortcuts(host = detectHost()): ShortcutDefinition[] {
  return [...definitions.values()].filter(
    (definition) => !definition.host || definition.host === host,
  );
}

// ---- Presentation ----------------------------------------------------------

const chordCache = {
  windows: new WeakMap<ShortcutDefinition, ParsedChord[]>(),
  mac: new WeakMap<ShortcutDefinition, ParsedChord[]>(),
};

export function shortcutChords(
  definition: ShortcutDefinition,
  platform: KeyPlatform,
): ParsedChord[] {
  const cached = chordCache[platform].get(definition);
  if (cached) return cached;
  const chords =
    platform === 'mac' && definition.mac
      ? definition.mac.map((chord) => parseChord(chord, 'mac', true))
      : definition.keys.map((chord) => parseChord(chord, platform));
  chordCache[platform].set(definition, chords);
  return chords;
}

/** Key caps per chord: `[['Ctrl', 'Shift', 'L']]` or `[['⇧', '⌘', 'L']]`. */
export function shortcutLabels(definition: ShortcutDefinition, platform: KeyPlatform): string[][] {
  return shortcutChords(definition, platform).map((chord) => chordLabels(chord, platform));
}

/** The shortcut as one line of text, for tooltips and menu columns. */
export function shortcutText(definition: ShortcutDefinition, platform: KeyPlatform): string {
  const joiner = definition.joiner === 'cap' ? '' : definition.joiner === 'pair' ? ' ' : ' or ';
  return shortcutChords(definition, platform)
    .map((chord) => chordText(chord, platform))
    .join(joiner);
}

/**
 * The text of each alternative, one chip apiece, for a reader that puts an
 * uncapped "or" between them. A `cap` or `pair` stays one chip.
 */
export function shortcutAlternatives(
  definition: ShortcutDefinition,
  platform: KeyPlatform,
): string[] {
  if (definition.joiner === 'cap' || definition.joiner === 'pair')
    return [shortcutText(definition, platform)];
  return shortcutChords(definition, platform).map((chord) => chordText(chord, platform));
}

/**
 * The held-key badge text: the first chord, without the held Ctrl on Windows.
 * A `pair` sharing its modifiers joins as one badge (`Alt ←→`).
 */
export function heldShortcutText(
  definition: ShortcutDefinition,
  platform: KeyPlatform,
  pair?: ShortcutDefinition,
): string | undefined {
  const [first] = shortcutChords(definition, platform);
  if (!first) return undefined;
  const text = heldChordText(first, platform);
  const [second] = pair ? shortcutChords(pair, platform) : [];
  if (!second) return text;
  const same =
    first.modifiers.size === second.modifiers.size &&
    [...first.modifiers].every((modifier) => second.modifiers.has(modifier));
  return same
    ? `${text}${chordKeyLabel(second, platform)}`
    : `${text} ${heldChordText(second, platform)}`;
}

/** The `aria-keyshortcuts` value for this platform. */
export function shortcutAria(
  definition: ShortcutDefinition,
  platform: KeyPlatform,
): string | undefined {
  const values = shortcutChords(definition, platform)
    .map(chordAria)
    .filter((value): value is string => Boolean(value));
  return values.length ? values.join(' ') : undefined;
}

// ---- Dispatch --------------------------------------------------------------

export interface ShortcutHandlerOptions {
  /**
   * The region focus must be inside. Without it, a tab-scoped key never
   * fires and any other key fires anywhere.
   */
  region?: () => Element | null;
  /** Fire inside a text field even for a key the field would type. */
  allowInTextField?: boolean;
  /**
   * Fire even when a focused widget already handled the key, for app-wide
   * keys a widget also binds (cmdk takes Ctrl+K as "previous item").
   */
  overrideHandled?: boolean;
  /** Fire only while this holds; otherwise the key keeps its usual meaning (Ctrl+C with a selection). */
  when?: (event: KeyboardEvent) => boolean;
  /** Called when the pressed chord is released (keyup) or the window loses focus (blur). */
  onRelease?: (reason: 'keyup' | 'blur') => void;
}

export type ShortcutHandler = (event: KeyboardEvent, position: number | undefined) => void;

interface Registration {
  id: string;
  handler: () => ShortcutHandler;
  options: () => ShortcutHandlerOptions;
}

interface ActivePress {
  registration: Registration;
  chord: ParsedChord;
}

const registrations: Registration[] = [];
let activePress: ActivePress | null = null;
let listening = false;

function inRegion(region: Element | null, event: KeyboardEvent): boolean {
  if (!region) return false;
  const target = event.target instanceof Node ? event.target : null;
  const active = typeof document === 'undefined' ? null : document.activeElement;
  return Boolean((target && region.contains(target)) || (active && region.contains(active)));
}

function releaseActivePress(reason: 'keyup' | 'blur') {
  if (!activePress) return;
  const current = activePress;
  activePress = null;
  current.registration.options().onRelease?.(reason);
}

function dispatch(event: KeyboardEvent) {
  if (captureSuspendedCount > 0 || event.repeat || event.isComposing) return;
  const platform = detectKeyPlatform();
  const host = detectHost();
  const editable = isEditableTarget(event.target);
  // The most recently mounted handler wins, so a dialog overrides the page.
  for (let index = registrations.length - 1; index >= 0; index -= 1) {
    const registration = registrations[index]!;
    const definition = definitions.get(registration.id);
    if (!definition || (definition.host && definition.host !== host)) continue;
    const options = registration.options();
    if (event.defaultPrevented && !options.overrideHandled) continue;
    for (const chord of shortcutChords(definition, platform)) {
      if (!chordMatches(chord, event)) continue;
      if (editable && !options.allowInTextField && isTextFieldChord(chord, platform)) continue;
      // Tab keys need a region; any other key with a mounted region fires only inside it.
      const region = options.region?.() ?? null;
      if ((definition.group === 'tab' || region) && !inRegion(region, event)) continue;
      if (options.when && !options.when(event)) continue;
      event.preventDefault();
      if (options.onRelease) {
        activePress = { registration, chord };
      }
      registration.handler()(event, chordPosition(chord, event));
      return;
    }
  }
}

function dispatchKeyUp(event: KeyboardEvent) {
  if (!activePress) return;
  if (chordReleasedByEvent(activePress.chord, event)) {
    releaseActivePress('keyup');
  }
}

function dispatchBlur() {
  releaseActivePress('blur');
}

function dispatchVisibilityChange() {
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
    releaseActivePress('blur');
  }
}

/**
 * Attaches behavior to a catalog shortcut. Handler and options are read
 * through getters at key time, so callers can pass refs and never re-register.
 */
export function registerShortcutHandler(
  id: string,
  handler: () => ShortcutHandler,
  options: () => ShortcutHandlerOptions = () => ({}),
): () => void {
  const registration: Registration = { id, handler, options };
  registrations.push(registration);
  if (!listening && typeof window !== 'undefined') {
    window.addEventListener('keydown', dispatch);
    window.addEventListener('keyup', dispatchKeyUp);
    window.addEventListener('blur', dispatchBlur);
    document.addEventListener('visibilitychange', dispatchVisibilityChange);
    listening = true;
  }
  return () => {
    if (activePress?.registration === registration) {
      activePress = null;
    }
    const index = registrations.indexOf(registration);
    if (index >= 0) registrations.splice(index, 1);
    if (!registrations.length && listening) {
      window.removeEventListener('keydown', dispatch);
      window.removeEventListener('keyup', dispatchKeyUp);
      window.removeEventListener('blur', dispatchBlur);
      document.removeEventListener('visibilitychange', dispatchVisibilityChange);
      listening = false;
    }
  };
}

/** Ids that currently have a handler; the sheet lists only keys that work. */
export function activeShortcutIds(): ReadonlySet<string> {
  return new Set(registrations.map((registration) => registration.id));
}
