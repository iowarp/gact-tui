import { defineConfig } from 'vite';

// One module and one stylesheet under fixed names: a page imports them by address, from its
// plugin's own server.
export default defineConfig({
  build: {
    target: 'es2022',
    // CLIO shows a page in a current engine: `light-dark()` stays as written.
    cssTarget: ['chrome123', 'firefox120', 'safari17.5'],
    outDir: 'served',
    emptyOutDir: true,
    minify: true,
    lib: {
      entry: { 'view-kit': 'src/served.ts' },
      formats: ['es'],
      cssFileName: 'view-kit',
      fileName: (_format, name) => `${name}.js`,
    },
  },
});
