import { setWorkerUrl } from '@maplibre';

/**
 * The map library of a plugin's page. A page has no origin, and MapLibre then starts its worker
 * from a `data:` address, which a page's policy does not allow; a `blob:` one it does. `.cjs` is
 * how MapLibre is told that the script is a classic one (`scripts/map-worker.ts` writes it).
 */
const script = await fetch(new URL(/* @vite-ignore */ './map-worker.js', import.meta.url));
setWorkerUrl(`${URL.createObjectURL(await script.blob())}#map-worker.cjs`);

export * from '@maplibre';
