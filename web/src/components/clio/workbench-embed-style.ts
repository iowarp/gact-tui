import type { CSSProperties } from 'react';

export type EmbedThemeMode = 'light' | 'dark';

/** Shared iframe classes so embedded viewers fill the workbench host instead of a fixed box. */
export const EMBED_IFRAME_FILL_CLASS =
  'absolute inset-0 block h-full w-full border-0 bg-background';
export const EMBED_IFRAME_INLINE_CLASS = 'block w-full border-0 bg-background';

export function embedIframeStyle(
  theme: EmbedThemeMode,
  fill: boolean,
  height?: number,
): CSSProperties {
  return fill
    ? { colorScheme: theme }
    : { colorScheme: theme, ...(height !== undefined ? { height } : {}) };
}
