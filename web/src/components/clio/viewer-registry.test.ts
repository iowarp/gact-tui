import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, it } from 'vitest';
import { clioViewerOf, detectedMediaType } from './viewer-registry';

/**
 * clio-agent decides from this list whether a viewer it made may take over a type of file. It
 * holds its own copy to the same golden file (`tests/test_gact/test_view_contract.py`).
 */
it('has a viewer of its own for the types of file the service says it has', () => {
  const golden = resolve('../packages/core/src/v3/fixtures/plugin-views/app-viewers.json');
  const { file_types: types } = JSON.parse(readFileSync(golden, 'utf8')) as {
    file_types: string[];
  };
  const without = types.filter((type) => {
    const name = `a${type}`;
    return !clioViewerOf(name, detectedMediaType(name), { hdf5: true });
  });
  expect(types.length).toBeGreaterThan(0);
  expect(without).toEqual([]);
});
