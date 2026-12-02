import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { composerEditor, installMatchMedia, renderComposer } from '@/test/composer-harness';
import type { ClioComposerProps } from './composer';

// Composer attachments reach the send and survive a rejected one.

const repositoryMocks = vi.hoisted(() => ({
  workspaceReferences: vi.fn(),
}));

vi.mock('@/hooks/use-repository', () => ({ useRepository: () => repositoryMocks }));
vi.mock('@/providers/connection-provider', () => ({
  useConnectionSettings: () => ({ settings: { endpoint: 'http://clio.test' } }),
}));
vi.mock('sonner', () => ({ toast: { dismiss: vi.fn(), error: vi.fn(), success: vi.fn() } }));

afterEach(cleanup);

beforeEach(() => {
  repositoryMocks.workspaceReferences.mockReset();
  repositoryMocks.workspaceReferences.mockResolvedValue([]);
  installMatchMedia();
});

describe('ClioComposer attachments', () => {
  it('adds and submits every file selected in one picker interaction', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn(async () => undefined);
    renderComposer({ attachments: true, onSubmit });

    const files = [
      new File(['# First'], 'first.md', { type: 'text/markdown' }),
      new File(['print("second")'], 'second.py', { type: 'text/x-python' }),
    ];
    const picker = screen.getByLabelText('Upload files');

    expect(picker).toHaveAttribute('multiple');
    await user.upload(picker, files);

    expect(screen.getByRole('button', { name: 'Open first.md' })).toBeVisible();
    expect(screen.getByRole('button', { name: 'Open second.py' })).toBeVisible();

    await user.type(composerEditor(), 'Inspect both files.{Enter}');

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          files: [
            expect.objectContaining({ filename: 'first.md', mediaType: 'text/markdown' }),
            expect.objectContaining({ filename: 'second.py', mediaType: 'text/x-python' }),
          ],
          text: 'Inspect both files.',
        }),
      ),
    );
  });

  it('keeps a rejected attachment retryable without a stale uploading state', async () => {
    const user = userEvent.setup();
    let attempt = 0;
    const onSubmit = vi.fn<ClioComposerProps['onSubmit']>(async (value) => {
      value.onUploadProgress({ filename: 'field-map.png', loaded: 6, total: 6 });
      attempt += 1;
      if (attempt === 1) {
        throw new Error('The selected model cannot receive this image resource.');
      }
    });
    renderComposer({ attachments: true, onSubmit });
    await user.upload(
      screen.getByLabelText('Upload files'),
      new File(['pixels'], 'field-map.png', { type: 'image/png' }),
    );
    const input = composerEditor();

    await user.type(input, 'Describe the image.{Enter}');

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('Uploading field-map.png 100%')).not.toBeInTheDocument();
    const attachment = screen.getByRole('button', { name: 'Open field-map.png' });
    expect(attachment).toBeVisible();
    // A rejected upload must not keep reading as a healthy local attachment.
    expect(
      within(attachment).getByRole('img', { name: 'Attachment status: Unavailable' }),
    ).toBeVisible();
    await user.hover(attachment);
    expect(await screen.findByRole('status', { name: 'Upload status: Failed' })).toBeVisible();
    expect(
      screen.getByText('The selected model cannot receive this image resource.'),
    ).toBeVisible();
    expect(input).toHaveTextContent('Describe the image.');

    await user.click(screen.getByRole('button', { name: /^Send$/ }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledTimes(2));
    expect(screen.queryByText('Uploading field-map.png 100%')).not.toBeInTheDocument();
    // The accepted retry clears the tray, so no stale failure is left behind.
    expect(screen.queryByRole('button', { name: 'Open field-map.png' })).not.toBeInTheDocument();
  });
});
