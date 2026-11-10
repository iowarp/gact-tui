import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { expect, it } from 'vitest';

const root = join(__dirname);

function stylesheets(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return stylesheets(path);
    return entry.name.endsWith('.css') ? [path] : [];
  });
}

// Chrome cannot scope invalidation for `[style…]` attribute selectors: one such
// rule in ancestor position restyles a whole subtree whenever any inline style
// changes, which includes every virtualized row move. Use a static data marker.
it('never selects on inline style attributes', () => {
  const offenders = stylesheets(root).flatMap((path) =>
    readFileSync(path, 'utf8')
      .split('\n')
      .flatMap((line, index) =>
        /\[\s*style\b/.test(line) ? [`${relative(root, path)}:${index + 1}`] : [],
      ),
  );
  expect(offenders).toEqual([]);
});
