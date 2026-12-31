import { lingui } from '@lingui/vite-plugin';
import { getConfig } from '@lingui/conf';
import tailwindcss from '@tailwindcss/vite';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { dracoDecoder } from './scripts/draco.ts';
import { pageTranslations } from './scripts/translations.ts';

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));
const configPath = here('../../web/lingui.config.ts');

// The parts and the 3D viewport, in the folder of the kit's core. React and what else two of the files share are in
// `view-kit-shared.js`, so a page has each of them once.
export default defineConfig({
  define: { 'process.env.NODE_ENV': '"production"' },
  plugins: [
    // The app's own macro settings, so a message has the id it has in the app's catalogs.
    lingui({ configPath, macroTransform: { macro: { descriptorFields: 'message' } } }),
    // Vite minifies the styles, for `cssTarget`.
    tailwindcss({ optimize: false }),
    pageTranslations(getConfig({ configPath })),
    dracoDecoder(),
  ],
  resolve: { alias: { '@/i18n/instance': here('./src/page/i18n.ts') } },
  build: {
    target: 'es2022',
    // CLIO shows a page in a current engine: `light-dark()` stays as written.
    cssTarget: ['chrome123', 'firefox120', 'safari17.5'],
    outDir: 'served',
    emptyOutDir: false,
    minify: true,
    lib: {
      entry: {
        'view-kit-react': 'src/served-react.ts',
        'view-kit-mesh': 'src/served-mesh.ts',
      },
      formats: ['es'],
      cssFileName: 'view-kit-react',
      fileName: (_format, name) => `${name}.js`,
    },
    rolldownOptions: {
      // Radix and lucide mark their modules 'use client', which means nothing in a page.
      onwarn: (warning, warn) => {
        if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') warn(warning);
      },
      output: {
        chunkFileNames: '[name].js',
        minify: true,
        codeSplitting: { groups: [{ name: 'view-kit-shared', minShareCount: 2 }] },
      },
    },
  },
});
