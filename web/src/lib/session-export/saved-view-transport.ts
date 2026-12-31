import {
  canonicalReviewBody,
  TransportError,
  type ClioTransport,
  type TransportRequest,
} from '@clio/core/v3';
import type { ArchivePieceStore, ArchiveSavedView } from './archive-pieces';
import { decodeBase64BytesStreaming } from './archive-pieces';

const OPENING_PATH = /\/views\/openings\/[^/]+\/(data\/([^/?]+)|file\?(.*)|capabilities\/.*)$/u;

const notSaved = () =>
  new TransportError(
    // i18n-ignore: the page shows it as its own plugin's words, in English like the service's
    'This part was not on screen when the conversation was exported, so the copy does not have it.',
    404,
    'not_found',
  );

/**
 * What a saved page asks of its service, answered with what the export kept: the results of its
 * plugin's data functions, by name and arguments, and the files it read, by range. All else is
 * the archive's.
 */
export class SavedViewTransport implements ClioTransport {
  constructor(
    private readonly view: ArchiveSavedView,
    private readonly store: ArchivePieceStore,
    private readonly archive: ClioTransport,
  ) {}

  async request<T>(request: TransportRequest<T>): Promise<T> {
    const [, asked = '', name, query] = OPENING_PATH.exec(request.path) ?? [];
    if (asked.startsWith('data/')) return this.data(decodeURIComponent(name!), request);
    if (asked.startsWith('file?')) return this.file(new URLSearchParams(query), request);
    // There is nothing here that the person could allow.
    if (asked) return request.decode({ allowed: false });
    return this.archive.request(request);
  }

  stream(...args: Parameters<ClioTransport['stream']>): ReturnType<ClioTransport['stream']> {
    return this.archive.stream(...args);
  }

  private async data<T>(name: string, request: TransportRequest<T>): Promise<T> {
    const args = canonicalReviewBody((request.body as { args?: unknown }).args ?? {});
    const answer = this.view.answers.find(
      (row) => row.name === name && canonicalReviewBody(row.args) === args,
    );
    if (!answer) throw notSaved();
    const { mimeType, start, size } = answer;
    const read = await this.read(answer.key);
    const isValue = !(read instanceof Uint8Array);
    const headers: Record<string, string | undefined> = {
      'x-clio-data': isValue ? 'value' : 'bytes',
      'x-clio-media-type': mimeType,
      'x-clio-part': start === undefined ? undefined : `${start}/${size ?? '*'}`,
    };
    return answered(
      request,
      headers,
      isValue ? new TextEncoder().encode(JSON.stringify(read)) : read,
    );
  }

  private async file<T>(target: URLSearchParams, request: TransportRequest<T>): Promise<T> {
    const wanted = canonicalReviewBody(Object.fromEntries(target));
    const [, first = '0', last = '0'] = /(\d+)-(\d+)/u.exec(request.headers?.['Range'] ?? '') ?? [];
    const [from, to] = [Number(first), Number(last) + 1];
    for (const { key, mimeType, size, start, target: of, version } of this.view.reads) {
      if (canonicalReviewBody(of) !== wanted || start > from) continue;
      const bytes = await this.read(key);
      if (!(bytes instanceof Uint8Array) || start + bytes.length < Math.min(to, size)) continue;
      const headers = {
        'content-range': `bytes ${from}-${Math.min(to, size) - 1}/${size}`,
        'x-clio-media-type': mimeType,
      };
      return answered(request, headers, bytes.slice(from - start, to - start), `"${version}"`);
    }
    throw notSaved();
  }

  /** One recorded read: JSON, or bytes. */
  private async read(key: string): Promise<unknown> {
    const recorded = this.store.snapshot.responses[key];
    if (!recorded) throw notSaved();
    const { bytes, error, json, piece_bytes: bytesPiece, piece_json: jsonPiece } = recorded;
    if (error) throw new TransportError(error.message, error.status, error.code, error.details);
    if (jsonPiece !== undefined) return this.store.loadJsonPiece(jsonPiece);
    if (bytesPiece !== undefined) return this.store.loadBytesPiece(bytesPiece);
    return bytes === undefined ? json : decodeBase64BytesStreaming(bytes);
  }
}

function answered<T>(
  request: TransportRequest<T>,
  headers: Readonly<Record<string, string | undefined>>,
  body: Uint8Array,
  etag?: string,
): T {
  request.onResponse?.({ status: 200, etag, header: (name) => headers[name.toLowerCase()] });
  // A buffer of its own: it is handed to the page.
  return request.decode(body.slice());
}
