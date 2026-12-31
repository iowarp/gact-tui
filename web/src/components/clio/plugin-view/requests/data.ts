import {
  type ClioRepository,
  type ViewAddress,
  type ViewDataRead,
  type ViewParams,
  type ViewParamsInput,
  type ViewRequestId,
  type ViewResult,
} from '@clio/core/v3';
import type { PageRequests } from '../view-bridge';
import { asViewFailure } from './failure';
import { withProgress } from './tools';

interface Follow {
  asked: ViewParams<'clio/data'>;
  etag: string;
  /** What the service names it by when something it read is another; empty until then. */
  key: string;
  /** How many results the page has had. */
  revision: number;
  reading: boolean;
  /** Something changed while it was being read. */
  again: boolean;
}

function resultOf(read: ViewDataRead, revision: number): ViewResult<'clio/data'> {
  return 'value' in read
    ? { revision, value: read.value }
    : {
        revision,
        bytes: read.bytes,
        mimeType: read.mimeType,
        ...(read.start === undefined ? {} : { start: read.start }),
        ...(read.size === undefined ? {} : { size: read.size }),
      };
}

/**
 * `clio/data`: the plugin's data functions, through the service. A followed one is read again
 * when the service says that something it read is another, and the page hears only of a result
 * that is another. One read of each runs at a time, however fast the changes come.
 */
export class ViewData {
  private readonly follows = new Map<ViewRequestId, Follow>();

  constructor(
    private readonly repository: ClioRepository,
    private readonly view: ViewAddress,
    private readonly tell: (changed: ViewParamsInput<'clio/data/changed'>) => void,
    private readonly progress: (at: ViewParamsInput<'notifications/progress'>) => void,
  ) {}

  readonly answer: PageRequests['clio/data'] = async (
    asked,
    { id, signal },
  ): Promise<ViewResult<'clio/data'>> => {
    // Held before the read, so that a change while it runs is not missed.
    const entry: Follow = {
      asked,
      etag: '',
      key: '',
      revision: 0,
      reading: true,
      again: false,
    };
    if (asked.follow) this.follows.set(id, entry);
    try {
      const read = (await withProgress(this.view.id, asked._meta, this.progress, (progress) =>
        this.repository.readViewData(this.view, asked, undefined, signal, progress),
      ))!;
      entry.etag = read.etag;
      entry.key = read.follow ?? '';
      return resultOf(read, 0);
    } catch (error) {
      this.follows.delete(id);
      throw asViewFailure(error);
    } finally {
      entry.reading = false;
      if (entry.again) queueMicrotask(() => void this.read(id, entry));
    }
  };

  /** The page stopped following, or cancelled before the first answer. */
  end(id: ViewRequestId): void {
    this.follows.delete(id);
  }

  /**
   * Something the functions with these keys read is another now; without keys, any of them may
   * be. One whose first answer is still on its way has no key yet, and is read again.
   */
  refresh(keys?: readonly string[]): void {
    for (const [id, entry] of this.follows)
      if (!keys || keys.includes(entry.key) || (entry.reading && !entry.key))
        void this.read(id, entry);
  }

  /** The page is gone. */
  clear(): void {
    this.follows.clear();
  }

  private async read(id: ViewRequestId, entry: Follow): Promise<void> {
    if (entry.reading) {
      entry.again = true;
      return;
    }
    entry.reading = true;
    try {
      do {
        entry.again = false;
        const read = await this.repository.readViewData(this.view, entry.asked, entry.etag);
        if (this.follows.get(id) !== entry) return;
        if (!read) continue;
        entry.etag = read.etag;
        entry.revision += 1;
        this.tell({ request: id, ...resultOf(read, entry.revision) });
      } while (entry.again);
    } catch (error) {
      if (this.follows.get(id) !== entry) return;
      const { reason, message, detail } = asViewFailure(error);
      // A service that is away comes back, and the app reads again then.
      if (reason === 'unavailable') return;
      this.follows.delete(id);
      this.tell({ request: id, error: { reason, message, ...(detail ? { detail } : {}) } });
    } finally {
      entry.reading = false;
    }
  }
}
