import { act, renderHook } from '@testing-library/react';
import type { PropsWithChildren } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AppearanceProvider, useAppearancePreferences, useTheme } from './appearance-provider';

function wrapper({ children }: PropsWithChildren) {
  return <AppearanceProvider>{children}</AppearanceProvider>;
}

function systemScheme(dark: boolean) {
  let listener: (() => void) | undefined;
  const query = { dark };
  vi.spyOn(window, 'matchMedia').mockImplementation(
    (media: string) =>
      ({
        get matches() {
          return query.dark;
        },
        media,
        addEventListener: (_type: string, callback: () => void) => {
          listener = callback;
        },
        removeEventListener: () => {
          listener = undefined;
        },
      }) as unknown as MediaQueryList,
  );
  return (next: boolean) => {
    query.dark = next;
    listener?.();
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
  delete document.documentElement.dataset.theme;
  document.documentElement.classList.remove('dark');
  delete document.documentElement.dataset.clioMotion;
  delete document.documentElement.dataset.clioInterfaceSize;
});

describe('appearance preferences', () => {
  it('persists the paste threshold, including off, and validates restored values', () => {
    const first = renderHook(() => useAppearancePreferences(), { wrapper });
    expect(first.result.current.pasteSourceThreshold).toBe(4000);
    act(() => first.result.current.setPasteSourceThreshold(1200));
    first.unmount();
    const restored = renderHook(() => useAppearancePreferences(), { wrapper });
    expect(restored.result.current.pasteSourceThreshold).toBe(1200);
    act(() => restored.result.current.setPasteSourceThreshold(0));
    restored.unmount();
    const disabled = renderHook(() => useAppearancePreferences(), { wrapper });
    expect(disabled.result.current.pasteSourceThreshold).toBe(0);
    act(() =>
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'clio.appearance.v1',
          newValue: JSON.stringify({ pasteSourceThreshold: -10 }),
        }),
      ),
    );
    expect(disabled.result.current.pasteSourceThreshold).toBe(4000);
  });
  it('restores the display-line preference and enforces its supported range', () => {
    const first = renderHook(() => useAppearancePreferences(), { wrapper });
    expect(first.result.current.collapseThreshold).toBe(5);
    act(() => first.result.current.setCollapseThreshold(8));
    first.unmount();
    const restored = renderHook(() => useAppearancePreferences(), { wrapper });
    expect(restored.result.current.collapseThreshold).toBe(8);
    act(() => restored.result.current.setCollapseThreshold(100));
    expect(restored.result.current.collapseThreshold).toBe(50);
    act(() => restored.result.current.setCollapseThreshold(-1));
    expect(restored.result.current.collapseThreshold).toBe(1);
  });

  it('accepts supported size changes across tabs and rejects invalid saved sizes', () => {
    window.localStorage.setItem('clio.appearance.v1', JSON.stringify({ interfaceSize: 999 }));
    const { result } = renderHook(() => useAppearancePreferences(), { wrapper });
    expect(result.current.interfaceSize).toBe(100);
    act(() =>
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'clio.appearance.v1',
          newValue: JSON.stringify({ interfaceSize: 125, hideDotFiles: true }),
        }),
      ),
    );
    expect(result.current.interfaceSize).toBe(125);
    expect(result.current.hideDotFiles).toBe(true);
    act(() =>
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'clio.appearance.v1',
          newValue: JSON.stringify({ interfaceSize: '150', hideDotFiles: true }),
        }),
      ),
    );
    expect(result.current.interfaceSize).toBe(100);
    expect(result.current.hideDotFiles).toBe(true);
  });

  it('moves a stored Notebook choice to System, which follows a later change', () => {
    const setSystemDark = systemScheme(false);
    window.localStorage.setItem('clio.appearance.v1', JSON.stringify({ theme: 'notebook' }));
    const { result } = renderHook(() => useTheme(), { wrapper });
    expect(result.current.theme).toBe('system');
    expect(result.current.resolvedTheme).toEqual({ id: 'light', dark: false });

    act(() => setSystemDark(true));
    expect(result.current.resolvedTheme).toEqual({ id: 'dark', dark: true });
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(document.documentElement.classList.contains('dark')).toBe(true);
  });

  it('keeps an earlier theme choice and ignores themes this build does not offer', () => {
    systemScheme(true);
    window.localStorage.setItem('theme', 'system');
    expect(renderHook(() => useTheme(), { wrapper }).result.current.resolvedTheme).toEqual({
      id: 'dark',
      dark: true,
    });
    window.localStorage.setItem('clio.appearance.v1', JSON.stringify({ theme: 'sepia' }));
    expect(renderHook(() => useTheme(), { wrapper }).result.current.theme).toBe('dark');
  });
});
