import {
  childToolInvocations,
  createEntityState,
  isNestedToolInvocation,
  type ToolInvocation,
} from '@clio/core/v3';
import { afterEach, describe, expect, it } from 'vitest';
import { useLiveStore } from '@/store/live-store';
import { scriptCallsRecap } from './script-calls';

afterEach(() => {
  useLiveStore.setState({ entities: createEntityState() });
});

function tool(id: string, overrides: Partial<ToolInvocation> = {}): ToolInvocation {
  return {
    id,
    session_id: 'sess_1',
    name: 'records_get_record',
    state: 'succeeded',
    started_at: `2026-11-01T00:00:${id.padStart(2, '0').slice(-2)}Z`,
    ...overrides,
  };
}

function seed(tools: ToolInvocation[]) {
  const entities = createEntityState();
  useLiveStore.setState({
    entities: { ...entities, tools: Object.fromEntries(tools.map((t) => [t.id, t])) },
  });
  return useLiveStore.getState().entities.tools;
}

describe('run_code nesting', () => {
  it('selects a script’s calls oldest first and hides them from the top level', () => {
    const tools = seed([
      tool('run', { name: 'run_code' }),
      tool('12', { parent_call_id: 'run' }),
      tool('11', { parent_call_id: 'run' }),
      tool('13', { parent_call_id: 'gone' }),
    ]);
    expect(childToolInvocations(tools, 'run').map((t) => t.id)).toEqual(['11', '12']);
    expect(isNestedToolInvocation(tools['11']!, tools)).toBe(true);
    // A child whose parent never arrived still shows on its own.
    expect(isNestedToolInvocation(tools['13']!, tools)).toBe(false);
    expect(isNestedToolInvocation(tools.run!, tools)).toBe(false);
  });

  it('recaps what a script called and whether its images reached the model', () => {
    const view = (id: string, overrides: Partial<ToolInvocation> = {}) =>
      tool(id, {
        name: 'view_image',
        title: 'View image',
        parent_call_id: 'run',
        input: { path: `p${id}.png` },
        ...overrides,
      });
    const old = seed([tool('run', { name: 'run_code' }), view('11'), view('12')]);
    expect(scriptCallsRecap(old, 'run')?.label).toBe('View image ×2, not confirmed as seen');
    const shown = seed([
      tool('run', { name: 'run_code' }),
      view('11', { output: { attached_to_model: true, delivery: 'script_result' } }),
      view('12', {
        state: 'failed',
        error: 'view_image_script_limit: NOT shown to the model',
      }),
    ]);
    expect(scriptCallsRecap(shown, 'run')?.label).toBe('View image ×2, 1 of 2 shown to the model');
  });
});
