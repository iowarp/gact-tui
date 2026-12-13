import type { SavedServer } from '@clio/core/v3';
import { t } from '@lingui/core/macro';
import { CUSTOM_SERVER_PRESET_ID } from '@/lib/local-servers';
import { PracticeTransport } from '@/lib/school/practice/practice-transport';

const nowIso = () => new Date().toISOString();

function createDefaultServers(): SavedServer[] {
  return [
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
        checked_at: nowIso(),
      },
    },
  ];
}

function buildPresets(keyedProviders: ReadonlySet<string>, servers: readonly SavedServer[]) {
  const custom = servers.find((server) => server.custom);
  return [
    {
      id: 'ollama',
      provider_id: 'ollama',
      provider: 'ollama',
      // i18n-ignore: model provider fixture
      label: 'Ollama',
      api_base: 'http://localhost:11434',
      suggested_model: 'qwen3:32b',
      requires_api_key: false,
      is_authenticated: true,
      local: true,
      status: 'ready',
    },
    {
      id: CUSTOM_SERVER_PRESET_ID,
      provider_id: CUSTOM_SERVER_PRESET_ID,
      provider: 'openai',
      // i18n-ignore: model provider fixture
      label: custom?.label || 'Other',
      api_base: custom?.address || '',
      suggested_model: custom?.check?.models?.[0] || '',
      requires_api_key: false,
      is_authenticated: true,
      local: true,
      status: 'ready',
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
      is_authenticated: keyedProviders.has('openai'),
      local: false,
      status: keyedProviders.has('openai') ? 'ready' : 'needs_api_key',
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
      is_authenticated: keyedProviders.has('anthropic'),
      local: false,
      status: keyedProviders.has('anthropic') ? 'ready' : 'needs_api_key',
    },
  ];
}

export function createProvidersPractice(emit: (event: string) => void) {
  let servers: SavedServer[] = createDefaultServers();
  const keyedProviders = new Set<string>();
  let config = {
    configured: true,
    provider_id: 'ollama',
    provider: 'ollama',
    api_base: 'http://localhost:11434',
    model: 'qwen3:32b',
    provider_options: {},
    available_models: ['qwen3:32b', 'llama3.1:8b'],
  };

  const ensureServerAdded = () => {
    const address = 'http://gpu-node.example:8000/v1';
    if (servers.some((s) => s.address === address)) return;
    servers = [
      ...servers,
      {
        id: 'custom_2',
        preset_id: CUSTOM_SERVER_PRESET_ID,
        label: t`GPU node`,
        address,
        custom: true,
        check: {
          reachable: true,
          connectivity: 'ok',
          models: ['vllm/qwen3-72b', 'vllm/llama3.3-70b'],
          error: '',
          checked_at: nowIso(),
        },
      },
    ];
  };

  const ensureServerDefault = () => {
    ensureServerAdded();
    config = {
      ...config,
      provider_id: CUSTOM_SERVER_PRESET_ID,
      provider: CUSTOM_SERVER_PRESET_ID,
      api_base: 'http://gpu-node.example:8000/v1',
      model: 'vllm/qwen3-72b',
      available_models: ['vllm/qwen3-72b', 'vllm/llama3.3-70b'],
    };
  };

  const ensureKeyAdded = () => {
    ensureServerDefault();
    keyedProviders.add('openai');
  };

  const makeModel = (
    providerId: string,
    providerKind: string,
    endpoint: string,
    modelId: string,
  ) => ({
    provider_id: providerId,
    provider_kind: providerKind,
    endpoint,
    deployment: '',
    model_id: modelId,
    revision: '',
    aliases: [],
    modalities: ['text'],
    reasoning: { supported: false, parameter: '', levels: [] },
    native_tool_calling: true,
    availability: 'available',
    evidence: {
      source: 'practice',
      generated_at: nowIso(),
      live: true,
      context_source: 'practice',
    },
    failure: '',
  });

  const buildCatalog = () => {
    const custom = servers.find((server) => server.custom);
    return {
      authoritative: 'practice',
      providers: [
        {
          id: 'ollama',
          name: 'Ollama',
          kind: 'local',
          endpoint: 'http://localhost:11434',
          configuration_url: '',
          connectivity: 'ok',
          auth: 'not_required',
          health: 'ready',
          freshness: { generated_at: nowIso(), source: 'practice' },
          failure: '',
          checking: false,
          models: [
            makeModel('ollama', 'local', 'http://localhost:11434', 'qwen3:32b'),
            makeModel('ollama', 'local', 'http://localhost:11434', 'llama3.1:8b'),
          ],
        },
        ...(custom
          ? [
              {
                id: CUSTOM_SERVER_PRESET_ID,
                name: custom.label,
                kind: 'local',
                endpoint: custom.address,
                configuration_url: '',
                connectivity: 'ok',
                auth: 'not_required',
                health: 'ready',
                freshness: { generated_at: nowIso(), source: 'practice' },
                failure: '',
                checking: false,
                models: (custom.check?.models ?? ['vllm/qwen3-72b', 'vllm/llama3.3-70b']).map(
                  (modelId) => makeModel(CUSTOM_SERVER_PRESET_ID, 'local', custom.address, modelId),
                ),
              },
            ]
          : []),
        {
          id: 'openai',
        name: 'OpenAI',
        kind: 'cloud',
        endpoint: 'https://api.openai.com/v1',
        configuration_url: 'https://platform.openai.com/api-keys',
        connectivity: keyedProviders.has('openai') ? 'ok' : 'unconfigured',
        auth: keyedProviders.has('openai') ? 'authenticated' : 'missing',
        health: keyedProviders.has('openai') ? 'ready' : 'unconfigured',
        freshness: { generated_at: nowIso(), source: 'practice' },
        failure: '',
        checking: false,
        models: keyedProviders.has('openai')
          ? [
              makeModel('openai', 'cloud', 'https://api.openai.com/v1', 'gpt-5'),
              makeModel('openai', 'cloud', 'https://api.openai.com/v1', 'gpt-5-mini'),
            ]
          : [],
      },
      {
        id: 'anthropic',
        name: 'Anthropic',
        kind: 'cloud',
        endpoint: 'https://api.anthropic.com',
        configuration_url: 'https://console.anthropic.com/',
        connectivity: keyedProviders.has('anthropic') ? 'ok' : 'unconfigured',
        auth: keyedProviders.has('anthropic') ? 'authenticated' : 'missing',
        health: keyedProviders.has('anthropic') ? 'ready' : 'unconfigured',
        freshness: { generated_at: nowIso(), source: 'practice' },
        failure: '',
        checking: false,
        models: keyedProviders.has('anthropic')
          ? [
              makeModel('anthropic', 'cloud', 'https://api.anthropic.com', 'claude-sonnet-4-5'),
              makeModel('anthropic', 'cloud', 'https://api.anthropic.com', 'claude-haiku-4-5'),
            ]
          : [],
      },
    ],
    };
  };

  const transport = new PracticeTransport([
    {
      method: 'GET',
      pattern: /^\/v1\/provider-catalog(\?|$)/,
      handle: () => buildCatalog(),
    },
    {
      method: 'GET',
      pattern: /^\/v1\/providers(\?|$)/,
      handle: () => ({
        providers: [
          {
            id: 'ollama',
            name: 'Ollama',
            auth_methods: [],
            is_authenticated: true,
            default_model: 'qwen3:32b',
            api_base: 'http://localhost:11434',
          },
          {
            id: 'openai',
            name: 'OpenAI',
            auth_methods: ['api_key'],
            is_authenticated: keyedProviders.has('openai'),
            default_model: 'gpt-5',
            api_base: 'https://api.openai.com/v1',
          },
          {
            id: 'anthropic',
            name: 'Anthropic',
            auth_methods: ['api_key'],
            is_authenticated: keyedProviders.has('anthropic'),
            default_model: 'claude-sonnet-4-5',
            api_base: 'https://api.anthropic.com',
          },
        ],
      }),
    },
    {
      method: 'GET',
      pattern: '/v1/providers/lm',
      handle: () => ({ ...config, presets: buildPresets(keyedProviders, servers) }),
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
        return { ...config, presets: buildPresets(keyedProviders, servers) };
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
        const isCustom = !body.preset_id || body.preset_id === CUSTOM_SERVER_PRESET_ID;
        const address = body.address || 'http://gpu-node.example:8000/v1';
        const existing = servers.find((s) => s.address === address);
        const added: SavedServer = {
          id: existing?.id ?? (isCustom ? `custom_${servers.length + 1}` : body.preset_id!),
          preset_id: body.preset_id || CUSTOM_SERVER_PRESET_ID,
          label,
          address,
          custom: isCustom,
          check: {
            reachable: true,
            connectivity: 'ok',
            models: ['vllm/qwen3-72b', 'vllm/llama3.3-70b'],
            error: '',
            checked_at: nowIso(),
          },
        };
        servers = [...servers.filter((s) => s.id !== added.id && s.address !== added.address), added];
        emit('server-added');
        return added;
      },
    },
    {
      method: 'GET',
      pattern: /^\/v1\/providers\/([^/]+)\/handshake(\?|$)/,
      handle: (request) => {
        const match = request.path.match(/^\/v1\/providers\/([^/]+)\/handshake/);
        const id = match ? decodeURIComponent(match[1]!) : 'openai';
        const authenticated =
          id === 'ollama' || id === CUSTOM_SERVER_PRESET_ID || keyedProviders.has(id);
        const models =
          id === 'openai'
            ? [{ id: 'gpt-5', label: 'GPT-5', name: 'GPT-5', context_window: 400_000 }]
            : id === 'anthropic'
              ? [
                  {
                    id: 'claude-sonnet-4-5',
                    // i18n-ignore: model name
                    label: 'Claude Sonnet 4.5',
                    // i18n-ignore: model name
                    name: 'Claude Sonnet 4.5',
                    context_window: 200_000,
                  },
                ]
              : id === CUSTOM_SERVER_PRESET_ID
                ? [{ id: 'vllm/qwen3-72b', label: 'vllm/qwen3-72b', name: 'vllm/qwen3-72b' }]
                : [{ id: 'qwen3:32b', label: 'Qwen3 32B', name: 'Qwen3 32B' }];
        return {
          models,
          source: 'practice',
          connectivity: 'ok',
          auth: authenticated ? 'ok' : 'missing',
          latency_ms: 18,
          generated_at: nowIso(),
        };
      },
    },
    {
      method: 'POST',
      pattern: /^\/v1\/providers\/([^/]+)\/auth$/,
      handle: (request) => {
        const match = request.path.match(/^\/v1\/providers\/([^/]+)\/auth$/);
        const id = match ? decodeURIComponent(match[1]!) : 'openai';
        const body = (request.body ?? {}) as { action?: string };
        const clearing = body.action === 'clear_api_key' || body.action === 'logout';
        if (clearing) {
          keyedProviders.delete(id);
        } else {
          keyedProviders.add(id);
          emit('key-added');
        }
        return {
          provider_id: id,
          is_authenticated: !clearing,
          instructions: '',
        };
      },
    },
    {
      method: 'POST',
      pattern: /^\/v1\/providers\/([^/]+)\/handshake(\?|$)/,
      handle: (request) => {
        const match = request.path.match(/^\/v1\/providers\/([^/]+)\/handshake/);
        const id = match ? decodeURIComponent(match[1]!) : 'openai';
        const models =
          id === 'anthropic'
            ? [
                {
                  id: 'claude-sonnet-4-5',
                  // i18n-ignore: model name
                  label: 'Claude Sonnet 4.5',
                  // i18n-ignore: model name
                  name: 'Claude Sonnet 4.5',
                  context_window: 200_000,
                },
              ]
            : [{ id: 'gpt-5', label: 'GPT-5', name: 'GPT-5', context_window: 400_000 }];
        return {
          models,
          source: 'practice',
          connectivity: 'ok',
          auth: 'ok',
          latency_ms: 18,
          generated_at: nowIso(),
        };
      },
    },
    {
      method: 'GET',
      pattern: /^\/v1\/providers\/([^/]+)\/models(\?|$)/,
      handle: (request) => {
        const match = request.path.match(/^\/v1\/providers\/([^/]+)\/models/);
        const id = match ? decodeURIComponent(match[1]!) : 'openai';
        const models =
          id === 'anthropic'
            ? [
                {
                  id: 'claude-sonnet-4-5',
                  // i18n-ignore: model name
                  label: 'Claude Sonnet 4.5',
                  // i18n-ignore: model name
                  name: 'Claude Sonnet 4.5',
                  context_window: 200_000,
                },
              ]
            : [{ id: 'gpt-5', label: 'GPT-5', name: 'GPT-5', context_window: 400_000 }];
        return {
          provider_id: id,
          models,
          source: 'practice',
          generated_at: nowIso(),
        };
      },
    },
    {
      method: 'GET',
      pattern: '/v1/providers/support/installs',
      handle: () => ({ installs: [] }),
    },
  ]);

  return {
    transport,
    ensureServerAdded,
    ensureServerDefault,
    ensureKeyAdded,
  };
}

export function createProvidersTransport(emit: (event: string) => void): PracticeTransport {
  return createProvidersPractice(emit).transport;
}
