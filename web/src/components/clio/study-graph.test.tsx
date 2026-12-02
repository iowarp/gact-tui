import { scienceLogSchema, type ScienceStudy } from '@clio/core/v3';
import { studyGraphFixture as study } from '../../../tests/fixtures/science-log-graph';
import { describe, expect, it } from 'vitest';
import { studyGraph, studyGraphNeighborhood, studyGraphOverview } from './study-graph-model';

const entry = (
  id: string,
  branch: string,
  type: string,
  fields: Record<string, unknown>,
  links: { to: string; relation: string }[] = [],
  status = '',
) => ({
  id,
  branch,
  session: branch,
  type,
  fields,
  links,
  status,
  created_at: `2026-10-27T10:00:00Z`,
  invocation: `call-${id}`,
});

/** One experiment observed 20 times, and one evidence entry citing every observation. */
const trialsStudy = (): ScienceStudy =>
  scienceLogSchema.parse({
    ...study,
    entries: [
      entry('q', 'root', 'question', { statement: 'Which strategy is best?' }),
      entry('h', 'root', 'hypothesis', { claim: 'A beats B' }, [{ to: 'q', relation: 'question' }]),
      entry('e', 'trial', 'experiment', { method: '20 trials' }, [
        { to: 'h', relation: 'hypothesis' },
      ]),
      ...Array.from({ length: 20 }, (_, i) =>
        entry(`o${i}`, 'trial', 'observation', { result: `trial ${i}` }, [
          { to: 'e', relation: 'experiment' },
        ]),
      ),
      entry('v', 'trial', 'evidence', { interpretation: 'A wins' }, [
        ...Array.from({ length: 20 }, (_, i) => ({ to: `o${i}`, relation: 'observation' })),
        { to: 'h', relation: 'supports' },
      ]),
    ],
  }) as ScienceStudy;

describe('study overview', () => {
  it("draws an experiment's observations as one node with counted links", () => {
    const overview = studyGraphOverview(trialsStudy());
    expect(overview.nodes.map((node) => node.id).sort()).toEqual(['e', 'group:e', 'h', 'q', 'v']);
    expect(overview.nodes.find((node) => node.id === 'group:e')).toMatchObject({
      title: '20 observations',
      members: Array.from({ length: 20 }, (_, i) => `o${i}`),
    });
    expect(overview.edges).toContainEqual(
      expect.objectContaining({
        source: 'group:e',
        target: 'e',
        relation: 'experiment',
        count: 20,
      }),
    );
    expect(overview.edges).toContainEqual(
      expect.objectContaining({
        source: 'v',
        target: 'group:e',
        relation: 'observation',
        count: 20,
      }),
    );
  });
});

describe('recorded study graph', () => {
  it('keeps citation direction, cross-branch links, hypothesis states and conflict links', () => {
    const graph = studyGraph(study);
    expect(graph.nodes).toHaveLength(7);
    expect(graph.edges).toHaveLength(7);
    expect(graph.edges).toContainEqual(
      expect.objectContaining({ source: 'c', target: 'e', relation: 'cites' }),
    );
    expect(graph.edges.filter((edge) => edge.source === 'x').map((edge) => edge.target)).toEqual([
      'h',
      'h2',
    ]);
    expect(graph.nodes.find((node) => node.id === 'h')).toMatchObject({
      branch: 'Original trial',
      state: { label: 'supported' },
    });
    expect(graph.nodes.find((node) => node.id === 'h2')).toMatchObject({
      branch: 'Alternative trial',
      state: { label: 'open' },
    });
    expect(graph.edges).not.toContainEqual(expect.objectContaining({ source: 'h', target: 'h2' }));
  });

  it('keeps unresolved targets visible instead of dropping their references', () => {
    const missing = {
      ...study,
      entries: [
        entry('a', 'root', 'evidence', {}, [{ relation: 'supports', to: 'missing' }]),
        entry('b', 'root', 'evidence', {}, [{ relation: 'cites', to: 'missing' }]),
      ],
    } as ScienceStudy;
    const graph = studyGraph(missing);
    expect(graph.nodes.filter((node) => node.missing)).toEqual([
      expect.objectContaining({
        id: 'missing',
        missing: true,
        state: { label: 'unavailable', tone: 'neutral' },
      }),
    ]);
    expect(graph.edges).toHaveLength(2);
  });

  it('focuses both incoming and outgoing links without adding transitive relations', () => {
    const graph = studyGraphNeighborhood(studyGraph(study), 'x');
    expect(graph.nodes.map((node) => node.id).sort()).toEqual(['c', 'h', 'h2', 'x']);
    expect(graph.edges).toHaveLength(3);
    expect(graph.nodes.some((node) => node.id === 'q')).toBe(false);
  });

  it('preserves cycles and relation labels rather than forcing a scientific DAG', () => {
    const cyclic = {
      ...study,
      entries: [
        entry('a', 'root', 'evidence', {}, [{ relation: 'related_to', to: 'b' }]),
        entry('b', 'root', 'evidence', {}, [{ relation: 'related_to', to: 'a' }]),
      ],
    } as ScienceStudy;
    expect(studyGraph(cyclic).edges).toMatchObject([
      { source: 'a', target: 'b', relation: 'related to' },
      { source: 'b', target: 'a', relation: 'related to' },
    ]);
    expect(studyGraph({ ...study, entries: [] })).toEqual({ nodes: [], edges: [] });
  });
});
