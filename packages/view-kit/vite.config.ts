import { defineConfig } from 'vite';

// One module and one stylesheet under fixed names: a page imports them by address, from its
// plugin's own server.
export default defineConfig({
  build: {
    target: 'es2022',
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
