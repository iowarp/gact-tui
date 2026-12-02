import type { MessageBehavior } from '@clio/core/v3';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ComponentProps } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TooltipProvider } from '@/components/ui/tooltip';
import { ClioComposerBehaviorControls } from './composer-behavior-controls';

afterEach(cleanup);

const behavior: MessageBehavior = {
  confirmation_policy: 'ask',
  execution_mode: 'execute',
  reasoning_effort: 'medium',
};

const ALL_LEVELS = ['off', 'low', 'medium', 'high', 'xhigh'] as const;

function mount(props: Partial<ComponentProps<typeof ClioComposerBehaviorControls>> = {}) {
  const onChange = vi.fn();
  const view = render(
    <TooltipProvider>
      <ClioComposerBehaviorControls
        behavior={behavior}
        modelControl={null}
        onChange={onChange}
        reasoningLevels={ALL_LEVELS}
        {...props}
      />
    </TooltipProvider>,
  );
  return { onChange, view };
}

function renderControls(
  overrides: Partial<MessageBehavior> = {},
  unrecognizedEffort?: string,
  reasoningLevels: readonly (typeof ALL_LEVELS)[number][] = ALL_LEVELS,
) {
  return mount({
    behavior: { ...behavior, ...overrides },
    reasoningLevels,
    unrecognizedEffort,
  }).onChange;
}

describe('ClioComposerBehaviorControls', () => {
  it('asks before bypassing protected-action checks', async () => {
    const user = userEvent.setup();
    const onChange = renderControls();

    await user.click(screen.getByRole('button', { name: 'Confirmation policy: Ask first' }));
    await user.click(screen.getByRole('menuitemradio', { name: /^Bypass checks/ }));
    expect(onChange).not.toHaveBeenCalled();
    const dialog = await screen.findByRole('alertdialog', {
      name: 'Bypass protected-action checks?',
    });
    await user.click(screen.getByRole('button', { name: 'Keep asking' }));
    expect(onChange).not.toHaveBeenCalled();
    expect(dialog).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Confirmation policy: Ask first' }));
    await user.click(screen.getByRole('menuitemradio', { name: /^Bypass checks/ }));
    await user.click(await screen.findByRole('button', { name: 'Bypass checks' }));
    expect(onChange).toHaveBeenCalledWith(
      expect.objectContaining({ confirmation_policy: 'bypass' }),
    );
  });
});
