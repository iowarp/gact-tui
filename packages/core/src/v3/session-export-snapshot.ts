import { TransportError, type ClioTransport, type TransportRequest } from './transport.js';
import { resolveSessionReference, readResolvedReferenceBytes } from './a2ui/reference-transport.js';
import type { ArtifactTableQueryResult } from './artifact-preview-repository.js';
import {
  captureSessionOrchestration,
  type CapturedOrchestration,
} from './session-export-orchestration.js';

import type { ViewFileSource, ViewOpening } from './plugin-view-contract.js';
import type { JsonValue, ViewFileTarget } from './view-protocol.js';

export type SessionExportMode = 'transcript' | 'effects' | 'full';
export interface SessionExportOptions {
  omitDocumentContent?: boolean;
  omitDocumentRenders?: boolean;
}
export interface SessionDocumentOmissionItem {
  document: string;
  passages: number;
  images: number;
}
export interface SessionDocumentOmissionsSummary {
  mode?: SessionExportMode;
  documents: SessionDocumentOmissionItem[];
  total_passages: number;
  total_images: number;
}
/**
 * A plugin's view as it was drawn for the export. What the page read is in `responses`, under
 * each `key`; the server adds the page's own files, those it loaded.
 */
export interface SavedView {
  opening: ViewOpening;
  /** The file it shows; `null` for a tab. */
  source: ViewFileSource | null;
  saved_at: string;
  /** The page's own settings, as `clio/memory` kept them for this view and for all of its kind. */
  memory?: JsonValue;
  settings?: JsonValue;
  /** The answers of the plugin's data functions, each as last asked. */
  answers: {
    name: string;
    args: { [name: string]: JsonValue };
    key: string;
    mimeType?: string;
    start?: number;
    size?: number;
  }[];
  /** What it read of the open file and others. */
  reads: {
    target: ViewFileTarget;
    start: number;
    key: string;
    size: number;
    version: string;
    mimeType: string;
  }[];
}

/** A view the export does not have, and why, in the person's words. */
export interface UnsavedView {
  view: string;
  title: string;
  source: ViewFileSource | null;
  reason: string;
  message: string;
}

/** Draws plugin views for an export, and keeps them open until the server has their files. */
export interface ViewKeeper {
  keep: (snapshot: SessionReviewSnapshot, sessionIds: readonly string[]) => Promise<void>;
  close: () => void;
}

export interface SessionReviewSnapshot {
  views?: SavedView[];
  unsaved_views?: UnsavedView[];
  responses: Record<
    string,
    {
      json?: unknown;
      bytes?: string;
      /**
       * A dashboard export names the artifact instead of carrying its bytes; the
       * server copies them into the page as the inert block named by `embedded`.
       */
      artifact?: string;
      /** The id of the page's inert data block that holds this read's base64 bytes. */
      embedded?: string;
      error?: { message: string; status?: number; code?: string; details?: unknown };
      /** This read answers exactly as the captured read under that key (stored once). */
      same_as?: string;
    }
  >;
  sessions: Record<string, unknown[]>;
  tables: Record<string, Record<string, unknown>>;
  failures: { path: string; message: string }[];
}

export function encodeBytes(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 8192)
    text += String.fromCharCode(...bytes.subarray(i, i + 8192));
  return btoa(text);
}

export function canonicalReviewBody(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => canonicalReviewBody(item)).join(',')}]`;
  const entries = Object.entries(value as Record<string, unknown>)
    .filter(([, entry]) => entry !== undefined)
    .sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalReviewBody(v)}`).join(',')}}`;
}

/** Stable request keys shared by live capture and the offline transport. */
export function sessionReviewRequestKey(method: string, path: string, body?: unknown): string {
  if (method === 'GET' || body === undefined) return `${method} ${path}`;
  return `${method} ${path} ${canonicalReviewBody(body)}`;
}

const NON_VIEWER_ARCHIVE_MEDIA =
  /^application\/(zip|x-zip-compressed|gzip|x-gzip|x-tar|x-7z-compressed|x-bzip2|x-xz)$/iu;
const NON_VIEWER_ARCHIVE_EXT = /\.(zip|tar|tgz|gz|bz2|xz|7z)$/iu;

/** Capture actual catalog, media and table responses needed by saved A2UI views. */
export async function captureSessionReview(
  transport: ClioTransport,
  sessionIds: readonly string[],
  transcript?: unknown,
  selectedSurfaces?: Record<string, unknown[]>,
  options?: { mode?: SessionExportMode },
): Promise<SessionReviewSnapshot> {
  const snapshot: SessionReviewSnapshot = { responses: {}, sessions: {}, tables: {}, failures: [] };
  const captured: ClioTransport = {
    async request<T>(request: TransportRequest<T>): Promise<T> {
      const key = sessionReviewRequestKey(request.method, request.path, request.body);
      try {
        return await transport.request({
          ...request,
          decode: (value) => {
            snapshot.responses[key] =
              value instanceof Uint8Array ? { bytes: encodeBytes(value) } : { json: value };
            return request.decode(value);
          },
        });
      } catch (error) {
        if (error instanceof TransportError)
          snapshot.responses[key] = {
            error: {
              message: error.message,
              status: error.status,
              code: error.code,
              details: error.details,
            },
          };
        throw error;
      }
    },
    stream: (...args) => transport.stream(...args),
  };
  const json = (path: string, body?: unknown) =>
    captured.request({ method: body !== undefined ? 'POST' : 'GET', path, body, decode: (v) => v });
  // A study is read by each of its branches, and a call cited twice: each is stored once.
  const orchestration: CapturedOrchestration = {
    studies: new Map(),
    transforms: new Set(),
    globals: new Set(),
    workspaces: new Set(),
    taskLogs: new Set(),
    remoteLogs: new Set(),
  };
  for (const sid of sessionIds) {
    const prefix = `/v1/sessions/${encodeURIComponent(sid)}`;
    // A dashboard captures its authored views and their data, not unrelated chat questions.
    if (selectedSurfaces?.[sid] === undefined)
      await json(`${prefix}/interactions?include_recent_resolved=true&resolved_limit=100`);
    type SummaryRow = {
      session?: { id?: string };
      surfaces?: unknown[];
      degradations?: unknown[];
      messages?: { parts?: { type?: string; text?: string; url?: string }[] }[];
    };
    const raw = transcript as (SummaryRow & { children?: SummaryRow[] }) | undefined;
    const current = [raw, ...(raw?.children ?? [])].find((row) => row?.session?.id === sid);
    const activeSurfacesPath = `${prefix}/a2ui/surfaces?scope=active`;
    const response = (
      selectedSurfaces?.[sid]
        ? { scope: 'active', surfaces: selectedSurfaces[sid] }
        : await json(activeSurfacesPath)
    ) as {
      scope?: string;
      surfaces: unknown[];
      degradations?: unknown[];
    };
    if (response.degradations?.length && current?.surfaces) {
      snapshot.failures.push({
        path: `${prefix}/a2ui/surfaces`,
        message:
          'Live surface projection was unavailable; views were validated from the recorded transcript. ' +
          JSON.stringify(response.degradations),
      });
      response.surfaces = current.surfaces;
      response.scope = 'active';
    } else if (!selectedSurfaces?.[sid] && response.scope !== 'active' && current?.surfaces) {
      // Older servers that ignore `?scope=active` return raw durable rows; prefer
      // `export-review`'s active-branch surface list so rewound surfaces do not
      // enter offline review archives.
      response.surfaces = current.surfaces;
      response.scope = 'active';
    }
    snapshot.responses[sessionReviewRequestKey('GET', activeSurfacesPath)] = {
      json: response,
    };
    snapshot.responses[sessionReviewRequestKey('GET', `${prefix}/a2ui/surfaces`)] = {
      json: response,
    };
    for (const degradation of current?.degradations ?? [])
      snapshot.failures.push({
        path: `${prefix}/a2ui/surfaces`,
        message: JSON.stringify(degradation),
      });
    snapshot.sessions[sid] = response.surfaces;
    await json(`${prefix}/a2ui/catalogs`);
    await json(`${prefix}/a2ui/capabilities`);
    // How the session ran: its record, task rows, flow runs, relay job logs, agent and study.
    if (selectedSurfaces?.[sid] === undefined)
      await captureSessionOrchestration(
        (path, body) => json(path, body),
        sid,
        orchestration,
        (path, message) => {
          const key = sessionReviewRequestKey('GET', path);
          const recorded = snapshot.responses[key];
          if (
            recorded?.json !== undefined &&
            path.includes('/artifacts?') &&
            new URLSearchParams(path.split('?')[1] ?? '').get('scope') === 'active' &&
            !(
              typeof recorded.json === 'object' &&
              recorded.json !== null &&
              !Array.isArray(recorded.json) &&
              (recorded.json as Record<string, unknown>).scope === 'active'
            )
          ) {
            delete snapshot.responses[key];
          }
          snapshot.failures.push({ path, message });
        },
        (path, sameAs) => {
          snapshot.responses[sessionReviewRequestKey('GET', path)] = {
            same_as: sessionReviewRequestKey('GET', sameAs),
          };
        },
      );
    const references = new Set<string>();
    const studySources = new Set<string>();
    const walk = (value: unknown): void => {
      if (Array.isArray(value)) value.forEach(walk);
      else if (value && typeof value === 'object')
        Object.values(value).forEach((item) => {
          if (typeof item === 'string' && /^(artifact:|artifact_|resource:|res_)/u.test(item)) {
            references.add(item);
          }
          if (typeof item === 'string' && STUDY_SOURCE.test(item)) studySources.add(item);
          walk(item);
        });
    };
    walk(response.surfaces);
    // The dashboards this session published, newest version of each, with the data they
    // read, so the review shows them as views and not only as files. A dashboard export
    // (selected surfaces) carries its own report instead.
    if (selectedSurfaces?.[sid] === undefined) {
      try {
        const saved = (await json(`${prefix}/dashboards`)) as { artifact_id?: string }[];
        for (const row of saved)
          if (row.artifact_id)
            walk(
              await json(`${prefix}/dashboards/${encodeURIComponent(row.artifact_id)}`).catch(
                (error: unknown) => {
                  snapshot.failures.push({
                    path: `${prefix}/dashboards/${row.artifact_id}`,
                    message: error instanceof Error ? error.message : String(error),
                  });
                  return undefined;
                },
              ),
            );
      } catch (error) {
        snapshot.failures.push({
          path: `${prefix}/dashboards`,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
    for (const message of current?.messages ?? [])
      for (const part of message.parts ?? []) {
        if (part.type === 'text' && part.text)
          for (const match of part.text.matchAll(/artifact:\/\/[^\s)<>"']+/gu))
            references.add(match[0]);
        if (part.type === 'image' && part.url) references.add(part.url);
      }
    for (const uri of references) {
      try {
        const resolved = await resolveSessionReference(captured, sid, uri);
        // A stream: its content as it stands now, read through the route a view reads it
        // by, so offline the view shows it (closed, or captured while still open).
        const held = resolved.stream;
        if (held) {
          const key = sessionReviewRequestKey('GET', held.content_path);
          if (!snapshot.responses[key]) {
            const content = (await json(held.content_path)) as Record<string, unknown>;
            snapshot.responses[key] = { json: capturedStream(content, new Date()) };
          }
          continue;
        }
        if (
          !/csv|parquet/iu.test(resolved.media_type ?? '') &&
          !/\.(csv|parquet)$/iu.test(resolved.name)
        ) {
          // A dashboard export names each file; the server streams its bytes into the
          // page (#1823), so no file is read whole into this snapshot or the request.
          if (selectedSurfaces && resolved.kind === 'artifact' && resolved.artifact_id) {
            const reference = { artifact: resolved.artifact_id };
            const direct = `/v1/artifacts/${encodeURIComponent(resolved.artifact_id)}/bytes`;
            for (const path of new Set([direct, resolved.fetch_path]))
              snapshot.responses[sessionReviewRequestKey('GET', path)] = reference;
            continue;
          }
          // Transcript-only HTML exports carry viewer resources, not downloadable archive bundles.
          if (
            options?.mode === 'transcript' &&
            (NON_VIEWER_ARCHIVE_MEDIA.test(resolved.media_type ?? '') ||
              NON_VIEWER_ARCHIVE_EXT.test(resolved.name))
          ) {
            continue;
          }
          await readResolvedReferenceBytes(captured, resolved);
          continue;
        }
        const id = resolved.artifact_id;
        if (!id) throw new Error('This data reference is not a registered table.');
        snapshot.tables[id] = await captureTable(
          (body) => json(`/v1/artifacts/${encodeURIComponent(id)}/table-query`, body),
          {},
        );
        // A dashboard's viewer can follow a table whose cells name files (a case per row,
        // its mesh in a column): those files are named for the export too (#1823). The
        // set grows while it is iterated, so they are captured in this same loop.
        if (selectedSurfaces)
          for (const values of Object.values(
            (snapshot.tables[id] as { columns?: Record<string, unknown> }).columns ?? {},
          ))
            for (const value of Array.isArray(values) ? values : [])
              if (
                typeof value === 'string' &&
                /^artifact:\/\/artifact_[A-Za-z0-9_-]+$/u.test(value)
              )
                references.add(value);
      } catch (error) {
        snapshot.failures.push({
          path: uri,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
    // A view's live study sources, as they stand at export (Addendum B), keyed by URI.
    for (const uri of studySources) {
      if (snapshot.tables[uri]) continue;
      const [, study, source] = STUDY_SOURCE.exec(uri)!;
      try {
        snapshot.tables[uri] = await captureTable(
          (body) => json(`/v1/studies/${encodeURIComponent(study!)}/table-query`, body),
          { source },
        );
      } catch (error) {
        snapshot.failures.push({
          path: uri,
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }
  return snapshot;
}

/**
 * A stream's content as exported. A stream still open at export is marked `captured`
 * with the time, so the offline view says what it shows rather than calling it live.
 */
export function capturedStream(
  content: Record<string, unknown>,
  at: Date,
): Record<string, unknown> {
  const stream = content.stream;
  if (!stream || typeof stream !== 'object' || (stream as { state?: unknown }).state !== 'open')
    return content;
  return { ...content, stream: { ...stream, state: 'captured', captured_at: at.toISOString() } };
}

/** A study source a view reads: `study://<study>/<measurements|entries|checks|records/<name>>`. */
const STUDY_SOURCE =
  /^study:\/\/([A-Za-z0-9_-]+)\/(measurements|entries|checks|records\/[A-Za-z0-9_.-]+)$/u;

/** Every source row of one table, paged through its table-query route. */
async function captureTable(
  query: (body: Record<string, unknown>) => Promise<unknown>,
  extra: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  let offset = 0;
  let total = Infinity;
  let table: ArtifactTableQueryResult | undefined;
  while (offset < total) {
    const page = (await query({
      ...extra,
      columns: [],
      limit: 5000,
      offset,
      format: 'json',
      downsample: { mode: 'none' },
    })) as ArtifactTableQueryResult;
    if (Number.isFinite(total) && page.totalRows !== total)
      throw new Error('Table changed while its source rows were being exported.');
    if (!table)
      table = {
        ...page,
        columns: {},
        rowKey: page.rowKey ? { ...page.rowKey, values: [] } : undefined,
      };
    const columns = table.columns;
    for (const [name, values] of Object.entries(page.columns))
      (columns[name] ??= []).push(...values);
    if (table.rowKey && page.rowKey) table.rowKey.values.push(...page.rowKey.values);
    total = page.totalRows;
    if (!page.returnedRows && offset < total)
      throw new Error('Table export stopped before all source rows were recorded.');
    offset += page.returnedRows;
  }
  return { ...table, returnedRows: offset, totalRows: total, truncated: false };
}
