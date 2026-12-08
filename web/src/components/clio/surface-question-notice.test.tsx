import type { A2UISurface, PendingInteraction } from '@clio/core/v3';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ClioPendingInteractions } from './pending-interactions';

afterEach(cleanup);

const surface: A2UISurface = {
  id: 'view',
  session_id: 'child',
  catalog_id: 'catalog',
  protocol_version: '0.9.1',
  revision: 1,
  state: 'ready',
  messages: [],
};
function pending(overrides: Partial<PendingInteraction> = {}): PendingInteraction {
  return {
    id: 'a2ui:child:view',
    kind: 'a2ui',
    owner_session_id: 'child',
    attended_session_id: 'root',
    status: 'pending',
    title: 'Interactive view',
    prompt: 'Review cleanup',
    source: { protocol: 'native', surface_id: 'view' },
    created_at: '2026-10-15T00:00:00Z',
    ...overrides,
  };
}
function mount(interaction: PendingInteraction, rawSurface: A2UISurface | null = surface) {
  const open = vi.fn();
  const respond = vi.fn(async () => undefined);
  const refetch = vi.fn();
  render(
    <ClioPendingInteractions
      interactions={[interaction]}
      onResponse={respond}
      onOpenSurfaceQuestion={open}
      onRefetchSurfaces={refetch}
      surfaces={rawSurface ? { view: rawSurface } : {}}
      ownerLabels={{ child: 'Researcher' }}
      viewedSessionId="root"
    />,
  );
  return { open, respond, refetch };
}

describe('A2UI response notices', () => {
  it('does not navigate to another owner with the same surface id', () => {
    const { open } = mount(pending(), { ...surface, session_id: 'foreign' });
    expect(screen.getByText('The linked view belongs to another conversation.')).toBeVisible();
    expect(screen.getByRole('button', { name: 'Go to question' })).toBeDisabled();
    expect(open).not.toHaveBeenCalled();
  });
});
