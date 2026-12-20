import {
  useEffect,
  useRef,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { cn } from '@/lib/utils';
import { useThemeKey } from '@/theme/runtime';

export type EmbedThemeMode = 'light' | 'dark';

export interface EmbedThemeState {
  theme: EmbedThemeMode;
  themeKey: string;
}

export interface EmbedSizeMetrics {
  width: number;
  height: number;
  scale: number;
}

/** Shared iframe classes so embedded viewers fill the workbench host instead of a fixed box. */
export const EMBED_IFRAME_FILL_CLASS = 'absolute inset-0 block h-full w-full border-0 bg-background';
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

function resolveThemeMode(themeKey: string): EmbedThemeMode {
  if (themeKey.endsWith(':dark')) return 'dark';
  if (themeKey.endsWith(':light')) return 'light';
  if (typeof document !== 'undefined' && document.documentElement.classList.contains('dark')) {
    return 'dark';
  }
  return 'light';
}

function currentDeviceScale(): number {
  const dpr = typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1;
  return Math.min(3, Math.max(1, Math.round(dpr * 100) / 100));
}

/**
 * Shared workbench embed host used by every embedded viewer (MCP Apps such as Burette,
 * HDF5/h5web, and the live shared browser hosting marimo and HTML).
 *
 * Guarantees one layout, resize, and theming contract:
 * - fills the available workbench space when `fill` is true (never a fixed box);
 * - tracks container resizes and devicePixelRatio changes with one ResizeObserver;
 * - propagates CLIO's active dark/light theme and CSS `color-scheme` to the host and embed.
 */
export function WorkbenchEmbedHost({
  fill = true,
  minHeight,
  debounceMs = 0,
  observeResize = true,
  className,
  onResize,
  onThemeChange,
  children,
  ...rest
}: {
  fill?: boolean;
  minHeight?: number;
  debounceMs?: number;
  observeResize?: boolean;
  className?: string;
  onResize?: (metrics: EmbedSizeMetrics) => void;
  onThemeChange?: (state: EmbedThemeState) => void;
  children: ReactNode | ((state: EmbedThemeState) => ReactNode);
} & Omit<React.HTMLAttributes<HTMLDivElement>, 'children' | 'onResize'>) {
  const hostRef = useRef<HTMLDivElement>(null);
  const themeKey = useThemeKey();
  const theme = resolveThemeMode(themeKey);
  const onResizeRef = useRef(onResize);
  const onThemeChangeRef = useRef(onThemeChange);

  useEffect(() => {
    onResizeRef.current = onResize;
  }, [onResize]);

  useEffect(() => {
    onThemeChangeRef.current = onThemeChange;
  }, [onThemeChange]);

  useEffect(() => {
    onThemeChangeRef.current?.({ theme, themeKey });
  }, [theme, themeKey]);

  useEffect(() => {
    const element = hostRef.current;
    if (!observeResize || !element || typeof ResizeObserver === 'undefined') return;
    let timer = 0;
    let last = '';
    let media: MediaQueryList | null = null;

    const report = () => {
      const { width, height } = element.getBoundingClientRect();
      if (width < 1 || height < 1) return;
      const w = Math.round(width);
      const h = Math.round(height);
      const scale = currentDeviceScale();
      const key = `${w}x${h}@${scale}`;
      if (key === last) return;
      last = key;
      onResizeRef.current?.({ width: w, height: h, scale });
    };

    const schedule = () => {
      if (debounceMs <= 0) {
        report();
        return;
      }
      window.clearTimeout(timer);
      timer = window.setTimeout(report, debounceMs);
    };

    const onScaleChange = () => {
      watchScale();
      report();
    };

    const watchScale = () => {
      media?.removeEventListener('change', onScaleChange);
      if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
      media = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
      media.addEventListener('change', onScaleChange);
    };

    report();
    watchScale();
    const observer = new ResizeObserver(schedule);
    observer.observe(element);
    window.addEventListener('resize', schedule);
    return () => {
      window.clearTimeout(timer);
      observer.disconnect();
      window.removeEventListener('resize', schedule);
      media?.removeEventListener('change', onScaleChange);
    };
  }, [debounceMs, observeResize]);

  const state: EmbedThemeState = { theme, themeKey };
  return (
    <div
      {...rest}
      ref={hostRef}
      data-slot={rest['data-slot' as keyof typeof rest] ?? 'workbench-embed-host'}
      data-embed-theme={theme}
      className={cn(
        'relative min-w-0 overflow-hidden',
        fill && 'flex h-full min-h-0 w-full flex-1 flex-col',
        className,
      )}
      style={{
        colorScheme: theme,
        ...(fill ? {} : minHeight !== undefined ? { minHeight } : {}),
        ...rest.style,
      }}
    >
      {typeof children === 'function' ? children(state) : children}
    </div>
  );
}
