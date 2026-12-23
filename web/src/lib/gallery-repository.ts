import gallerySampleUrl from '../../tests/fixtures/gallery-sample.png';
import gallerySampleLightUrl from '../../tests/fixtures/gallery-sample-light.png';
import guideFindUrl from '../../tests/fixtures/docs-media/docs-message-preview.png';
import guideMarkUrl from '../../tests/fixtures/docs-media/docs-marked-messages.png';
import guideExportUrl from '../../tests/fixtures/docs-media/docs-session-export.mp4';
import compareWebsiteBeforeUrl from '../../tests/fixtures/docs-media/compare-website-before.svg';
import compareWebsiteAfterUrl from '../../tests/fixtures/docs-media/compare-website-after.svg';
import bracketAssemblyUrl from '../../tests/fixtures/docs-media/bracket-assembly.glb?url';
import settingsStep1Url from '../../tests/fixtures/docs-media/settings-step-1.svg';
import settingsStep2Url from '../../tests/fixtures/docs-media/settings-step-2.svg';
import settingsStep3Url from '../../tests/fixtures/docs-media/settings-step-3.svg';
import type {
  ArtifactRasterQueryRequest,
  ArtifactRasterQueryResult,
  ArtifactTableQueryRequest,
  ArtifactTableQueryResult,
} from '@clio/core/v3';
import type { createRepository } from '@/lib/connection';
import { galleryStormTracks } from './gallery-storm-tracks';
import galleryHurricaneTracks from './gallery-hurricane-tracks.json';
import {
  galleryFieldTables,
  galleryGridInfo,
  gallerySectionSample,
  galleryTileBytes,
} from './gallery-field-data';

type Repository = ReturnType<typeof createRepository>;
const BOUNDS = [0, 0, 100, 100] as const;
const galleryAsset = (name: string) => `${import.meta.env.BASE_URL}${name}`;
const guideMedia: Record<
  string,
  { name: string; media_type: string; size_bytes: number; url: string }
> = {
  artifact_guide_find: {
    name: 'docs-message-preview.png',
    media_type: 'image/png',
    size_bytes: 11188,
    url: guideFindUrl,
  },
  artifact_guide_mark: {
    name: 'docs-marked-messages.png',
    media_type: 'image/png',
    size_bytes: 25269,
    url: guideMarkUrl,
  },
  artifact_guide_export: {
    name: 'docs-session-export.mp4',
    media_type: 'video/mp4',
    size_bytes: 719141,
    url: guideExportUrl,
  },
  artifact_compare_before: {
    name: 'compare-website-before.svg',
    media_type: 'image/svg+xml',
    size_bytes: 3400,
    url: compareWebsiteBeforeUrl,
  },
  artifact_compare_after: {
    name: 'compare-website-after.svg',
    media_type: 'image/svg+xml',
    size_bytes: 3600,
    url: compareWebsiteAfterUrl,
  },
  artifact_bracket_assembly: {
    name: 'bracket-assembly.glb',
    media_type: 'model/gltf-binary',
    size_bytes: 7512,
    url: bracketAssemblyUrl,
  },
  artifact_settings_step_1: {
    name: 'settings-step-1.svg',
    media_type: 'image/svg+xml',
    size_bytes: 1200,
    url: settingsStep1Url,
  },
  artifact_settings_step_2: {
    name: 'settings-step-2.svg',
    media_type: 'image/svg+xml',
    size_bytes: 1400,
    url: settingsStep2Url,
  },
  artifact_settings_step_3: {
    name: 'settings-step-3.svg',
    media_type: 'image/svg+xml',
    size_bytes: 1200,
    url: settingsStep3Url,
  },
};

function rasterSample(query: ArtifactRasterQueryRequest): ArtifactRasterQueryResult {
  const width = Math.min(768, Math.max(1, Math.floor(query.width)));
  const height = Math.min(768, Math.max(1, Math.floor(query.height)));
  const extent = query.extent ?? BOUNDS;
  const classes: number[] = [];
  const values = Array.from({ length: width * height }, (_, index) => {
    const x = index % width;
    const y = Math.floor(index / width);
    const gx = extent[0] + ((x + 0.5) / width) * (extent[2] - extent[0]);
    const gy = extent[1] + ((y + 0.5) / height) * (extent[3] - extent[1]);
    const hot = Math.exp(-(((gx - 32) ** 2 + (gy - 38) ** 2) / 180));
    const cool = Math.exp(-(((gx - 70) ** 2 + (gy - 64) ** 2) / 220));
    // The sample store's integer variable on the same cells; 0 is "no category".
    classes.push(hot > 0.45 ? 1 : cool > 0.45 ? 2 : gx > 78 && gy < 22 ? 3 : 0);
    return Math.round((16 + 18 * hot - 9 * cool + gx * 0.04) * 100) / 100;
  });
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  for (const value of values) {
    min = Math.min(min, value);
    max = Math.max(max, value);
  }
  return {
    width,
    height,
    extent: [...extent],
    sourceBounds: [...BOUNDS],
    sourceShape: [100, 100],
    // Stands in for what the agent's query returned; agent output is not translated.
    // i18n-ignore: simulated agent output
    xLabel: 'Easting',
    // i18n-ignore: simulated agent output
    yLabel: 'Northing',
    values,
    min,
    max,
    ...(query.overlay ? { overlay: { variable: query.overlay.variable, values: classes } } : {}),
  };
}

/** Static gallery data for artifact-backed examples, without an agent service. */
export function createGalleryRepository(
  base: Repository,
  /** Serve the light variant of the sample plot. */
  options: { lightPlot?: boolean } = {},
): Repository {
  const plotUrl = () => (options.lightPlot ? gallerySampleLightUrl : gallerySampleUrl);
  return new Proxy(base, {
    get(target, property, receiver) {
      if (property === 'artifactTableQuery') {
        return (
          artifactId: string,
          query: ArtifactTableQueryRequest,
          signal?: AbortSignal,
        ): Promise<ArtifactTableQueryResult> => {
          if (
            artifactId !== 'artifact_gallery_storm_tracks' &&
            artifactId !== 'artifact_gallery_hurricane_tracks' &&
            !galleryFieldTables[artifactId]
          )
            return target.artifactTableQuery(artifactId, query, signal);
          const rows =
            galleryFieldTables[artifactId] ??
            (artifactId === 'artifact_gallery_hurricane_tracks'
              ? galleryHurricaneTracks
              : galleryStormTracks);
          const filtered = rows.filter((row) =>
            (query.filter ?? []).every((filter) => {
              const value = (row as Record<string, string | number>)[filter.column];
              if (filter.op === 'contains')
                return String(value ?? '')
                  .toLowerCase()
                  .includes(filter.value.toLowerCase());
              if (filter.op === 'eq') return value === filter.value;
              if (filter.op === 'in') return filter.value.includes(value);
              if (filter.op === 'isnull') return (value == null) === (filter.value ?? true);
              if (filter.op === 'range') {
                const comparable = typeof value === 'string' ? value : Number(value);
                const low =
                  filter.value[0] == null
                    ? null
                    : typeof comparable === 'string'
                      ? String(filter.value[0])
                      : Number(filter.value[0]);
                const high =
                  filter.value[1] == null
                    ? null
                    : typeof comparable === 'string'
                      ? String(filter.value[1])
                      : Number(filter.value[1]);
                return (low == null || comparable >= low) && (high == null || comparable <= high);
              }
              return true;
            }),
          );
          const sorted = [...filtered];
          for (const sort of [...(query.sort ?? [])].reverse()) {
            sorted.sort((a, b) => {
              const left = (a as Record<string, string | number>)[sort.column];
              const right = (b as Record<string, string | number>)[sort.column];
              const result =
                typeof left === 'number' && typeof right === 'number'
                  ? left - right
                  : String(left).localeCompare(String(right), undefined, { numeric: true });
              return sort.desc ? -result : result;
            });
          }
          const offset = query.offset ?? 0;
          const page = sorted.slice(offset, offset + query.limit);
          const names = query.columns ?? Object.keys(rows[0]!);
          const columns = Object.fromEntries(
            names.map((name) => [
              name,
              page.map((row) => (row as Record<string, string | number>)[name] ?? null),
            ]),
          );
          return Promise.resolve({
            artifact_id: artifactId,
            schema: Object.keys(rows[0]!).map((name) => ({
              name,
              type:
                ['lat', 'lon', 'wind_kt', 'elapsed_hours', 'year'].includes(name) ||
                typeof (rows[0] as Record<string, unknown>)[name] === 'number'
                  ? 'double'
                  : name === 'time'
                    ? 'timestamp[s, tz=UTC]'
                    : 'string',
            })),
            columns,
            totalRows: rows.length,
            matchedRows: filtered.length,
            returnedRows: page.length,
            truncated: page.length < filtered.length,
            downsample: { mode: 'none' },
            rowKey: { column: '__row', values: page.map((row) => rows.indexOf(row)) },
          });
        };
      }
      if (property === 'artifactGridInfo') {
        return (artifactId: string, ...rest: unknown[]) =>
          artifactId === 'artifact_gallery_sst_anomaly'
            ? Promise.resolve(galleryGridInfo)
            : (target.artifactGridInfo as (...args: unknown[]) => unknown)(artifactId, ...rest);
      }
      if (property === 'artifactTileBytes') {
        return (
          artifactId: string,
          request: Parameters<Repository['artifactTileBytes']>[1],
          signal?: AbortSignal,
        ) =>
          artifactId === 'artifact_gallery_sst_anomaly'
            ? galleryTileBytes(request)
            : target.artifactTileBytes(artifactId, request, signal);
      }
      if (property === 'artifactSectionQuery') {
        return (
          artifactId: string,
          body: { variable?: string; width: number; height: number },
          signal?: AbortSignal,
        ) =>
          artifactId === 'artifact_gallery_section'
            ? Promise.resolve(gallerySectionSample(body.variable))
            : target.artifactSectionQuery(artifactId, body, signal);
      }
      if (property === 'artifactRasterQuery') {
        return (artifactId: string, query: ArtifactRasterQueryRequest) =>
          artifactId === 'artifact_raster_demo'
            ? Promise.resolve(rasterSample(query))
            : target.artifactRasterQuery(artifactId, query);
      }
      if (property === 'readArtifactBytes') {
        return async (artifactId: string, fetchPath?: string, signal?: AbortSignal) => {
          const media = guideMedia[artifactId];
          if (media) {
            const response = await fetch(media.url, { signal });
            if (!response.ok) throw new Error(`Gallery media unavailable (${response.status}).`);
            return new Uint8Array(await response.arrayBuffer());
          }
          if (
            artifactId !== 'artifact_gallery_terrain_glb' &&
            artifactId !== 'artifact_gallery_load_specimen_glb'
          ) {
            return target.readArtifactBytes(artifactId, fetchPath, signal);
          }
          const filename =
            artifactId === 'artifact_gallery_load_specimen_glb'
              ? 'load-specimen.glb'
              : 'surface.glb';
          const response = await fetch(galleryAsset(`gallery/${filename}`), { signal });
          if (!response.ok) throw new Error(`Gallery mesh unavailable (${response.status}).`);
          return new Uint8Array(await response.arrayBuffer());
        };
      }
      if (property === 'resolveA2uiReference') {
        return (sessionId: string, uri: string, signal?: AbortSignal) => {
          const id = uri.replace(/^artifact:\/\//, '');
          const media = guideMedia[id];
          if (media)
            return Promise.resolve({
              uri,
              kind: 'artifact' as const,
              workspace_id: 'gallery',
              ...media,
              artifact_id: id,
              fetch_path: media.url,
            });
          return uri === 'artifact://artifact_plot'
            ? Promise.resolve({
                uri,
                kind: 'artifact' as const,
                workspace_id: 'gallery',
                name: 'gallery-sample.png',
                media_type: 'image/png',
                size_bytes: 50870,
                artifact_id: 'artifact_plot',
                fetch_path: '/v1/artifacts/artifact_plot/bytes',
              })
            : target.resolveA2uiReference(sessionId, uri, signal);
        };
      }
      if (property === 'readA2uiReferenceBytes') {
        return async (resolution: { artifact_id?: string }, signal?: AbortSignal) => {
          const media = guideMedia[resolution.artifact_id ?? ''];
          if (media) {
            const response = await fetch(media.url, { signal });
            if (!response.ok) throw new Error(`Guide media unavailable (${response.status}).`);
            return new Uint8Array(await response.arrayBuffer());
          }
          if (resolution.artifact_id !== 'artifact_plot') {
            return target.readA2uiReferenceBytes(
              resolution as Parameters<Repository['readA2uiReferenceBytes']>[0],
              signal,
            );
          }
          const response = await fetch(plotUrl(), { signal });
          if (!response.ok) throw new Error(`Gallery image unavailable (${response.status}).`);
          return new Uint8Array(await response.arrayBuffer());
        };
      }
      if (property === 'readArtifactBytesFor') {
        return async (
          artifact: Parameters<Repository['readArtifactBytesFor']>[0],
          signal?: AbortSignal,
        ) => {
          if (artifact.id !== 'artifact_plot') return target.readArtifactBytesFor(artifact, signal);
          const response = await fetch(plotUrl(), { signal });
          if (!response.ok) throw new Error(`Gallery image unavailable (${response.status}).`);
          return new Uint8Array(await response.arrayBuffer());
        };
      }
      const value: unknown = Reflect.get(target, property, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}
