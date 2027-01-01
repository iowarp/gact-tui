import react from '@vitejs/plugin-react';
import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vitest/config';
import { resolveBrandConfig } from '../branding/brand-config.mjs';
import { brandPlugin } from './vite-plugin-brand.js';
import { linguiMacroForTests } from './vite-plugin-lingui-test';

const brandConfig = resolveBrandConfig();

// The web unit suite is contract tests at real boundaries only: the A2UI catalog
// the app declares, persisted credential and interaction formats, the decoded wire
// payloads, and the browser and desktop transports. Everything a person sees is
// covered by the browser journeys (e2e/journeys) and live visual QA.
const nodeContracts = [
  'src/components/clio/csv-preview.test.ts',
  'src/lib/a2ui/kernel-catalog-contract.test.ts',
  'src/lib/a2ui/kernel-catalog-bounds-parity.test.ts',
  'src/lib/pending-interaction-contract.test.ts',
  'src/lib/accepted-parameters-decoding.test.ts',
  'src/lib/peers.test.ts',
  'src/lib/terminal-command.test.ts',
  'src/lib/transport/browser-transport.test.ts',
  'src/lib/transport/tauri-transport.test.ts',
  'src/tauri/secure-credentials.test.ts',
];
const domContracts = [
  'src/components/clio/viewer-registry.test.ts',
  'src/lib/legacy-credential-storage.test.ts',
  'src/tauri/ssh-transport-attachment.test.ts',
  'src/tauri/terminal-prompt-marks.test.ts',
];

export default defineConfig({
  plugins: [
    brandPlugin(brandConfig.brandingRoot, brandConfig.profile),
    linguiMacroForTests(),
    react(),
  ],
  resolve: {
    alias: {
      '@clio/core/v3': fileURLToPath(new URL('../packages/core/src/v3/index.ts', import.meta.url)),
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  test: {
    setupFiles: ['./vitest.setup.ts'],
    projects: [
      { extends: true, test: { name: 'contracts', include: nodeContracts, environment: 'node' } },
      {
        extends: true,
        test: { name: 'contracts-dom', include: domContracts, environment: 'jsdom' },
      },
    ],
  },
});
