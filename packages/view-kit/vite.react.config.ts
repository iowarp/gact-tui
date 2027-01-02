import { lingui } from '@lingui/vite-plugin';
import { getConfig } from '@lingui/conf';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { dracoDecoder } from './scripts/draco.ts';
import { katexFonts } from './scripts/katex-fonts.ts';
import { pageLanguages } from './scripts/languages.ts';
import { mapWorker } from './scripts/map-worker.ts';
import { pageTranslations } from './scripts/translations.ts';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const configPath = here('../../web/lingui.config.ts');

// The parts, the 3D viewport, the A2UI renderer and the Markdown documents, in the folder of the kit's core. What two of
// them share, React first, is in `chunks/`, so a page has each of them once. So is what a surface
// loads only when it has such a component: a map, a chart, a diagram.
export default defineConfig({
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [
    // The app's own macro settings, so a message has the id it has in the app's catalogs.
    lingui({ configPath, macroTransform: { macro: { descriptorFields: 'message' } } }),
    // Vite minifies the styles, for `cssTarget`.
    tailwindcss({ optimize: false }),
    katexFonts(),
    pageTranslations(getConfig({ configPath })),
    dracoDecoder(),
    pageLanguages(),
    mapWorker(),
  ],
  resolve: {
    alias: [
      { find: '@/i18n/instance', replacement: here('./src/page/i18n.ts') },
      { find: '@/i18n/react', replacement: here('./src/page/i18n-react.tsx') },
      // A script of a page loads no stylesheet: the map's is in `view-kit-a2ui.css`.
      { find: 'maplibre-gl/dist/maplibre-gl.css', replacement: here('./src/page/no-style.ts') },
      { find: /^maplibre-gl$/u, replacement: here('./src/page/maplibre.ts') },
      { find: '@maplibre', replacement: here('./node_modules/maplibre-gl/dist/maplibre-gl.mjs') },
    ],
  },
  build: {
    target: 'es2022',
    // CLIO shows a page in a current engine: `light-dark()` stays as written.
    cssTarget: ['chrome123', 'firefox120', 'safari17.5'],
    outDir: 'served',
    emptyOutDir: false,
    minify: true,
    // One stylesheet for each script that has one.
    cssCodeSplit: true,
    lib: {
      entry: {
        'view-kit-react': 'src/served-react.ts',
        'view-kit-mesh': 'src/served-mesh.ts',
        'view-kit-a2ui': 'src/served-a2ui.ts',
        'view-kit-markdown': 'src/served-markdown.ts',
      },
      formats: ['es'],
      fileName: (_format, name) => `${name}.js`,
    },
    rolldownOptions: {
      // Radix and lucide mark their modules 'use client', which means nothing in a page.
      onwarn: (warning, warn) => {
        if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning);
      },
      output: {
        chunkFileNames: 'chunks/[name]-[hash].js',
        assetFileNames: '[name][extname]',
        minify: true,
      },
    },
  },
});
