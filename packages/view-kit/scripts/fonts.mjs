// Writes `served/fonts/`: the typefaces of CLIO's themes, for the pages of plugins. A page has no
// access to the app's own copies, so without these its text is in whatever the computer has.
// `view-kit.css` imports them, and a browser loads only the files of the characters a page shows.
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const web = fileURLToPath(new URL('../../../web', import.meta.url));

/** The style sheets the app itself imports for its typefaces, so that the two have the same. */
function sheets() {
  const styles = readFileSync(join(web, 'src/index.css'), 'utf8');
  return [...styles.matchAll(/@import '(@fontsource[^']*)'/gu)].map(([, name]) => name);
}

export function writeFonts(folder) {
  const resolve = createRequire(join(web, 'package.json')).resolve;
  const fonts = join(folder, 'fonts');
  mkdirSync(fonts, { recursive: true });
  const rules = [];
  for (const name of sheets()) {
    const sheet = resolve(name);
    const [, family] = name.split('/');
    copyFileSync(join(dirname(sheet), 'LICENSE'), join(fonts, `${family}-license.txt`));
    const css = readFileSync(sheet, 'utf8')
      .replace(/\/\*[\s\S]*?\*\/\s*/gu, '')
      // Every engine CLIO runs in reads woff2; the older form beside it is never asked for.
      .replace(/,\s*url\([^)]*\.woff\)\s*format\('woff'\)/gu, '');
    rules.push(
      css.replace(/url\(([^)]*)\)/gu, (_, address) => {
        const file = basename(address);
        copyFileSync(join(dirname(sheet), address), join(fonts, file));
        return `url(./${file})`;
      }),
    );
  }
  writeFileSync(join(fonts, 'fonts.css'), rules.join('\n'));
  const kit = join(folder, 'view-kit.css');
  writeFileSync(kit, `@import "./fonts/fonts.css";\n${readFileSync(kit, 'utf8')}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  writeFonts(process.argv[2] ?? fileURLToPath(new URL('../served', import.meta.url)));
