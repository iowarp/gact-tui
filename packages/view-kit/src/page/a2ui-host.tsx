import {
  isClioReference,
  TransportError,
  type A2uiReferenceResolution,
  type ViewFileTarget,
} from '@clio/core/v3';
import { t } from '@lingui/core/macro';
import { toast } from 'sonner';
import { A2uiMarkdownBody } from '../a2ui/a2ui-markdown-body.js';
import type { A2uiDataSource, A2uiHost } from '../a2ui/host.js';
import { ViewRequestError, type View } from '../client.js';
import { Button } from '../react/button.js';
import { cn } from '../react/cn.js';
import { formatBytes } from '../react/format.js';
import { queryDelimited } from './a2ui-tables.js';

/** How a surface's reference is written in the messages of a view. */
function targetOf(reference: string): ViewFileTarget {
  const name = reference.trim();
  if (/^artifact:\/\//iu.test(name)) return { kind: 'artifact', uri: name };
  return { kind: 'artifact', uri: `artifact://${name.replace(/^artifact:/iu, '')}` };
}

/** The renderer words the failures of the app's transport; a view's are the same to it. */
const asTransport = (error: unknown): never => {
  if (!(error instanceof ViewRequestError)) throw error;
  throw new TransportError(error.message, error.reason === 'not_found' ? 404 : 422, error.reason);
};

const notInAPage = (what: string) => () =>
  Promise.reject(
    new TransportError(
      `${what} is read by CLIO's server, which a plugin's page cannot ask. Give the values from a data function.`,
      422,
      'unavailable',
    ),
  );

/**
 * What a surface refers to, read through the view: a file by its bytes (`clio/file/read` with
 * an artifact), within what the plugin's data functions can read.
 */
function pageDataSource(view: View): A2uiDataSource {
  const first = (reference: string, signal?: AbortSignal) =>
    view.read(0, 1, { target: targetOf(reference), signal }).catch(asTransport);
  const bytes = (reference: string, signal?: AbortSignal) =>
    view.readAll({ target: targetOf(reference), signal }).catch(asTransport);
  return {
    resolveA2uiReference: async (_session, uri, signal): Promise<A2uiReferenceResolution> => {
      const { mimeType, size } = await first(uri, signal);
      const id = targetOf(uri) as { uri: string };
      return {
        uri,
        kind: 'artifact',
        workspace_id: '',
        name: uri.split('/').at(-1)!.replace(/@.*$/u, ''),
        media_type: mimeType,
        size_bytes: size,
        // The reference itself is the address here: `readA2uiReferenceBytes` reads it back.
        fetch_path: id.uri,
        artifact_id: id.uri,
      };
    },
    readA2uiReferenceBytes: async (resolution, signal) =>
      new Uint8Array(await bytes(resolution.fetch_path, signal)),
    readArtifactBytes: async (id, _workspace, signal) => new Uint8Array(await bytes(id, signal)),
    readArtifactText: async (id, _workspace, signal) =>
      new TextDecoder().decode(await bytes(id, signal)),
    artifactTableQuery: async (id, request, signal) => {
      const { mimeType } = await first(id, signal);
      return queryDelimited(await bytes(id, signal), mimeType, request);
    },
    artifactTableExport: notInAPage('An export of a table'),
    dataSourceQuery: notInAPage('A plugin’s rows by address'),
    artifactTileBytes: notInAPage('A map layer of a grid'),
    artifactGridInfo: notInAPage('A grid'),
    artifactRasterQuery: notInAPage('A grid'),
    artifactSectionQuery: notInAPage('A section'),
    streamContent: notInAPage('A stream'),
    watchStream: notInAPage('A stream'),
  };
}

/** The host of a surface in a plugin's page: the messages of its view. */
export function pageA2uiHost(view: View): A2uiHost {
  const data = { scope: 'view', source: pageDataSource(view) };
  const failed = (error: unknown) =>
    void toast.error(error instanceof Error ? error.message : String(error));
  return {
    useData: () => data,
    downloads: false,
    useOffline: () => true,
    openLink: (url, { onOpenError = failed } = {}) => void view.link(url).catch(onOpenError),
    opensLoopback: () => true,
    linkHint: () => undefined,
    openArtifact: (uri) => {
      if (!isClioReference(uri)) return false;
      const id = uri.replace(/^artifact:(?:\/\/)?/iu, '');
      void view.open({ kind: 'artifact', id }).catch(failed);
      return true;
    },
    openView: () => false,
    useFolderLinks: () => ({
      open: (path) => void view.open({ kind: 'folder', path }).catch(failed),
      available: () => view.offers('clio/open'),
    }),
    useDataReference: () =>
      view.offers('clio/draft')
        ? (zone) => () => void view.draft(zone.markdown).catch(failed)
        : undefined,
    useRegionCapture: () => undefined,
    useAttention: () => undefined,
    meshReaders: {
      dracoPath: new URL(/* @vite-ignore */ './draco/', import.meta.url).href,
      readStep: undefined,
    },
    onReturn: () => () => undefined,
    agentName: t`Agent`,
    parts: {
      Markdown: ({ children, className }) => (
        <A2uiMarkdownBody
          className={cn('[&_ol]:list-decimal [&_ul]:list-disc', className)}
          text={children}
        />
      ),
      ArtifactCard: ({ artifact, onOpen }) => (
        <Button
          className="h-auto max-w-full justify-start gap-3 py-2"
          onClick={
            onOpen ??
            (() =>
              void view.open({ kind: 'artifact', id: artifact.id.split('/').at(-1)! }).catch(failed))
          }
          variant="outline"
        >
          <span className="truncate">{artifact.name || artifact.uri}</span>
          {artifact.size === undefined ? null : (
            <span className="text-xs text-muted-foreground">{formatBytes(artifact.size)}</span>
          )}
        </Button>
      ),
      ClosedView: ({ record }) => <p className="text-sm">{record.message}</p>,
    },
  };
}
