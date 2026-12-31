import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import type { Plugin } from 'vite';

const WORKER = 'maplibre-gl/dist/maplibre-gl-worker.mjs';
const EXPORT = /export\{\w+ as default\};\s*(?:\/\/# sourceMappingURL=\S+\s*)?$/u;

/** Puts the map's worker beside the map, as the classic script `src/page/maplibre.ts` starts. */
export function mapWorker(): Plugin {
  return {
    name: 'view-kit-map-worker',
    generateBundle() {
      const source = readFileSync(createRequire(import.meta.url).resolve(WORKER), 'utf8');
      if (!EXPORT.test(source) || /\bimport\s*[{"']/u.test(source))
        this.error('maplibre-gl writes its worker another way now.');
      this.emitFile({
        type: 'asset',
        fileName: 'chunks/map-worker.js',
        source: source.replace(EXPORT, ''),
      });
    },
  };
}
