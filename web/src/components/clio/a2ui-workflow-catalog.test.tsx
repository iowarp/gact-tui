import { describe, expect, it } from 'vitest';

import { workflowComponentSchema } from './a2ui-workflow-catalog';

describe('clio.workflow.v1 schema', () => {
  it('accepts inline nodes+edges and refuses them together with dataUri', () => {
    const inline = workflowComponentSchema.safeParse({
      nodes: [{ id: 'a', label: 'Acquire' }],
      edges: [],
    });
    expect(inline.success).toBe(true);

    const both = workflowComponentSchema.safeParse({
      nodes: [{ id: 'a', label: 'Acquire' }],
      edges: [],
      dataUri: 'artifact://artifact_workflow01',
    });
    expect(both.success).toBe(false);

    const neither = workflowComponentSchema.safeParse({});
    expect(neither.success).toBe(false);
  });

  it('requires both nodes and edges when given inline', () => {
    const nodesOnly = workflowComponentSchema.safeParse({ nodes: [{ id: 'a', label: 'Acquire' }] });
    expect(nodesOnly.success).toBe(false);
  });
});
