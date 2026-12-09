import type { SavedServer } from '@clio/core/v3';
import { PracticeTransport } from '@/lib/school/practice/practice-transport';

const DEFAULT_SERVERS: SavedServer[] = [
  {
    id: 'ollama',
    preset_id: 'ollama',
    // i18n-ignore: model provider fixture
    label: 'Ollama',
    address: 'http://localhost:11434',
    custom: false,
    check: {
      reachable: true,
      connectivity: 'ok',
      models: ['qwen3:32b', 'llama3.1:8b'],
      error: '',
      checked_at: '2026-10-01T09:00:00Z',
    },
  },
];

const INITIAL_LM_CONFIG = {
  configured: true,
  provider_id: 'ollama',
  provider: 'ollama',
  api_base: 'http://localhost:11434',
  model: 'qwen3:32b',
  temperature: null,
  max_tokens: null,
  provider_options: {},
  available_models: ['qwen3:32b', 'llama3.1:8b'],
  presets: [
    {
      id: 'ollama',
      provider_id: 'ollama',
      provider: 'ollama',
      // i18n-ignore: model provider fixture
      label: 'Ollama',
      api_base: 'http://localhost:11434',
      suggested_model: 'qwen3:32b',
      requires_api_key: false,
      local: true,
    },
    {
      id: 'custom_server',
      provider_id: 'openai',
      provider: 'openai',
      // i18n-ignore: model provider fixture
      label: 'Other',
      api_base: '',
      suggested_model: '',
      requires_api_key: false,
      local: true,
    },
    {
      id: 'openai',
      provider_id: 'openai',
      provider: 'openai',
      // i18n-ignore: model provider fixture
      label: 'OpenAI',
      api_base: 'https://api.openai.com/v1',
      suggested_model: 'gpt-5',
      requires_api_key: true,
      local: false,
    },
    {
      id: 'anthropic',
      provider_id: 'anthropic',
      provider: 'anthropic',
      // i18n-ignore: model provider fixture
      label: 'Anthropic',
      api_base: 'https://api.anthropic.com',
      suggested_model: 'claude-sonnet-4-5',
      requires_api_key: true,
      local: false,
    },
  ],
};

export function createProvidersTransport(emit: (event: string) => void): PracticeTransport {
  let servers: SavedServer[] = [...DEFAULT_SERVERS];
  let config = { ...INITIAL_LM_CONFIG };
  const keyedProviders = new Set<string>();

  const buildCatalog = () => ({
    authoritative: 'practice',
    providers: [
      {
        id: 'ollama',
        name: 'Ollama',
        kind: 'local',
        endpoint: 'http://localhost:11434',
        configuration_url: '',
        configured: true,
        reachable: true,
        health: 'healthy',
        models: [
          { id: 'qwen3:32b', label: 'Qwen3 32B', available: true },
          { id: 'llama3.1:8b', label: 'Llama 3.1 8B', available: true },
        ],
      },
      {
        id: 'openai',
        name: 'OpenAI',
        kind: 'cloud',
        endpoint: 'https://api.openai.com/v1',
        configuration_url: 'https://platform.openai.com/api-keys',
        configured: keyedProviders.has('openai'),
        reachable: keyedProviders.has('openai'),
        health: keyedProviders.has('openai') ? 'healthy' : 'unconfigured',
        models: keyedProviders.has('openai')
          ? [
              { id: 'gpt-5', label: 'GPT-5', available: true },
              // i18n-ignore: model name fixture
              { id: 'gpt-5-mini', label: 'GPT-5 mini', available: true },
            ]
          : [],
      },
      {
        id: 'anthropic',
        name: 'Anthropic',
        kind: 'cloud',
        endpoint: 'https://api.anthropic.com',
        configuration_url: 'https://console.anthropic.com/',
        configured: keyedProviders.has('anthropic'),
        reachable: keyedProviders.has('anthropic'),
        health: keyedProviders.has('anthropic') ? 'healthy' : 'unconfigured',
        models: keyedProviders.has('anthropic')
          ? [
              // i18n-ignore: model name fixture
              { id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5', available: true },
              // i18n-ignore: model name fixture
              { id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5', available: true },
            ]
          : [],
      },
    ],
  });

  return new PracticeTransport([
    {
      method: 'GET',
      pattern: /^\/v1\/providers(\?|$)/,
      handle: () => buildCatalog(),
    },
    {
      method: 'GET',
      pattern: '/v1/providers/lm',
      handle: () => config,
    },
    {
      method: 'PUT',
      pattern: '/v1/providers/lm',
      handle: (request) => {
        const body = (request.body ?? {}) as Record<string, unknown>;
        config = {
          ...config,
          provider_id: String(body.provider_id ?? config.provider_id),
          provider: String(body.provider ?? config.provider),
          api_base: String(body.api_base ?? config.api_base),
          model: String(body.model ?? config.model),
        };
        emit('default-changed');
        return config;
      },
    },
    {
      method: 'GET',
      pattern: /^\/v1\/providers\/servers(\?|$)/,
      handle: () => ({ servers }),
    },
    {
      method: 'POST',
      pattern: '/v1/providers/servers',
      handle: (request) => {
        const body = (request.body ?? {}) as {
          address?: string;
          label?: string;
          preset_id?: string;
        };
        // i18n-ignore: practice server fixture
        const label = body.label?.trim() || 'GPU node';
        const added: SavedServer = {
          id: `custom_${servers.length + 1}`,
          preset_id: body.preset_id || 'custom_server',
          label,
          address: body.address || 'http://gpu-node.example:8000/v1',
          custom: !body.preset_id || body.preset_id === 'custom_server',
          check: {
            reachable: true,
            connectivity: 'ok',
            models: ['vllm/qwen3-72b', 'vllm/llama3.3-70b'],
            error: '',
            checked_at: new Date().toISOString(),
          },
        };
        servers = [...servers.filter((s) => s.id !== added.id), added];
        emit('server-added');
        return added;
      },
    },
    {
      method: 'POST',
      pattern: /^\/v1\/providers\/([^/]+)\/auth$/,
      handle: (request) => {
        const match = request.path.match(/^\/v1\/providers\/([^/]+)\/auth$/);
        const id = match ? decodeURIComponent(match[1]!) : 'openai';
        keyedProviders.add(id);
        emit('key-added');
        return { ok: true, provider_id: id };
      },
    },
    {
      method: 'POST',
      pattern: /^\/v1\/providers\/([^/]+)\/handshake(\?|$)/,
      handle: (request) => {
        const match = request.path.match(/^\/v1\/providers\/([^/]+)\/handshake/);
        const id = match ? decodeURIComponent(match[1]!) : 'openai';
        return {
          provider_id: id,
          connectivity: 'ok',
          auth: 'ok',
          models:
            id === 'anthropic'
              ? ['claude-sonnet-4-5', 'claude-haiku-4-5']
              : ['gpt-5', 'gpt-5-mini'],
          error: null,
        };
      },
    },
    {
      method: 'GET',
      pattern: /^\/v1\/providers\/([^/]+)\/models$/,
      handle: (request) => {
        const match = request.path.match(/^\/v1\/providers\/([^/]+)\/models$/);
        const id = match ? decodeURIComponent(match[1]!) : 'openai';
        return {
          provider_id: id,
          models:
            id === 'anthropic'
              ? ['claude-sonnet-4-5', 'claude-haiku-4-5']
              : ['gpt-5', 'gpt-5-mini'],
        };
      },
    },
    {
      method: 'GET',
      pattern: '/v1/providers/support/installs',
      handle: () => ({ installs: [] }),
    },
  ]);
}
