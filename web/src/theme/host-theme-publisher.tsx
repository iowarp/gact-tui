import type { HostThemeSnapshot, HostThemeVariant } from '@clio/core/v3';
import { useEffect } from 'react';
import { useRepository } from '@/hooks/use-repository';
import { useTheme } from '@/providers/appearance-provider';
import { COLOR_TOKENS, FONT_TOKENS, LENGTH_TOKENS, type ThemeId } from './contract';
import { applyTheme, type ResolvedTheme } from './preference';
import { readThemeColor, readThemeFont } from './runtime';

const variantCache = new Map<string, HostThemeVariant>();

function cacheKey(theme: ResolvedTheme): string {
  return `${theme.id}:${theme.dark ? 'dark' : 'light'}`;
}

function pairedVariantTheme(theme: ResolvedTheme): ResolvedTheme {
  switch (theme.id) {
    case 'light':
      return { id: 'dark', dark: true };
    case 'dark':
      return { id: 'light', dark: false };
    case 'classic-light':
      return { id: 'classic-dark', dark: true };
    case 'classic-dark':
      return { id: 'classic-light', dark: false };
    case 'debug':
      return { id: 'debug', dark: !theme.dark };
    default: {
      const exhaustive: never = theme.id;
      return { id: exhaustive as ThemeId, dark: !theme.dark };
    }
  }
}

function readCurrentDomVariant(): HostThemeVariant {
  const root = document.documentElement;
  const computed = getComputedStyle(root);
  const tokens: Record<string, string> = {};
  for (const token of COLOR_TOKENS) {
    const value = readThemeColor(token);
    if (value && !value.includes('var(')) {
      tokens[token] = value;
    }
  }
  const fonts: Record<string, string> = {};
  for (const token of FONT_TOKENS) {
    const value = readThemeFont(token);
    if (value) {
      fonts[token] = value;
    }
  }
  const length: Record<string, string> = {};
  for (const token of LENGTH_TOKENS) {
    const value = computed.getPropertyValue(`--${token}`).trim();
    if (value) {
      length[token] = value;
    }
  }
  return { tokens, fonts, length };
}

function resolveSnapshot(active: ResolvedTheme): HostThemeSnapshot | null {
  if (typeof document === 'undefined') return null;
  const root = document.documentElement;
  const activeKey = cacheKey(active);
  const activeVariant = variantCache.get(activeKey) ?? readCurrentDomVariant();
  if (Object.keys(activeVariant.tokens).length === 0) {
    return null;
  }
  variantCache.set(activeKey, activeVariant);

  const paired = pairedVariantTheme(active);
  const pairedKey = cacheKey(paired);
  let pairedVariant = variantCache.get(pairedKey);
  if (!pairedVariant) {
    const hadSwitchPause = 'themeSwitching' in root.dataset;
    root.dataset.themeSwitching = '';
    try {
      applyTheme(root, paired);
      pairedVariant = readCurrentDomVariant();
      if (Object.keys(pairedVariant.tokens).length > 0) {
        variantCache.set(pairedKey, pairedVariant);
      }
    } finally {
      applyTheme(root, active);
      if (!hadSwitchPause) {
        delete root.dataset.themeSwitching;
      }
    }
  }
  const fallbackPaired = pairedVariant && Object.keys(pairedVariant.tokens).length > 0
    ? pairedVariant
    : activeVariant;
  const light = active.dark ? fallbackPaired : activeVariant;
  const dark = active.dark ? activeVariant : fallbackPaired;
  return {
    theme_id: active.id,
    color_scheme: active.dark ? 'dark' : 'light',
    tokens: activeVariant.tokens,
    fonts: activeVariant.fonts,
    length: activeVariant.length,
    variants: { light, dark },
  };
}

/** Publishes CLIO's resolved appearance tokens to the host for plugin-served pages. */
export function HostThemePublisher() {
  const repository = useRepository();
  const { resolvedTheme } = useTheme();

  useEffect(() => {
    const snapshot = resolveSnapshot(resolvedTheme);
    if (!snapshot) return;
    const controller = new AbortController();
    let retryTimer: number | undefined;
    repository.publishHostTheme(snapshot, controller.signal).catch(() => {
      if (controller.signal.aborted) return;
      retryTimer = window.setTimeout(() => {
        if (!controller.signal.aborted) {
          repository.publishHostTheme(snapshot, controller.signal).catch(() => undefined);
        }
      }, 2000);
    });
    return () => {
      controller.abort();
      if (retryTimer !== undefined) {
        window.clearTimeout(retryTimer);
      }
    };
  }, [repository, resolvedTheme]);

  return null;
}
