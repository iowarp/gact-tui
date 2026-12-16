import { THEMES, type ThemeId, type ThemePreference } from './contract';

/** The theme choice is stored with the other UI preferences. */
export const APPEARANCE_STORAGE_KEY = 'clio.appearance.v1';
/** Where the earlier next-themes selector kept the choice; read once and migrated. */
const LEGACY_THEME_KEY = 'theme';
export const DEFAULT_THEME_PREFERENCE: ThemePreference = 'dark';
export const DARK_SCHEME_QUERY = '(prefers-color-scheme: dark)';

export interface ResolvedTheme {
  id: ThemeId;
  dark: boolean;
}

function availableTheme(value: unknown): ThemePreference | undefined {
  // Notebook followed the OS scheme; Light and Dark now carry its look, so System keeps it.
  if (value === 'system' || value === 'notebook') return 'system';
  // The retired Classic themes keep their scheme in the CLIO theme that replaced them.
  if (value === 'classic-light') return 'light';
  if (value === 'classic-dark') return 'dark';
  const theme = THEMES.find((candidate) => candidate.id === value);
  if (!theme || (theme.development && !import.meta.env.DEV)) return undefined;
  return theme.id;
}

/** Any stored value, including a missing or malformed one, becomes a theme this build offers. */
export function parseThemePreference(value: unknown): ThemePreference {
  return availableTheme(value) ?? DEFAULT_THEME_PREFERENCE;
}

/** The stored choice, migrating the legacy key when the appearance record has none. */
export function readThemePreference(storage: Pick<Storage, 'getItem'>): ThemePreference {
  try {
    const record = JSON.parse(storage.getItem(APPEARANCE_STORAGE_KEY) ?? '{}') as {
      theme?: unknown;
    };
    if (record && typeof record === 'object' && 'theme' in record) {
      return parseThemePreference(record.theme);
    }
    return parseThemePreference(storage.getItem(LEGACY_THEME_KEY));
  } catch {
    return DEFAULT_THEME_PREFERENCE;
  }
}

/** Fixed themes keep their scheme; System and system-following themes take the OS scheme. */
export function resolveTheme(preference: ThemePreference, systemDark: boolean): ResolvedTheme {
  if (preference === 'system') return { id: systemDark ? 'dark' : 'light', dark: systemDark };
  const theme = THEMES.find((candidate) => candidate.id === preference)!;
  return { id: theme.id, dark: theme.scheme === 'system' ? systemDark : theme.scheme === 'dark' };
}

/** Put the resolved theme on <html>, where `themes.css` and the `dark:` variant read it. */
export function applyTheme(root: HTMLElement, theme: ResolvedTheme): void {
  if (root.dataset.theme !== theme.id) root.dataset.theme = theme.id;
  root.classList.toggle('dark', theme.dark);
}

/** Switch themes in one frame: color transitions would otherwise stagger the change. */
export function switchTheme(root: HTMLElement, theme: ResolvedTheme): void {
  if (root.dataset.theme === theme.id && root.classList.contains('dark') === theme.dark) return;
  // index.css pauses transitions under this attribute; a runtime <style> is blocked by the desktop CSP.
  root.dataset.themeSwitching = '';
  applyTheme(root, theme);
  void getComputedStyle(root).color;
  // Keep the pause until the new colors have painted; a 1 ms timeout can fire before
  // the frame on WebKit, letting every surface's color transition run visibly.
  window.requestAnimationFrame(() =>
    window.requestAnimationFrame(() => {
      delete root.dataset.themeSwitching;
    }),
  );
}

/**
 * Follow OS scheme changes in the frame they happen. The media-query change
 * event fires before that frame's style and paint, while a React effect runs
 * after it, so switching here keeps every surface from showing one stale frame.
 */
export function followSystemScheme(preference: () => ThemePreference): () => void {
  const query = window.matchMedia(DARK_SCHEME_QUERY);
  const follow = (event: MediaQueryListEvent) =>
    switchTheme(document.documentElement, resolveTheme(preference(), event.matches));
  query.addEventListener('change', follow);
  return () => query.removeEventListener('change', follow);
}

/** Run before first paint by the boot script that `vite-plugin-theme.ts` injects. */
export function applyStoredTheme(): void {
  let preference = DEFAULT_THEME_PREFERENCE;
  try {
    preference = readThemePreference(window.localStorage);
  } catch {
    // Storage can be unavailable; the default theme still applies.
  }
  applyTheme(
    document.documentElement,
    resolveTheme(preference, window.matchMedia(DARK_SCHEME_QUERY).matches),
  );
}
