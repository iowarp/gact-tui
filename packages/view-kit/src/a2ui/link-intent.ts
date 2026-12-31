let pending = false;

/**
 * Run a button's action, remembering that the person held Shift: a link it opens goes to
 * their own browser. A catalog's `openUrl` runs outside React and has no event to ask.
 */
export function withShiftExternalLink<T>(external: boolean, run: () => T): T {
  const previous = pending;
  pending = external;
  try {
    return run();
  } finally {
    pending = previous;
  }
}

/** Whether the press that is running was with Shift. Asked once. */
export function consumeShiftExternalLink(): boolean {
  const value = pending;
  pending = false;
  return value;
}
