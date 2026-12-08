import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ExternalLink } from './external-link';

const links = vi.hoisted(() => ({ openLink: vi.fn() }));
vi.mock('@/lib/open-link', () => ({ openLink: links.openLink }));

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

function link() {
  render(<ExternalLink href="https://iowarp.ai">Product website</ExternalLink>);
  return screen.getByRole('link', { name: 'Product website' });
}

describe('ExternalLink', () => {
  it('opens a plain click through openLink and keeps the page from navigating', () => {
    const anchor = link();
    expect(anchor).toHaveAttribute('href', 'https://iowarp.ai');
    expect(fireEvent.click(anchor)).toBe(false);
    expect(links.openLink).toHaveBeenCalledWith('https://iowarp.ai', {
      newTab: false,
      onOpenError: undefined,
    });
  });

  it.each([{ shiftKey: true }, { ctrlKey: true }, { metaKey: true }])(
    'asks for a new tab on a click with %o',
    (modifier) => {
      fireEvent.click(link(), modifier);
      expect(links.openLink).toHaveBeenCalledWith('https://iowarp.ai', {
        newTab: true,
        onOpenError: undefined,
      });
    },
  );

  it('asks for a new tab on a middle click and ignores other buttons', () => {
    const anchor = link();
    fireEvent(anchor, new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 2 }));
    expect(links.openLink).not.toHaveBeenCalled();
    fireEvent(anchor, new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }));
    expect(links.openLink).toHaveBeenCalledWith('https://iowarp.ai', {
      newTab: true,
      onOpenError: undefined,
    });
  });

  it('leaves a click its own handler prevented alone', () => {
    render(
      <ExternalLink href="https://iowarp.ai" onClick={(event) => event.preventDefault()}>
        Product website
      </ExternalLink>,
    );
    fireEvent.click(screen.getByRole('link', { name: 'Product website' }));
    expect(links.openLink).not.toHaveBeenCalled();
  });
});
