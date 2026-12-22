import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { lingui } from '@lingui/vite-plugin';
import { readFileSync } from 'node:fs';
import { fileURLToPath, URL } from 'node:url';
import { resolveBrandConfig } from '../branding/brand-config.mjs';
import { brandPlugin } from './vite-plugin-brand.js';
import { maplibreWorkerPlugin } from './vite-plugin-maplibre-worker.js';
import { hdf5ViewerPlugin } from './vite-plugin-hdf5-viewer.js';
import { offlineReviewPlugin } from './vite-plugin-offline-review.js';
import { themeBootPlugin } from './vite-plugin-theme.js';

const brandConfig = resolveBrandConfig();
const remoteDevelopmentTarget = process.env.CLIO_DEV_REMOTE_ENDPOINT;
const galleryOnly = process.env.CLIO_GALLERY_STANDALONE === '1';
const reviewFixtures = process.env.CLIO_REVIEW_FIXTURES === '1';
const workspaceVersion = JSON.parse(
  readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8'),
).version;
// A branded installer can have a different release identity from this UI.
// Bundle its own notes offline; never look up that version in the UI changelog.
const desktopChangelogPath = process.env.CLIO_DESKTOP_CHANGELOG;
const desktopChangelog = desktopChangelogPath ? readFileSync(desktopChangelogPath, 'utf8') : '';

// https://vite.dev/config/
export default defineConfig({
  base: galleryOnly ? '/widgets/' : '/',
  define: {
    'import.meta.env.VITE_CLIO_WORKSPACE_VERSION': JSON.stringify(workspaceVersion),
    'import.meta.env.VITE_CLIO_DESKTOP_CHANGELOG': JSON.stringify(desktopChangelog),
  },
  plugins: [
    brandPlugin(brandConfig.brandingRoot, brandConfig.profile),
    themeBootPlugin(),
    // English stays in the bundle ('message'), so the source language renders
    // with no catalog download and a missing translation falls back to it.
    lingui({ macroTransform: { macro: { descriptorFields: 'message' } } }),
    react(),
    tailwindcss(),
    maplibreWorkerPlugin(),
    offlineReviewPlugin(),
    hdf5ViewerPlugin(),
  ],
  resolve: {
    alias: {
      '@clio/core/v3': fileURLToPath(new URL('../packages/core/src/v3/index.ts', import.meta.url)),
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  optimizeDeps: {
    // The Lingui macros compile to @lingui/react imports after the startup scan. Discovered
    // later, it re-optimizes and reloads the page, which can land mid-check on the dev server.
    include: ['@lingui/react'],
  },
  build: {
    rollupOptions: {
      input: galleryOnly
        ? { gallery: fileURLToPath(new URL('./widget-preview.html', import.meta.url)) }
        : {
            app: fileURLToPath(new URL('./index.html', import.meta.url)),
            gallery: fileURLToPath(new URL('./widget-preview.html', import.meta.url)),
            ...(reviewFixtures
              ? {
                  transcriptReview: fileURLToPath(
                    new URL('./tests/review/transcript-text-flow.html', import.meta.url),
                  ),
                  liveActivityReview: fileURLToPath(
                    new URL('./tests/review/live-activity.html', import.meta.url),
                  ),
                  modelWaitReview: fileURLToPath(
                    new URL('./tests/review/model-wait.html', import.meta.url),
                  ),
                  runtimeLimitsReview: fileURLToPath(
                    new URL('./tests/review/runtime-limits.html', import.meta.url),
                  ),
                  folderAccessReview: fileURLToPath(
                    new URL('./tests/review/folder-access.html', import.meta.url),
                  ),
                  standardMathReview: fileURLToPath(
                    new URL('./tests/review/standard-math.html', import.meta.url),
                  ),
                  transcriptSpecReview: fileURLToPath(
                    new URL('./tests/review/transcript-spec.html', import.meta.url),
                  ),
                  toolOperationsReview: fileURLToPath(
                    new URL('./tests/review/tool-operations.html', import.meta.url),
                  ),
                }
              : {}),
          },
      output: {
        codeSplitting: {
          groups: [{ name: 'vendor', test: /node_modules[\\/]/u, tags: ['$initial'] }],
        },
      },
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: remoteDevelopmentTarget
      ? {
          '/__clio_remote': {
            target: remoteDevelopmentTarget,
            changeOrigin: true,
            rewrite: (path) => path.replace(/^\/__clio_remote/u, ''),
          },
        }
      : undefined,
  },
});
