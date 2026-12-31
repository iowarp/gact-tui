/** The themes the app has. What each one gives a value is in the view kit's `theme-tokens.ts`. */

/** A theme's id, which `themes.css` selects with `:root[data-theme='<id>']`. */
export type ThemeId = 'light' | 'dark' | 'classic-light' | 'classic-dark' | 'debug';
/** What the person picks. `system` follows the OS between Light and Dark. */
export type ThemePreference = 'system' | ThemeId;

export interface ThemeDefinition {
  id: ThemeId;
  label: string;
  /** `system` themes have a light and a dark variant and follow `prefers-color-scheme`. */
  scheme: 'light' | 'dark' | 'system';
  /** Shown in the selector only in development builds. */
  development?: boolean;
}

export const THEMES: readonly ThemeDefinition[] = [
  { id: 'light', label: 'Light', scheme: 'light' },
  { id: 'dark', label: 'Dark', scheme: 'dark' },
  { id: 'classic-light', label: 'Cool', scheme: 'light' },
  { id: 'classic-dark', label: 'Neutral', scheme: 'dark' },
  { id: 'debug', label: 'Debug', scheme: 'system', development: true },
];
