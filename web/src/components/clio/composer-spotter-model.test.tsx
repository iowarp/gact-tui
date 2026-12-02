import { describe, expect, it } from 'vitest';
import { parseSpotterModelRef, spotterModelRef } from '@/lib/spotter-model-ref';

describe('SPOTTER model references', () => {
  it('round-trips a fleet reference and rejects one without an account or model', () => {
    expect(spotterModelRef({ providerId: 'server-vllm-spotter', id: 'org/qwen3' })).toBe(
      'server-vllm-spotter/org/qwen3',
    );
    expect(parseSpotterModelRef('server-vllm-spotter/org/qwen3')).toEqual({
      providerId: 'server-vllm-spotter',
      modelId: 'org/qwen3',
    });
    expect(parseSpotterModelRef('')).toBeUndefined();
    expect(parseSpotterModelRef('qwen3')).toBeUndefined();
    expect(parseSpotterModelRef('/qwen3')).toBeUndefined();
    expect(parseSpotterModelRef('server/')).toBeUndefined();
  });
});
