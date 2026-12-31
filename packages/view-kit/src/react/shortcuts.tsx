import type { ComponentProps, ComponentType } from 'react';

/**
 * Where the parts get keyboard shortcuts from. A part names a shortcut by its id in CLIO's
 * catalogue, and the app, which has the catalogue, says how the keys read here. In a plugin's
 * page nobody provides them: an id shows nothing, and keys written out are shown as written.
 */

/**
 * Where a held-key badge sits against its control: under it (`below`), or as follows.
 * `top-edge` straddles the control's top edge, clear of text just above it (the composer).
 * `start` sits left of the control unless another small control is there (a rail beside a
 * toolbar); then it covers its own control. `under-icon` sits just under the control's
 * icon, centred on it, inside a tight column (the pocket rail) where left would cover the
 * pocket and below the button would reach the next icon. `above-icon` sits just over the
 * icon at the control's centre line, so a toolbar row's badges share one baseline (the
 * composer, in the gap between the text and its toolbar). `end` sits just right of the
 * control, outside it (the collapsed left rail, whose icons leave no room inside).
 * `bottom-edge` straddles the control's bottom edge, between its label and the row under
 * it (the active tab at the window's top, where above has no room).
 */
export type HeldKeySide =
  | 'below'
  | 'above'
  | 'top-edge'
  | 'bottom-edge'
  | 'start'
  | 'inside-end'
  | 'end'
  | 'cover'
  | 'under-icon'
  | 'above-icon';

export interface KeysPresentation {
  /** Each alternative's text, for one chip apiece with "or" between. */
  alternatives: string[];
  /** For `aria-keyshortcuts`. */
  aria: string | undefined;
}

export interface ShortcutHost {
  /** A catalogued shortcut, or one position of a range; nothing when the id is unknown. */
  useShortcut: (id: string | undefined, position?: number) => KeysPresentation | undefined;
  /** Keys outside the catalogue, in Windows form. */
  useKeys: (keys: readonly string[] | undefined) => KeysPresentation | undefined;
  /** The badge a control shows while Ctrl (⌘) is held, placed inside the control. */
  HeldKeyBadge: ComponentType<{ id: string; position?: number; side?: HeldKeySide }>;
}

let host: ShortcutHost = {
  useShortcut: () => undefined,
  useKeys: (keys) => (keys ? { alternatives: [...keys], aria: undefined } : undefined),
  HeldKeyBadge: () => null,
};

/** Provide the shortcuts. An entry point calls it once, before its first render. */
export function provideShortcuts(next: ShortcutHost): void {
  host = next;
}

export const useShortcutPresentation: ShortcutHost['useShortcut'] = (id, position) =>
  host.useShortcut(id, position);

export const useKeysPresentation: ShortcutHost['useKeys'] = (keys) => host.useKeys(keys);

/** The badge a control shows while Ctrl (⌘) is held. */
export function HeldKeyBadge(props: ComponentProps<ShortcutHost['HeldKeyBadge']>) {
  const Badge = host.HeldKeyBadge;
  return <Badge {...props} />;
}
