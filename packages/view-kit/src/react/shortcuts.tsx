import type { ComponentProps, ComponentType, RefObject } from 'react';
import { KeyCap, type KeyCapSize } from './key-cap.js';
import type { KeyPlatform } from './keys.js';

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

/** Where a shortcut's keys are drawn; see the app's `ShortcutKeys`. */
export type ShortcutKeysVariant = 'caps' | 'text' | 'inline' | 'row' | 'menu';

export interface ShortcutKeysProps {
  /** A catalog id; the key follows the catalog everywhere it is shown. */
  id?: string;
  /** Ad hoc chords in Windows form, for a key that is not in the catalog. */
  keys?: readonly string[];
  /** Hand-written Mac chords for `keys`. */
  mac?: readonly string[];
  /**
   * `caps`: one cap per key (the shortcut sheet). `text`: one quiet line (a
   * menu's right column, a tooltip). `inline`: one small chip inside a button.
   * `row`: one full cap at the end of a menu's highlighted row. `menu`: a menu's
   * key column, 10.5px mono and faint (workbench-keyboard, "Menus show the key").
   */
  variant?: ShortcutKeysVariant;
  /** Cap size for `caps`. */
  capSize?: KeyCapSize;
  className?: string;
}

export interface ShortcutHost {
  /** A catalogued shortcut, or one position of a range; nothing when the id is unknown. */
  useShortcut: (id: string | undefined, position?: number) => KeysPresentation | undefined;
  /** Keys outside the catalogue, in Windows form. */
  useKeys: (keys: readonly string[] | undefined) => KeysPresentation | undefined;
  /** The badge a control shows while Ctrl (⌘) is held, placed inside the control. */
  HeldKeyBadge: ComponentType<{
    id?: string;
    keys?: readonly string[];
    position?: number;
    side?: HeldKeySide;
  }>;
  /** A shortcut's keys as the person's keyboard names them. */
  ShortcutKeys: ComponentType<ShortcutKeysProps>;
  useKeyPlatform: () => KeyPlatform;
  /** Run `handler` when the catalogued shortcut is pressed inside `region`. */
  useHandler: (
    id: string,
    handler: () => void,
    options: { region?: RefObject<Element | null>; enabled?: boolean },
  ) => void;
}

/** The keys of the parts' own lists, which a page without the catalogue still names. */
const LIST_KEYS: Record<string, string> = {
  'menu-move': '↑↓',
  'menu-pick': '↵',
  'menu-close': 'Esc',
};

let host: ShortcutHost = {
  useShortcut: () => undefined,
  useKeys: (keys) => (keys ? { alternatives: [...keys], aria: undefined } : undefined),
  HeldKeyBadge: () => null,
  ShortcutKeys: ({ id, keys, capSize, className }) => {
    const text = keys?.join(' ') ?? (id ? LIST_KEYS[id] : undefined);
    return text ? (
      <KeyCap className={className} size={capSize ?? 'sm'}>
        {text}
      </KeyCap>
    ) : null;
  },
  useKeyPlatform: () => (/mac|iphone|ipad/iu.test(navigator.userAgent) ? 'mac' : 'windows'),
  useHandler: () => undefined,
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

/** A shortcut's keys as the person's keyboard names them. */
export function ShortcutKeys(props: ShortcutKeysProps) {
  const Keys = host.ShortcutKeys;
  return <Keys {...props} />;
}

/** Whether keys are named as on a Mac. */
export const useKeyPlatform: ShortcutHost['useKeyPlatform'] = () => host.useKeyPlatform();

/** Run `handler` when a shortcut of CLIO's catalogue is pressed inside `region`. */
export const useShortcut: ShortcutHost['useHandler'] = (id, handler, options) =>
  host.useHandler(id, handler, options);
