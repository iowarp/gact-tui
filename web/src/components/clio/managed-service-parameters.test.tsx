import type { ManagedServiceDefinition, ServerParameter } from '@clio/core/v3';
import { managedServiceDefinitionSchema } from '@clio/core/v3';
import { expect, it } from 'vitest';
import { configurationForVariant } from './managed-service-target-utils';

const parameter = (
  row: Partial<ServerParameter> & Pick<ServerParameter, 'id' | 'label' | 'name'>,
) =>
  ({
    description: `${row.label} description`,
    kind: 'integer',
    delivery: 'flag',
    options: [],
    variants: [],
    default_behavior: 'Engine default',
    effective_key: row.id,
    ...row,
  }) as ServerParameter;

it('keeps native Intel XPU controls and removes CUDA-only controls from its request', () => {
  const parameters = [
    parameter({ id: 'xpu_memory', label: 'XPU memory', name: '--xpu-memory', variants: ['xpu'] }),
    parameter({
      id: 'cuda_memory',
      label: 'CUDA memory',
      name: '--cuda-memory',
      variants: ['cuda'],
    }),
  ];
  expect(
    configurationForVariant(
      { 'param.xpu_memory': '8', 'param.cuda_memory': '16' },
      parameters,
      'native-xpu',
    ),
  ).toEqual({ 'param.xpu_memory': '8' });
});

// Parsed through the real wire schema, the way the repository hands it to the UI.
const vllm = (overrides: Record<string, unknown> = {}): ManagedServiceDefinition =>
  managedServiceDefinitionSchema.parse({
    id: 'vllm',
    category: 'model_runtime',
    label: 'vLLM',
    description: 'OpenAI-compatible model serving.',
    recommended_variant: 'cpu',
    variants: [
      {
        id: 'cpu',
        label: 'CPU',
        version: '0.28.0',
        install_type: 'container',
        artifact: 'img',
        compatible: true,
        reason: '',
      },
      {
        id: 'cuda',
        label: 'NVIDIA CUDA',
        version: '0.28.0',
        install_type: 'container',
        artifact: 'img',
        compatible: true,
        reason: '',
      },
    ],
    configuration_fields: [
      { id: 'model', label: 'Model', placeholder: 'Qwen/Qwen3-8B', required: true, options: [] },
      {
        id: 'container_runtime',
        label: 'Container runtime',
        placeholder: 'Automatic (Docker)',
        required: false,
        options: ['docker', 'podman'],
      },
    ],
    supports_stop: true,
    state: 'not_installed',
    parameters: [
      parameter({ id: 'max_num_seqs', label: 'Concurrent sequences', name: '--max-num-seqs' }),
      parameter({
        id: 'gpu_memory_utilization',
        label: 'GPU memory fraction',
        name: '--gpu-memory-utilization',
        kind: 'number',
        variants: ['cuda', 'rocm'],
      }),
      parameter({
        id: 'cpu_kvcache_space',
        label: 'KV cache memory (GiB)',
        name: 'VLLM_CPU_KVCACHE_SPACE',
        delivery: 'env',
        variants: ['cpu'],
      }),
    ],
    ...overrides,
  });

it('drops parameters of another variant before sending', () => {
  const parameters = vllm().parameters;
  expect(
    configurationForVariant(
      {
        model: 'm',
        'param.gpu_memory_utilization': '0.5',
        'param.cpu_kvcache_space': '2',
        'param.max_num_seqs': '4',
      },
      parameters,
      'cpu',
    ),
  ).toEqual({ model: 'm', 'param.cpu_kvcache_space': '2', 'param.max_num_seqs': '4' });
});
