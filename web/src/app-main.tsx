// Imported by main.tsx once the interface language is active, so strings
// translated when these modules load are already in the user's language.
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { AppRouter } from '@/lib/app-router';
import './index.css';
import { AppProviders } from '@/providers/app-providers';
import { RouteErrorBoundary } from '@/components/clio/route-error-boundary';
import { RevealDesktopWindow } from '@/components/clio/reveal-desktop-window';
import { onStartupWindowRevealed } from '@/lib/startup-window-reveal';
import { removeLegacyCredentialStorage } from '@/lib/legacy-credential-storage';
import { holdModalBodyPointerEvents } from '@clio/view-kit/react/overlay-container';
import { loadRouteChunk, routeChunkForPath } from '@/lib/route-chunks';
import { signInBrowser } from '@/lib/access-key';
import { inTauri } from '@/lib/transport/tauri-runtime';
import { wrapOptionTabInModals } from '@clio/view-kit/react/modal-focus';
import { installWindowChromeMetrics } from '@/tauri/window-chrome';

holdModalBodyPointerEvents();
wrapOptionTabInModals();
installWindowChromeMetrics();

try {
  removeLegacyCredentialStorage(window.localStorage);
} catch (error) {
  // Storage can be unavailable (a locked-down browser profile); the app runs
  // without it, and there is then nothing on disk to remove.
  console.warn('Could not clear legacy credential storage', error);
}

const openingPath = window.location.pathname;
const openingRoute = openingPath === '/' ? 'connection' : routeChunkForPath(openingPath);
const openingRouteLoaded = openingRoute
  ? loadRouteChunk(openingRoute).catch(() => undefined)
  : Promise.resolve();

function mountApp() {
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <RevealDesktopWindow />
      <AppRouter>
        <AppProviders>
          <RouteErrorBoundary />
        </AppProviders>
      </AppRouter>
    </StrictMode>,
  );
  // Defer non-first-paint desktop startup work (native menu/tray copy and
  // workspace route prefetch) until the startup window is on screen.
  onStartupWindowRevealed(() => {
    void import('@/tauri/native-copy').then(({ sendNativeCopy }) => sendNativeCopy());
    if (openingRoute === 'connection') {
      void loadRouteChunk('workspace').catch(() => undefined);
    }
  });
}

// The desktop window is revealed on the first commit (#739 B2), so waiting for
// the opening route avoids revealing a fallback frame. In a browser the window
// is already visible: mount the app frame as soon as the tab has the access key it
// can get, while the route chunk loads in parallel, so opening a long session never
// stalls on a blank page.
if (inTauri()) {
  void openingRouteLoaded.then(mountApp);
} else {
  void signInBrowser().finally(mountApp);
}
