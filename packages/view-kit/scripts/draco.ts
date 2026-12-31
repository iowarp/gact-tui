import { readFileSync } from 'node:fs';
import type { Plugin } from 'vite';

const OWN_COPIES = /new URL\( '\.\.\/libs\/draco\/[^']+', import\.meta\.url \)\.toString\(\)/gu;

/**
 * Puts the app's copy of Draco's decoder, which three.js loads when a mesh is compressed with
 * it, in `draco/`. The loader's own addresses go: a library build would write those five files
 * into the script, and the kit always names its folder.
 */
export function dracoDecoder(): Plugin {
  return {
    name: 'view-kit-draco',
    enforce: 'pre',
    transform(code, id) {
      if (!id.endsWith('/three/examples/jsm/loaders/DRACOLoader.js')) return;
      if (!code.match(OWN_COPIES)) this.error('DRACOLoader.js names its decoders another way now.');
      return { code: code.replace(OWN_COPIES, "''"), map: null };
    },
    generateBundle() {
      for (const name of ['draco_decoder.wasm', 'draco_wasm_wrapper.js'])
        this.emitFile({
          type: 'asset',
          fileName: `draco/${name}`,
          source: readFileSync(new URL(`../../../web/public/draco/${name}`, import.meta.url)),
        });
    },
  };
}
