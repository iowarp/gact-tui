import type { JsonValue } from '@clio/core/v3';

/**
 * `clio/memory`: a page's view settings while the app runs. A frame that loads again, by a
 * reload or because its tab was left, starts from them.
 */

/** Most views whose settings are kept. */
const KEPT = 100;
const remembered = new Map<string, JsonValue>();

export function recallView(key: string): JsonValue | undefined {
  return remembered.get(key);
}

export function rememberView(key: string, value: JsonValue): void {
  remembered.delete(key);
  remembered.set(key, value);
  if (remembered.size > KEPT) remembered.delete(remembered.keys().next().value!);
}
