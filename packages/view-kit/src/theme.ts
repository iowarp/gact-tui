import type { ViewContext } from '@clio/core/v3';

/**
 * CLIO's look, for a page: the MCP Apps style variables (`--color-background-primary`,
 * `--font-sans`, `--border-radius-md`...) with the values of the theme in use, light or dark.
 * `view-kit.css` gives them defaults, the spacing steps `--space-1` to `--space-8`, and the look
 * of plain HTML. The theme's own tokens come too, as `--clio-<token>`, for `view-kit-react.css`.
 */

let looks = 0;

/** Put the theme, light or dark, and the language on the page. `connect` does it by itself. */
export function applyTheme({ theme, locale }: Pick<ViewContext, 'theme' | 'locale'>): void {
  const root = document.documentElement;
  for (const [name, value] of Object.entries(theme.variables)) root.style.setProperty(name, value);
  root.dataset.theme = theme.mode;
  // Two themes can both be dark: what caches a colour (the React parts do) asks for this.
  root.dataset.look = String((looks += 1));
  root.style.colorScheme = theme.mode;
  root.lang = locale;
}

/** The value of a variable now, for a canvas or a chart, which cannot read CSS variables. */
export function themeValue(name: `--${string}`): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}

/** Whether the person asked for less motion. The stylesheet stops its own by itself. */
export function prefersReducedMotion(): boolean {
  return matchMedia('(prefers-reduced-motion: reduce)').matches;
}
