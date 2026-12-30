// Fails when `served/` is not the build of the sources. The files are committed because
// clio-agent serves a copy of them to every page, and has no build of its own for them.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = fileURLToPath(new URL('..', import.meta.url));
const made = mkdtempSync(join(tmpdir(), 'view-kit-'));
try {
  await build({ root, logLevel: 'error', build: { outDir: made } });
  const read = (folder) =>
    JSON.stringify(
      readdirSync(folder)
        .sort()
        .map((name) => [name, readFileSync(join(folder, name), 'utf8')]),
    );
  if (read(made) !== read(join(root, 'served'))) {
    console.error(
      'packages/view-kit/served is not the build of its sources. Run ' +
        '`pnpm --filter @clio/view-kit build`, commit it, and copy the folder to clio-agent ' +
        '`src/clio_agent/gact/views/kit/`.',
    );
    process.exitCode = 1;
  }
} finally {
  rmSync(made, { recursive: true, force: true });
}
