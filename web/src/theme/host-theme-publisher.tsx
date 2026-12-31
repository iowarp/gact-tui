import type { HostThemeSnapshot, HostThemeVariant } from '@clio/core/v3';
import { useEffect } from 'react';
import { onStartupWindowRevealed } from '@/lib/startup-window-reveal';
import { useRepository } from '@/hooks/use-repository';
import { useTheme } from '@/providers/appearance-provider';
import { useConnectionSettings } from '@/providers/connection-provider';
import { COLOR_TOKENS, FONT_TOKENS, LENGTH_TOKENS } from '@clio/view-kit/react/theme-tokens';
import type { ThemeId } from './contract';
import { applyTheme, type ResolvedTheme } from './preference';
import { readThemeColors, readThemeFont } from '@clio/view-kit/react/theme-values';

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
  const tokens = readThemeColors(COLOR_TOKENS);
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
  const { credentialsReady, hasActiveConnection = true } = useConnectionSettings();
  const { resolvedTheme } = useTheme();

  useEffect(() => {
    if (!credentialsReady || !hasActiveConnection) return;
    const controller = new AbortController();
    let deferTimer: number | undefined;
    let retryTimer: number | undefined;
    const cancelReveal = onStartupWindowRevealed(() => {
      if (controller.signal.aborted) return;
      // Yield past the reveal commit so resolving the paired theme never blocks first paint.
      deferTimer = window.setTimeout(() => {
        if (controller.signal.aborted) return;
        const snapshot = resolveSnapshot(resolvedTheme);
        if (!snapshot) return;
        repository.publishHostTheme(snapshot, controller.signal).catch(() => {
          if (controller.signal.aborted) return;
          retryTimer = window.setTimeout(() => {
            if (!controller.signal.aborted) {
              repository.publishHostTheme(snapshot, controller.signal).catch(() => undefined);
            }
          }, 2000);
        });
      }, 0);
    });
    return () => {
      cancelReveal();
      controller.abort();
      if (deferTimer !== undefined) {
        window.clearTimeout(deferTimer);
      }
      if (retryTimer !== undefined) {
        window.clearTimeout(retryTimer);
      }
    };
  }, [credentialsReady, hasActiveConnection, repository, resolvedTheme]);

  return null;
}
