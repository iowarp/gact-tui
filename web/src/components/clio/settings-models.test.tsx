import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLiveStore } from '@/store/live-store';
import {
  acceptedParameter,
  catalog,
  catalogEntry,
  codexCatalog,
} from '@/test-fixtures/provider-catalog';
import { ModelsSettings } from './settings-models';

const { configuration, repository } = vi.hoisted(() => {
  const configuration = {
    configured: true,
    provider_id: 'codex',
    provider: 'codex',
    api_base: '',
    model: 'gpt-5.6-luna',
    thinking_level: 'medium',
    presets: [
      {
        id: 'codex',
        label: 'Codex',
        provider: 'codex',
        suggested_model: 'gpt-5.6-luna',
        requires_api_key: false,
        auth_method: 'subscription',
        is_authenticated: true,
        supports_live_catalog: true,
        supports_vision: true,
      },
    ],
  };
  return { configuration, repository: makeRepository(configuration) };

  function makeRepository(active: typeof configuration) {
    return {
      providers: vi.fn().mockResolvedValue([
        {
          id: 'codex',
          name: 'Codex',
          auth_methods: [],
          is_authenticated: true,
          metadata: {},
        },
      ]),
      languageModelConfiguration: vi.fn().mockResolvedValue(active),
      providerModels: vi.fn().mockResolvedValue({
        provider_id: 'codex',
        models: [{ id: 'gpt-5.6-luna', name: 'gpt-5.6-luna' }],
        source: 'codex_catalog',
      }),
      refreshProviderModels: vi.fn().mockResolvedValue([
        {
          provider: 'codex',
          discovered: [{ id: 'gpt-5.6-luna', name: 'gpt-5.6-luna' }],
          source: 'codex_catalog',
          default_model: 'gpt-5.6-luna',
          generated_at: '2026-08-23T05:00:00Z',
          added: [],
          removed: [],
          unchanged: ['gpt-5.6-luna'],
          rejected: [],
        },
      ]),
      providerHandshake: vi.fn().mockResolvedValue({
        models: [{ id: 'gpt-5.6-luna', name: 'gpt-5.6-luna' }],
        source: 'codex_catalog',
        connectivity: 'ok',
        auth: 'ok',
        latency_ms: 18.4,
        generated_at: '2026-08-23T05:00:00Z',
      }),
      installProviderSupport: vi.fn().mockResolvedValue({
        provider_id: 'claude_code',
        installed: true,
        instructions: 'installed',
      }),
      startProviderInstall: vi.fn(),
      providerInstallJobs: vi.fn().mockResolvedValue([]),
      authenticateProvider: vi.fn(),
      completeProviderAuthentication: vi.fn(),
      providerAuthStatus: vi.fn().mockResolvedValue({ state: 'pending', reason: '' }),
      logoutProvider: vi
        .fn()
        .mockResolvedValue({ is_authenticated: false, instructions: 'Signed out.' }),
      updateLanguageModelConfiguration: vi.fn(),
      saveProviderApiKey: vi.fn(),
      clearProviderApiKey: vi.fn(),
      providerCatalog: vi.fn(),
    };
  }
});

vi.mock('@/hooks/use-repository', () => ({ useRepository: () => repository }));
vi.mock('@/providers/connection-provider', () => ({
  useConnectionSettings: () => ({ settings: { endpoint: 'http://127.0.0.1' } }),
}));

beforeEach(() => {
  repository.providerCatalog.mockResolvedValue(codexCatalog());
});

afterEach(() => {
  cleanup();
  useLiveStore.getState().reset();
  vi.clearAllMocks();
  repository.languageModelConfiguration.mockReset().mockResolvedValue(configuration);
  repository.providerModels.mockReset().mockResolvedValue({
    provider_id: 'codex',
    models: [{ id: 'gpt-5.6-luna', name: 'gpt-5.6-luna' }],
    source: 'codex_catalog',
  });
  repository.updateLanguageModelConfiguration.mockReset();
  repository.providerCatalog.mockReset().mockResolvedValue(codexCatalog());
});

function renderModels(
  queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } }),
) {
  render(
    <MemoryRouter>
      <QueryClientProvider client={queryClient}>
        <ModelsSettings />
      </QueryClientProvider>
    </MemoryRouter>,
  );
  return queryClient;
}

describe('ModelsSettings', () => {
  it('keeps a saved value the model does not use, says so, and writes the whole set back', async () => {
    repository.languageModelConfiguration.mockResolvedValue({ ...configuration, top_k: 20 });
    repository.updateLanguageModelConfiguration.mockResolvedValueOnce(configuration);
    repository.providerCatalog.mockResolvedValue(
      catalog(
        catalogEntry('codex', [
          { model_id: 'gpt-5.6-luna', accepted_parameters: [acceptedParameter('temperature')] },
        ]),
      ),
    );
    const user = userEvent.setup();
    renderModels();

    const note = await screen.findByText(/Saved but not used by this model/u);
    expect(note).toHaveTextContent('Top K 20');
    await user.type(await screen.findByRole('textbox', { name: 'Temperature' }), '0.4');
    await user.tab();
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(repository.updateLanguageModelConfiguration).toHaveBeenCalled());
    const payload = repository.updateLanguageModelConfiguration.mock.calls[0]?.[0];
    // The service replaces the whole set, so the unused value rides along
    // (it is never sent to this model); the level is written only when changed.
    expect(payload).toMatchObject({ temperature: 0.4, top_k: 20 });
    expect(payload).not.toHaveProperty('thinking_level');
  });
});
