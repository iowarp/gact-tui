import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ClioMessageHistoryActions } from './message-history-actions';

afterEach(cleanup);

describe('ClioMessageHistoryActions', () => {
  it('requires explicit confirmation before removing later messages', async () => {
    const user = userEvent.setup();
    const onRewind = vi.fn().mockResolvedValue(undefined);

    render(<ClioMessageHistoryActions onRewind={onRewind} />, { wrapper: TooltipProvider });
    expect(screen.queryByRole('button', { name: 'Fork into a new conversation' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Rewind to here' }));

    expect(onRewind).not.toHaveBeenCalled();
    expect(screen.getByRole('alertdialog')).toHaveTextContent(
      'Files and artifacts already created or edited are kept.',
    );
    await user.click(screen.getByRole('button', { name: 'Remove later messages' }));
    expect(onRewind).toHaveBeenCalledOnce();
  });
});
