// Must stay first: records whether this device had app data before this launch.
import '@/lib/school/install-snapshot';
import { bootstrapLocale } from '@/i18n/runtime';

if (import.meta.env.DEV) {
  void import('@/lib/dev-performance-trim').then(({ installDevPerformanceTrim }) => installDevPerformanceTrim());
}

// The interface language is active before any application module loads, so
// copy computed at module load is translated too. The language catalog is
// one small chunk; English needs no download.
void bootstrapLocale().then(() => {
  // The desktop host's menus and tray follow the same language.
  void import('@/tauri/native-copy').then(({ sendNativeCopy }) => sendNativeCopy());
  // Start downloading the opening route's chunk alongside app-main instead of waiting for app-main's graph.
  void import('@/lib/route-chunks').then(({ loadRouteChunk, routeChunkForPath }) => {
    const opening =
      window.location.pathname === '/' ? 'connection' : routeChunkForPath(window.location.pathname);
    if (opening) void loadRouteChunk(opening).catch(() => undefined);
  });
  return import('./app-main');
});
