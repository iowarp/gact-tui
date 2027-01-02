import { readFileSync } from 'node:fs';
import { readdir, readFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { LinguiConfigNormalized } from '@lingui/conf';
import { compileMessage } from '@lingui/message-utils/compileMessage';
import type { Plugin } from 'vite';

const SOURCES = ['react', 'mesh', 'a2ui', 'markdown', 'page'].map((name) =>
  fileURLToPath(new URL(`../src/${name}`, import.meta.url)),
);
const LOCALES = fileURLToPath(new URL('../../../web/src/locales', import.meta.url));
const MODULE = 'virtual:view-kit-translations';

/**
 * The translations of the messages the parts have, taken from the app's catalogs and compiled:
 * `{es: {<message id>: ...}}`. A message without a translation yet is left out, and reads in
 * English, as in the app.
 */
async function translations(config: LinguiConfigNormalized): Promise<string> {
  const ids = new Set<string>();
  const [extractor] = config.extractors as { extract: Function }[];
  for (const folder of SOURCES)
    for (const name of (await readdir(folder, { recursive: true }))
      .filter((file) => /\.tsx?$/u.test(file))
      .sort()) {
      const file = join(folder, name);
      await extractor!.extract(file, readFileSync(file, 'utf8'), ({ id }: { id: string }) => ids.add(id), {
        linguiConfig: config,
      });
    }
  const found: Record<string, Record<string, unknown>> = {};
  for (const locale of config.locales.filter((name) => name !== 'en' && name !== 'pseudo')) {
    const file = join(LOCALES, locale, 'messages.po');
    const catalog = await config.format!.parse(await readFile(file, 'utf8'), {
      locale,
      sourceLocale: 'en',
      filename: basename(file),
    });
    found[locale] = Object.fromEntries(
      [...ids]
        .sort()
        .flatMap((id) => {
          const text = (catalog as Record<string, { translation?: string }>)[id]?.translation;
          return text ? [[id, compileMessage(text)]] : [];
        }),
    );
  }
  return `export default ${JSON.stringify(found)};`;
}

export function pageTranslations(config: LinguiConfigNormalized): Plugin {
  return {
    name: 'view-kit-translations',
    resolveId: (id) => (id === MODULE ? `\0${MODULE}` : undefined),
    load: (id) => (id === `\0${MODULE}` ? translations(config) : undefined),
  };
}
