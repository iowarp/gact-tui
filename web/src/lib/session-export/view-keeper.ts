import {
  canonicalReviewBody,
  encodeBytes,
  fileTypeKey,
  selectViewer,
  TransportError,
  type Artifact,
  type ClioRepository,
  type PluginViewerList,
  type SavedView,
  type SessionReviewSnapshot,
  type UnsavedView,
  type ViewFileSource,
  type ViewFileTarget,
  type ViewKeeper,
  type ViewOpening,
} from '@clio/core/v3';
import { ph, t } from '@lingui/core/macro';
import { formatBytes } from '@clio/view-kit/react/format';
import { PageSession } from '@/components/clio/plugin-view/page-session';
import {
  keptSettings,
  memoryKey,
  recallView,
  rememberView,
  settingsKey,
} from '@/components/clio/plugin-view/requests/memory';
import { filesShownIn } from '@/components/clio/plugin-view/shown-files';
import { viewEngine } from '@/components/clio/plugin-view/view-engine';
import { fileName } from '@/components/clio/resource-media-types';
import { clioViewerOf, detectedMediaType } from '@/components/clio/viewer-registry';
import { artifactRecordHead } from '@/lib/session-artifacts';

/**
 * Keeps plugin views in an exported conversation. Each one draws once more, in a frame nobody
 * sees, as the person left it; what its page reads meanwhile is written down, and the export
 * answers it with that. A page draws again rather than being photographed, so that a part can be
 * turned and a table scrolled there too.
 */

/** What the export keeps of one view, and of all. Unit: bytes. */
export const SAVED_VIEW_BYTES = 32 * 1024 * 1024;
const SAVED_VIEWS_BYTES = 128 * 1024 * 1024;
const SAVED_VIEWS = 40;
/** A page that has not said by then that it has drawn is kept as it is. Unit: ms. */
const DRAWN_MS = 30_000;
/** It asks for nothing more once it was quiet for this long. */
const QUIET_MS = 800;
const RENEW_MS = 30_000;
/** What the kit reads a file in; a saved copy is asked for the same ranges. */
const PIECE_BYTES = 8 * 1024 * 1024;

class TooLarge extends Error {}

/** One view's answers as they are read, over the repository the app has. */
class Recorder {
  readonly answers = new Map<string, SavedView['answers'][number]>();
  readonly reads = new Map<string, SavedView['reads'][number]>();
  readonly responses: SessionReviewSnapshot['responses'] = {};
  readonly repository: ClioRepository;
  bytes = 0;
  running = 0;
  last = performance.now();
  tooLarge = false;

  constructor(
    repository: ClioRepository,
    private readonly prefix: string,
  ) {
    this.repository = Object.create(repository, {
      readViewData: {
        value: (...[view, asked, , signal]: Parameters<ClioRepository['readViewData']>) =>
          this.during(async () => {
            const { name, args } = asked;
            const id = `${name} ${canonicalReviewBody(args)}`;
            const read = await repository
              .readViewData(view, asked, undefined, signal)
              .catch((error: unknown) => {
                this.answers.set(id, { name, args, key: this.keepError(id, error) });
                throw error;
              });
            if (!read) return read;
            const key = this.keep(id, 'value' in read ? read.value : new Uint8Array(read.bytes));
            const { mimeType, start, size } = 'value' in read ? {} : read;
            this.answers.set(id, { name, args, key, mimeType, start, size });
            return read;
          }),
      },
      readViewFile: {
        value: (...[view, asked, signal]: Parameters<ClioRepository['readViewFile']>) =>
          this.during(async () => {
            const read = await repository.readViewFile(view, asked, signal);
            this.keepRead(asked.target, asked.start, read);
            return read;
          }),
      },
    }) as ClioRepository;
  }

  private async during<T>(work: () => Promise<T>): Promise<T> {
    this.running += 1;
    try {
      return await work();
    } finally {
      this.running -= 1;
      this.last = performance.now();
    }
  }

  private keepRead(
    target: ViewFileTarget,
    start: number,
    read: Awaited<ReturnType<ClioRepository['readViewFile']>>,
  ): void {
    const { bytes, size, version, mimeType } = read;
    const id = `file ${canonicalReviewBody(target)} ${start}`;
    const key = this.keep(id, new Uint8Array(bytes));
    this.reads.set(id, { target, start, key, size, version, mimeType });
  }

  /** The whole open file, for a page that only reads it when the person says so. */
  async readWhole(opening: ViewOpening): Promise<void> {
    const size = opening.file?.size ?? 0;
    for (let start = 0; start < size; start += PIECE_BYTES)
      await this.repository.readViewFile(opening, {
        target: { kind: 'open' },
        start,
        length: PIECE_BYTES,
      });
  }

  private keep(id: string, value: unknown): string {
    const text = value instanceof Uint8Array ? value.byteLength : JSON.stringify(value).length;
    this.bytes += text;
    if (this.bytes > SAVED_VIEW_BYTES) this.tooLarge = true;
    const key = `GET ${this.prefix}/${this.ids(id)}`;
    if (!this.tooLarge)
      this.responses[key] =
        value instanceof Uint8Array ? { bytes: encodeBytes(value) } : { json: value };
    return key;
  }

  /** What a function could not answer, it cannot in the export either, for the same reason. */
  private keepError(id: string, error: unknown): string {
    const key = `GET ${this.prefix}/${this.ids(id)}`;
    const { message, status, code } =
      error instanceof TransportError ? error : new TransportError(String(error));
    this.responses[key] = { error: { message, status, code } };
    return key;
  }

  private readonly numbers = new Map<string, number>();
  private ids(id: string): number {
    const known = this.numbers.get(id) ?? this.numbers.size;
    this.numbers.set(id, known);
    return known;
  }
}

interface Wanted {
  workspaceId: string;
  sessionId: string;
  view: string;
  title: string;
  source: ViewFileSource | null;
}

const after = (ms: number) => new Promise((done) => window.setTimeout(done, ms));
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** Where a page draws unseen. In the window, because a browser stops a frame outside of it. */
function stage(): HTMLElement {
  const element = document.createElement('div');
  element.inert = true;
  element.style.cssText =
    'position:fixed;top:0;left:0;width:960px;height:720px;opacity:0;pointer-events:none;z-index:-1';
  document.body.append(element);
  return element;
}

export function viewKeeper(
  repository: ClioRepository,
  { endpoint, scope }: { endpoint: string; scope: string },
): ViewKeeper {
  const openings: ViewOpening[] = [];
  const renewing = window.setInterval(() => {
    for (const opening of openings) void repository.renewView(opening).catch(() => undefined);
  }, RENEW_MS);

  /** The page draws, until it has read all it reads by itself. */
  async function draw(opening: ViewOpening, source: ViewFileSource | null): Promise<SavedView> {
    const recorder = new Recorder(
      repository,
      `/v1/workspaces/${encodeURIComponent(opening.workspace_id)}/views/openings/${opening.id}/saved`,
    );
    // It starts from what the person's own showing of it kept, and changes nothing of that.
    const own = `export ${opening.id}`;
    const memory = recallView(memoryKey(scope, opening, source));
    if (memory !== undefined) rememberView(own, memory);
    let unsupported: string | undefined;
    const session = new PageSession(recorder.repository, opening, {
      memoryKey: own,
      scope,
      openTab: undefined,
      enlarge: undefined,
      navigate: () => undefined,
      artifacts: {},
      onSaved: () => undefined,
      onPageSaved: () => undefined,
      onLeave: () => undefined,
      onUnsupported: (message) => {
        unsupported = message;
      },
    });
    const place = stage();
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.referrerPolicy = 'no-referrer';
    frame.style.cssText = 'width:100%;height:100%;border:0';
    frame.src = new URL(opening.frame, endpoint).toString();
    const stop = session.start();
    try {
      place.append(frame);
      session.attach(frame);
      const until = performance.now() + DRAWN_MS;
      const busy = () =>
        !session.read().drawn ||
        recorder.running > 0 ||
        performance.now() - recorder.last < QUIET_MS;
      while (performance.now() < until && busy() && !recorder.tooLarge && !unsupported)
        await after(50);
      if (unsupported !== undefined) throw new Error(unsupported);
      if (!recorder.answers.size && !recorder.reads.size && opening.file) {
        if (opening.file.size > SAVED_VIEW_BYTES) throw new TooLarge();
        await recorder.readWhole(opening);
      }
      if (recorder.tooLarge) throw new TooLarge();
    } finally {
      stop();
      place.remove();
    }
    Object.assign(responses, recorder.responses);
    total += recorder.bytes;
    return {
      // Which hosts the person allowed is theirs, and the copy reaches none.
      opening: { ...opening, network: [], approved: [] },
      source,
      saved_at: new Date().toISOString(),
      memory: recallView(own),
      settings: keptSettings(settingsKey(scope, opening)),
      answers: [...recorder.answers.values()],
      reads: [...recorder.reads.values()],
    };
  }

  let total = 0;
  let responses: SessionReviewSnapshot['responses'] = {};

  /** The views the conversation has: its plugins' tabs, and the files their viewers show. */
  async function wanted(
    snapshot: SessionReviewSnapshot,
    sessionIds: readonly string[],
  ): Promise<Wanted[]> {
    const found = new Map<string, Wanted>();
    const add = (one: Wanted) => {
      const key = JSON.stringify([one.view, one.source ?? one.sessionId]);
      if (!found.has(key)) found.set(key, one);
    };
    const lists = new Map<string, PluginViewerList>();
    for (const [index, sessionId] of sessionIds.entries()) {
      const prefix = `GET /v1/sessions/${encodeURIComponent(sessionId)}`;
      const of = (path: string) => snapshot.responses[`${prefix}${path}`]?.json;
      const workspaceId = (of('') as { workspace_id?: string } | undefined)?.workspace_id;
      if (!workspaceId) continue;
      if (index === 0)
        for (const tab of await repository.pluginTabs(sessionId))
          if (tab.content === 'page')
            add({ workspaceId, sessionId, view: tab.id, title: tab.title, source: null });
      for (const { view, source, name } of filesShownIn(sessionId))
        add({ workspaceId, sessionId, view, title: name, source });
      const files: { source: ViewFileSource; name: string; mediaType: string }[] = [];
      for (const [key, response] of Object.entries(snapshot.responses)) {
        if (!key.startsWith(`${prefix}/artifacts?`)) continue;
        const page = (response.json ?? {}) as { artifacts?: unknown; used?: unknown };
        for (const row of [...list(page.artifacts), ...list(page.used)]) {
          const head = artifactRecordHead(row as never, sessionId, 'produced');
          if (head?.version && !isDashboard(head))
            files.push({
              source: { kind: 'artifact', id: head.id, version: head.version },
              name: fileName(head.name),
              mediaType: head.media_type,
            });
        }
      }
      if (!files.length) continue;
      const listed =
        lists.get(workspaceId) ??
        (await repository.pluginViewers(workspaceId, undefined, sessionId));
      lists.set(workspaceId, listed);
      for (const { source, name, mediaType } of files) {
        const { viewer } = selectViewer({
          fileName: name,
          workspaceId,
          viewers: listed.viewers,
          choice: listed.choices[fileTypeKey(name)],
          clioViewer: Boolean(clioViewerOf(name, detectedMediaType(name, mediaType))),
          declined: [],
        });
        if (listed.viewers.some(({ id }) => id === viewer))
          add({ workspaceId, sessionId, view: viewer, title: name, source });
      }
    }
    return [...found.values()];
  }

  return {
    async keep(snapshot, sessionIds) {
      const views: SavedView[] = [];
      const unsaved: UnsavedView[] = [];
      responses = snapshot.responses;
      const size = formatBytes(SAVED_VIEW_BYTES);
      let rows: Wanted[] = [];
      try {
        rows = await wanted(snapshot, sessionIds);
      } catch (error) {
        // A service without plugin views: the rest of the conversation is exported.
        const message = error instanceof Error ? error.message : String(error);
        snapshot.failures.push({ path: 'plugin views', message });
      }
      for (const { workspaceId, sessionId, view, title, source } of rows) {
        const say = (reason: string, message: string) =>
          unsaved.push({ view, title, source, reason, message });
        if (views.length >= SAVED_VIEWS || total > SAVED_VIEWS_BYTES) {
          say(
            'too_many',
            t`An export keeps ${ph({ limit: SAVED_VIEWS })} views of plugins, and it has them.`,
          );
          continue;
        }
        try {
          const opening = await repository.openView(workspaceId, {
            engine: await viewEngine(),
            view,
            placement: source ? 'viewer' : 'tab',
            session_id: sessionId,
            file: source,
            for_export: true,
          });
          openings.push(opening);
          views.push(await draw(opening, source));
        } catch (error) {
          const code = error instanceof TransportError ? error.code : undefined;
          if (error instanceof TooLarge)
            say(
              'too_large',
              t`It reads more than ${size}, which is the most an export keeps of one view.`,
            );
          else if (code === 'invalid_request')
            // The service refuses what it does not know: `for_export`.
            say(
              'agent_too_old',
              t`The agent of this conversation is too old to keep views of plugins. Update it, then export again.`,
            );
          else say(code || 'not_drawn', error instanceof Error ? error.message : String(error));
        }
      }
      snapshot.views = views;
      snapshot.unsaved_views = unsaved;
    },
    close() {
      window.clearInterval(renewing);
      for (const opening of openings.splice(0))
        void repository.closeView(opening).catch(() => undefined);
    },
  };
}

function isDashboard({ name, producer }: Artifact): boolean {
  return producer?.['designation'] === 'dashboard-report' || name.endsWith('.dashboard.json');
}
