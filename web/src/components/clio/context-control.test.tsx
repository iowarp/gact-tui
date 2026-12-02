import { contextSizingSpecSchema } from '@clio/core/v3';
import { describe, expect, it } from 'vitest';
import {
  contextDraftError,
  deploymentContextDraft,
  deploymentContextEntries,
  deploymentEffectiveContext,
} from './context-control-model';

describe('context control model', () => {
  it('bounds a typed context by the minimum and the model maximum', () => {
    const bounds = { minimum: 256, maximum: 32_768 };
    expect(contextDraftError({ choice: 'number', tokens: '', strategy: '' }, bounds)).toMatch(
      /Type a context length/u,
    );
    expect(contextDraftError({ choice: 'number', tokens: '12.5', strategy: '' }, bounds)).toMatch(
      /whole number/u,
    );
    expect(contextDraftError({ choice: 'number', tokens: '100', strategy: '' }, bounds)).toBe(
      'At least 256 tokens.',
    );
    expect(contextDraftError({ choice: 'number', tokens: '40000', strategy: '' }, bounds)).toMatch(
      /At most 32,768 tokens/u,
    );
    expect(
      contextDraftError({ choice: 'number', tokens: '8192', strategy: '' }, bounds),
    ).toBeUndefined();
    expect(contextDraftError({ choice: 'max', tokens: '', strategy: '' }, bounds)).toBeUndefined();
  });

  it('maps a deployment choice onto the engine parameter and context keys', () => {
    const spec = contextSizingSpecSchema.parse({});
    const key = 'param.max_model_len';
    expect(deploymentContextDraft({ [key]: '4096' }, spec, key)).toEqual({
      choice: 'number',
      tokens: '4096',
      strategy: '',
    });
    expect(
      deploymentContextDraft(
        { 'context.choice': 'fit_to_gpu', 'context.strategy': 'half_gpu' },
        spec,
        key,
      ),
    ).toEqual({ choice: 'fit_to_gpu', tokens: '', strategy: 'half_gpu' });
    expect(
      deploymentContextEntries({ choice: 'max', tokens: '4096', strategy: 'x' }, spec, key),
    ).toEqual({ [key]: '', 'context.choice': 'max', 'context.strategy': '' });
    expect(
      deploymentContextEntries({ choice: 'number', tokens: '4096', strategy: '' }, spec, key),
    ).toEqual({ [key]: '4096', 'context.choice': 'number', 'context.strategy': '' });
  });

  it('reads the effective context a deployment settled on', () => {
    expect(deploymentEffectiveContext({})).toBeUndefined();
    expect(
      deploymentEffectiveContext({
        'effective.context_length': '65536',
        'effective.context_reason': 'KV cache fits in 0.9 of 1 GPU',
      }),
    ).toEqual({ length: 65_536, reason: 'KV cache fits in 0.9 of 1 GPU', choice: undefined });
  });
});
