// Fails when `served/` is not the build of the sources. The files are committed because
// clio-agent serves a copy of them to every page, and has no build of its own for them.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import { writeFonts } from './fonts.mjs';
import { writePageApi } from './page-api.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const made = mkdtempSync(join(tmpdir(), 'view-kit-'));

/** Each file of a folder and its content. */
const read = (folder) =>
  JSON.stringify(
    readdirSync(folder, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .sort()
      .map((path) => [relative(folder, path), readFileSync(path, 'base64')]),
  );

try {
  for (const configFile of ['vite.config.ts', 'vite.react.config.ts'])
    await build({
      root,
      configFile: join(root, configFile),
      logLevel: 'error',
      build: { outDir: made },
    });
  writeFonts(made);
  writePageApi(made);
  if (read(made) !== read(join(root, 'served'))) {
    console.error(
      'packages/view-kit/served is not the build of its sources. Run ' +
        '`pnpm --filter @clio/view-kit build`, commit it, and copy the folder to clio-agent ' +
        '`src/clio_agent/gact/views/kit/`, where `scripts/gen_sdk_reference.py` writes the ' +
        "plugin builder's reference from its `page-api.json`.",
    );
    process.exitCode = 1;
  }
} finally {
  rmSync(made, { recursive: true, force: true });
}
