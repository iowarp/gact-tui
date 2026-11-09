import { useState } from 'react';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ConfirmDialog } from './confirm-dialog';

afterEach(cleanup);

function Harness({ onConfirm }: { onConfirm: () => unknown }) {
  const [open, setOpen] = useState(true);
  return (
    <TooltipProvider>
      <ConfirmDialog
        cancelLabel="Keep conversation"
        confirmLabel="Delete permanently"
        description="Removes it and its record from the service. This can’t be undone."
        onConfirm={onConfirm}
        onOpenChange={setOpen}
        open={open}
        pendingLabel="Deleting…"
        title="Delete Soil moisture regrid?"
        tone="destructive"
      />
    </TooltipProvider>
  );
}

describe('ConfirmDialog', () => {
  it('is an alert dialog that starts on the safe button and confirms with Ctrl+Enter', async () => {
    const onConfirm = vi.fn();
    render(<Harness onConfirm={onConfirm} />);
    const dialog = screen.getByRole('alertdialog', { name: 'Delete Soil moisture regrid?' });
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Keep conversation' })).toHaveFocus(),
    );
    await userEvent.keyboard('{Control>}{Enter}{/Control}');
    expect(onConfirm).toHaveBeenCalledOnce();
    await waitFor(() => expect(dialog).not.toBeInTheDocument());
  });

  it('stays open and busy while the confirmation runs, then closes', async () => {
    let finish: (value?: unknown) => void = () => undefined;
    const onConfirm = vi.fn(() => new Promise((resolve) => (finish = resolve)));
    render(<Harness onConfirm={onConfirm} />);
    await userEvent.click(screen.getByRole('button', { name: 'Delete permanently' }));
    expect(screen.getByRole('button', { name: 'Deleting…' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Keep conversation' })).toBeDisabled();
    await userEvent.keyboard('{Escape}');
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    await act(async () => finish());
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
  });

  it('stays open after a failed confirmation so it can be retried', async () => {
    const onConfirm = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(true);
    render(<Harness onConfirm={onConfirm} />);
    await userEvent.click(screen.getByRole('button', { name: 'Delete permanently' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Delete permanently' })).toBeEnabled(),
    );
    expect(screen.getByRole('alertdialog')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Delete permanently' }));
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(onConfirm).toHaveBeenCalledTimes(2);
  });
});
