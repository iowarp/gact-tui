// Must stay first: records whether this device had app data before this launch.
import '@/lib/school/install-snapshot';
import { bootstrapLocale } from '@/i18n/runtime';
import { loadRouteChunk, routeChunkForPath } from '@/lib/route-chunks';

if (import.meta.env.DEV) {
  void import('@/lib/dev-performance-trim').then(({ installDevPerformanceTrim }) => installDevPerformanceTrim());
}

// The interface language is active before any application module loads, so
// copy computed at module load is translated too. The language catalog is
// one small chunk; English needs no download.
void bootstrapLocale().then(() => {
  // Fetch the opening route alongside app-main instead of waiting for app-main
  // to finish parsing before discovering the route chunk.
  const openingPath = window.location.pathname;
  const openingRoute = openingPath === '/' ? 'connection' : routeChunkForPath(openingPath);
  if (openingRoute) void loadRouteChunk(openingRoute).catch(() => undefined);
  return import('./app-main');
});
