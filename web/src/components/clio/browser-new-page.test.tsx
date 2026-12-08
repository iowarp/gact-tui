import { describe, expect, it } from 'vitest';
import { normalizeBrowserAddress } from './use-browser-pages';

describe('normalizeBrowserAddress', () => {
  it('opens web addresses and adds the scheme a bare host leaves out', () => {
    expect(normalizeBrowserAddress('example.org/maps')).toBe('https://example.org/maps');
    expect(normalizeBrowserAddress(' https://ndp.example/x ')).toBe('https://ndp.example/x');
    expect(normalizeBrowserAddress('localhost:8000')).toBe('http://localhost:8000/');
    expect(normalizeBrowserAddress('127.0.0.1:5173/app')).toBe('http://127.0.0.1:5173/app');
  });

  it('refuses what the shared browser cannot open', () => {
    expect(normalizeBrowserAddress('')).toBeUndefined();
    expect(normalizeBrowserAddress('soil moisture')).toBeUndefined();
    expect(normalizeBrowserAddress('file:///etc/passwd')).toBeUndefined();
    expect(normalizeBrowserAddress('javascript://alert(1)')).toBeUndefined();
    expect(normalizeBrowserAddress('notes')).toBeUndefined();
  });
});
