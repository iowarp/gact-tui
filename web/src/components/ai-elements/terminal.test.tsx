import { describe, expect, it } from 'vitest';
import { resolveAnsiComponent } from './terminal';

describe('resolveAnsiComponent', () => {
  const Renderer = ({ children }: { children?: React.ReactNode }) => <>{children}</>;

  it('preserves a direct component export', () => {
    expect(resolveAnsiComponent(Renderer)).toBe(Renderer);
  });

  it('unwraps the CommonJS default shape returned by the browser bundle', () => {
    expect(resolveAnsiComponent({ default: Renderer })).toBe(Renderer);
    expect(resolveAnsiComponent({ default: { default: Renderer } })).toBe(Renderer);
  });

  it('rejects a package shape without a component', () => {
    expect(() => resolveAnsiComponent({ default: {} })).toThrow(
      'ansi-to-react did not resolve to a React component',
    );
  });
});
