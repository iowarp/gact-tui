import { describe, expect, it } from 'vitest';
import { tallyCategories } from './layered-map-categories';
import type { FeatureProperties } from './layered-map-model';

function point(category: string | undefined, color: string, type = 'Point') {
  return {
    geometry: { type },
    properties: { layer: 'track', id: 'p', category, color } as FeatureProperties & {
      color: string;
    },
  };
}

const painted = (feature: { properties: FeatureProperties }) =>
  (feature.properties as FeatureProperties & { color: string }).color;

describe('tallyCategories', () => {
  it('lists the colours as painted, most frequent first, with uncategorised points last', () => {
    const entries = tallyCategories(
      [
        point('transect 18', '#111'),
        point(undefined, '#999'),
        point('transect 43', '#222'),
        point('transect 43', '#222'),
        // A track's line is not a point; its head point counts the track once.
        point('transect 18', '#111', 'LineString'),
      ],
      painted,
    );
    expect(entries).toEqual([
      { category: 'transect 43', color: '#222', count: 2 },
      { category: 'transect 18', color: '#111', count: 1 },
      { category: null, color: '#999', count: 1 },
    ]);
  });

  it('leaves out features coloured by value', () => {
    expect(tallyCategories([point('a', '#111')], () => undefined)).toEqual([]);
  });
});
