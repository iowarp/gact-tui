import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PromptInputProvider } from '@/components/ai-elements/prompt-input';
import type { InlineReferenceSelection } from '@/lib/composer-reference-domain';
import { LiveConnection } from '@/test/live-connection';
import { ClioComposer, type ClioComposerProps } from './composer';

const repositoryMocks = vi.hoisted(() => ({
  workspaceReferences: vi.fn(),
}));

vi.mock('@/hooks/use-repository', () => ({ useRepository: () => repositoryMocks }));
vi.mock('@/providers/connection-provider', () => ({
  useConnectionSettings: () => ({ settings: { endpoint: 'http://clio.test' } }),
}));
vi.mock('sonner', () => ({ toast: { dismiss: vi.fn(), error: vi.fn(), success: vi.fn() } }));

afterEach(cleanup);

/** The composer's editor: a combobox because it drives the reference popover. */
/** The editor places the caret after a selected token on the next frame; type after it lands. */
async function caretSettles(): Promise<void> {
  await act(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
}

function composerEditor(): HTMLElement {
  return screen.getByRole('combobox', { name: /^Ask / });
}

beforeEach(() => {
  repositoryMocks.workspaceReferences.mockReset();
  repositoryMocks.workspaceReferences.mockResolvedValue([]);
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string): MediaQueryList => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(() => false),
      matches: true,
      media: query,
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    }),
    writable: true,
  });
});

function renderComposer({
  onOpenReference,
  onSubmit = vi.fn(async () => undefined),
  state = 'completed',
}: {
  onOpenReference?: ClioComposerProps['onOpenReference'];
  onSubmit?: ClioComposerProps['onSubmit'];
  state?: 'completed' | 'running';
} = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <PromptInputProvider>
        <ClioComposer
          attachments={false}
          contextReferences
          effort="medium"
          model="gpt-5.6-luna"
          onOpenReference={onOpenReference}
          onSubmit={onSubmit}
          provider="codex"
          state={state}
          workspaceId="workspace_1"
        />
      </PromptInputProvider>
    </QueryClientProvider>,
    { wrapper: LiveConnection },
  );
  return { onSubmit };
}

const artifactReference = {
  kind: 'artifact' as const,
  id: 'artifact_plot',
  label: 'Displacement plot',
  detail: 'Displacement plot v3 (image)',
  media_type: 'image/png',
  revision: 'v3',
  navigation: { artifact_id: 'artifact_plot' },
};

const readmeReference = {
  kind: 'workspace_file' as const,
  id: 'README.md',
  label: 'README.md',
  detail: 'README.md (400 bytes)',
  media_type: 'text/markdown',
  revision: 'stat:1:400',
  navigation: { path: 'README.md' },
};

describe('composer reference selection', () => {
  it('turns an @ selection into a structured reference and keeps its mention in the text', async () => {
    repositoryMocks.workspaceReferences.mockResolvedValue([artifactReference]);
    const user = userEvent.setup();
    const { onSubmit } = renderComposer();
    const input = composerEditor();

    await user.type(input, '@plot');
    await user.click(await screen.findByRole('option', { name: /Displacement plot/ }));

    expect(
      await screen.findByRole('button', { name: 'Open artifact Displacement plot' }),
    ).toBeVisible();
    await user.type(input, 'needs a clearer legend{Enter}');

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          text: '@Displacement plot needs a clearer legend',
          references: [
            {
              type: 'context_ref',
              ref_kind: 'artifact',
              ref_id: 'artifact_plot',
              label: 'Displacement plot',
              revision: 'v3',
            },
          ],
        }),
      ),
    );
  });

  it('adds one token when the same reference is selected twice', async () => {
    // A single activation can reach `select` more than once — a pointer path and
    // cmdk's own click path can both fire for one press. The guard that treats a
    // reference already in the draft as nothing-to-add is what keeps that safe,
    // so it is asserted directly rather than left to whichever path wins a race.
    repositoryMocks.workspaceReferences.mockResolvedValue([artifactReference]);
    const user = userEvent.setup();
    const { onSubmit } = renderComposer();
    const input = composerEditor();

    await user.type(input, '@plot');
    await user.click(await screen.findByRole('option', { name: /Displacement plot/ }));
    await caretSettles();
    await user.type(input, ' @plot');
    await user.click(await screen.findByRole('option', { name: /Displacement plot/ }));
    await caretSettles();

    expect(screen.getAllByRole('button', { name: 'Open artifact Displacement plot' })).toHaveLength(
      1,
    );
    await user.type(input, '{Enter}');

    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(
        expect.objectContaining({
          references: [expect.objectContaining({ ref_id: 'artifact_plot' })],
        }),
      ),
    );
  });

  it('uses arrow keys and Enter to select a reference instead of submitting literal @ text', async () => {
    repositoryMocks.workspaceReferences.mockResolvedValue([
      readmeReference,
      {
        kind: 'artifact',
        id: 'artifact_notes',
        label: 'Review notes.md',
        detail: 'Review notes.md v2 (document)',
        media_type: 'text/markdown',
        revision: 'v2',
        navigation: { artifact_id: 'artifact_notes' },
      },
    ]);
    const user = userEvent.setup();
    const { onSubmit } = renderComposer();
    const input = composerEditor();

    // Only local files are listed before a word is typed; a few letters bring the rest.
    await user.type(input, '@Rev');
    await screen.findByRole('option', { name: /Review notes.md/ });
    await user.keyboard('{ArrowDown}{Enter}');

    expect(onSubmit).not.toHaveBeenCalled();
    expect(document.querySelector('input[name="message"]')).toHaveValue(' ');
    expect(screen.getByRole('button', { name: 'Open artifact Review notes.md' })).toBeVisible();
    await caretSettles();

    await user.type(input, 'Make the conclusion clearer.{Enter}');
    await waitFor(() => expect(onSubmit).toHaveBeenCalledOnce());
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        text: '@Review notes.md Make the conclusion clearer.',
        references: [
          {
            type: 'context_ref',
            ref_kind: 'artifact',
            ref_id: 'artifact_notes',
            label: 'Review notes.md',
            revision: 'v2',
          },
        ],
      }),
    );
  });

  it('keeps selected references across the composer remount the draft text survives', async () => {
    repositoryMocks.workspaceReferences.mockResolvedValue([artifactReference]);
    const user = userEvent.setup();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    // The welcome→docked flip re-keys the composer, which remounts it. The
    // draft owner outside the composer is what makes text survive that; the
    // references it carries have to survive it the same way.
    function DraftOwner() {
      const [draft, setDraft] = useState('');
      const [references, setReferences] = useState<readonly InlineReferenceSelection[]>([]);
      const [variant, setVariant] = useState<'docked' | 'welcome'>('welcome');
      return (
        <QueryClientProvider client={queryClient}>
          <button onClick={() => setVariant('docked')} type="button">
            Settle transcript
          </button>
          <PromptInputProvider key={variant}>
            <ClioComposer
              attachments={false}
              contextReferences
              effort="medium"
              key={variant}
              model="gpt-5.6-luna"
              onReferencesChange={setReferences}
              onSubmit={vi.fn(async () => undefined)}
              onValueChange={setDraft}
              provider="codex"
              references={references}
              state="completed"
              value={draft}
              variant={variant}
              workspaceId="workspace_1"
            />
          </PromptInputProvider>
        </QueryClientProvider>
      );
    }
    render(<DraftOwner />, { wrapper: LiveConnection });

    await user.type(composerEditor(), '@plot');
    await user.click(await screen.findByRole('option', { name: /Displacement plot/ }));
    expect(
      await screen.findByRole('button', { name: 'Open artifact Displacement plot' }),
    ).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Settle transcript' }));

    expect(
      await screen.findByRole('button', { name: 'Open artifact Displacement plot' }),
    ).toBeVisible();
  });
});
