import { z } from 'zod';
import type { JsonValue, ViewFileSource, ViewOpening } from '@clio/core/v3';

/**
 * `clio/memory`: a page's view settings in this window. A frame that loads again, because its tab
 * was left or the window was reloaded, starts from them. What a page keeps `everywhere` is the
 * person's settings of the view, for every file on this device.
 */

/** Most views whose settings are kept. */
const KEPT = 100;
const MEMORY_STORAGE_KEY = 'clio.view-memory.v1';
const memorySchema = z.array(z.tuple([z.string(), z.custom<JsonValue>()]));
let remembered: Map<string, JsonValue> | undefined;

function memory(): Map<string, JsonValue> {
  if (remembered) return remembered;
  try {
    const kept: unknown = JSON.parse(sessionStorage.getItem(MEMORY_STORAGE_KEY) ?? '[]');
    remembered = new Map(memorySchema.parse(kept));
  } catch {
    remembered = new Map(); // Unreadable, or storage is blocked: views start as they are made.
  }
  return remembered;
}

export function recallView(key: string): JsonValue | undefined {
  return memory().get(key);
}

export function rememberView(key: string, value: JsonValue): void {
  const kept = memory();
  kept.delete(key);
  kept.set(key, value);
  if (kept.size > KEPT) kept.delete(kept.keys().next().value!);
  try {
    sessionStorage.setItem(MEMORY_STORAGE_KEY, JSON.stringify([...kept]));
  } catch {
    // Storage is blocked or full: it holds while the app runs.
  }
}

/** The same view on the same file, wherever it is opened; a tab's is its conversation's. */
export function memoryKey(
  /** The connection. */
  scope: string,
  opening: Pick<ViewOpening, 'file' | 'placement' | 'session_id' | 'view' | 'workspace_id'>,
  file: ViewFileSource | null,
): string {
  const { placement, session_id, view, workspace_id } = opening;
  // What is remembered of a view on a result is for every version of that name: the next
  // version, saved from this one, is looked at as this was.
  const of = file?.kind === 'artifact' ? [file.kind, opening.file?.name ?? ''] : file;
  const fileKey = of ? JSON.stringify(of) : '';
  return JSON.stringify([scope, workspace_id, view, placement, fileKey, file ? null : session_id]);
}

/** Whose settings a view's are: the plugin's view on one connection. */
export const settingsKey = (scope: string, { view }: Pick<ViewOpening, 'view'>) =>
  JSON.stringify([scope, view]);

const SETTINGS_STORAGE_KEY = 'clio.view-settings.v1';
/** By view, the one changed last at the end. */
const settingsSchema = z.record(z.string(), z.custom<JsonValue>());
let settings: Record<string, JsonValue> | undefined;

function allSettings(): Record<string, JsonValue> {
  if (settings) return settings;
  try {
    settings = settingsSchema.parse(JSON.parse(localStorage.getItem(SETTINGS_STORAGE_KEY) ?? '{}'));
  } catch {
    settings = {}; // Unreadable, or storage is blocked: the views start from their own defaults.
  }
  return settings;
}

export function keptSettings(key: string): JsonValue | undefined {
  return allSettings()[key];
}

export function keepSettings(key: string, value: JsonValue): void {
  const { [key]: _, ...others } = allSettings();
  settings = Object.fromEntries([...Object.entries(others), [key, value]].slice(-KEPT));
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Storage is blocked or full: they hold while the app runs.
  }
}
