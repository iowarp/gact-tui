import {
  pageCapabilityValues,
  type ClioRepository,
  type PageCapability,
  type ViewOpening,
  type ViewParamsInput,
  type ViewRequestId,
  type ViewResult,
  ViewProtocolError,
} from '@clio/core/v3';
import type { PageCall } from '../view-bridge';
import { asViewFailure } from './failure';
import { openMedia, type MediaKind, type PageMedia } from './media';
import { keepSettings, keptSettings } from './memory';

/** One thing the person can turn off for a view, as its row above the page shows it. */
export interface PageUse {
  capability: PageCapability;
  /** The person has it on. */
  on: boolean;
  /** The page uses it now. */
  active: boolean;
}

/** What the page is told, and the row above it. */
export interface AccessTold {
  notify: <M extends 'clio/media/data' | 'clio/media/ended'>(
    method: M,
    params: ViewParamsInput<M>,
  ) => void;
  /** What it may use is another now. */
  changed: (uses: readonly PageUse[], allowed: PageCapability[]) => void;
}

/** What has a switch above the page. A live connection has none: it is in the page's policy. */
const SWITCHED: readonly PageCapability[] = [
  'microphone',
  'camera',
  'send_messages',
  'save_changes',
];

/**
 * What a page may use beyond sound and video: `clio/allow` and `clio/media`. The plugin states
 * it, or the service asks the person when the page needs it. Beside that the person can turn the
 * microphone and the camera off for one view, which is kept on this device.
 */
export class PageAccess {
  private may: ReadonlySet<PageCapability>;
  private off: ReadonlySet<PageCapability>;
  private readonly running = new Map<ViewRequestId, { kind: MediaKind; media: PageMedia }>();

  constructor(
    private readonly repository: ClioRepository,
    private readonly opening: ViewOpening,
    /** Where the view's own switches are kept on this device. */
    private readonly keptUnder: string,
    private readonly told: AccessTold,
  ) {
    this.may = new Set(opening.allowed);
    const kept = keptSettings(keptUnder);
    this.off = new Set(
      SWITCHED.filter((capability) => Array.isArray(kept) && kept.includes(capability)),
    );
  }

  /** What the page may use now. */
  get allowed(): PageCapability[] {
    return pageCapabilityValues.filter((one) => this.may.has(one) && !this.off.has(one));
  }

  get uses(): PageUse[] {
    const active = new Set<PageCapability>([...this.running.values()].map(({ kind }) => kind));
    return SWITCHED.filter((one) => this.may.has(one)).map((capability) => ({
      capability,
      on: !this.off.has(capability),
      active: active.has(capability),
    }));
  }

  /** The service says what the plugin's pages may use now. */
  granted(allowed: readonly PageCapability[]): void {
    this.may = new Set(allowed);
    this.close(({ kind }) => !this.may.has(kind));
    this.tell();
  }

  /** The person's switch above the page. What is on is turned off at once. */
  turn(capability: PageCapability, on: boolean): void {
    this.off = new Set([
      ...[...this.off].filter((one) => one !== capability),
      ...(on ? [] : [capability]),
    ]);
    keepSettings(this.keptUnder, [...this.off]);
    if (!on) this.close(({ kind }) => kind === capability);
    this.tell();
  }

  readonly allow = async (
    { capability }: { capability: PageCapability },
    { signal }: PageCall,
  ): Promise<ViewResult<'clio/allow'>> => ({ allowed: await this.ask(capability, signal) });

  readonly media = async (
    { kind }: { kind: MediaKind },
    { id, signal }: PageCall,
  ): Promise<ViewResult<'clio/media'>> => {
    if (!(await this.ask(kind, signal)))
      // i18n-ignore: an error for the page's author, in English like the protocol
      throw new ViewProtocolError('refused', `The person does not let this view use the ${kind}.`);
    const media = await openMedia(
      kind,
      (bytes) => this.told.notify('clio/media/data', { request: id, bytes }),
      () => {
        this.end(id);
        this.told.notify('clio/media/ended', { request: id });
      },
      signal,
    );
    this.running.set(id, { kind, media });
    this.tell();
    return media.result;
  };

  /** The page does not want it any more. */
  end(id: ViewRequestId): void {
    const running = this.running.get(id);
    if (!running) return;
    this.running.delete(id);
    running.media.stop();
    this.tell();
  }

  /** The page is gone. */
  clear(): void {
    if (!this.running.size) return;
    for (const { media } of this.running.values()) media.stop();
    this.running.clear();
    this.tell();
  }

  /** Whether the page may use it, after asking the person when nobody said. */
  async ask(capability: PageCapability, signal: AbortSignal): Promise<boolean> {
    if (this.off.has(capability)) return false;
    if (this.may.has(capability)) return true;
    try {
      const { allowed } = await this.repository.allowForView(this.opening, capability, signal);
      if (allowed) this.granted([...this.may, capability]);
      return allowed;
    } catch (error) {
      throw asViewFailure(error);
    }
  }

  private close(which: (one: { kind: MediaKind }) => boolean): void {
    for (const [id, one] of this.running) {
      if (!which(one)) continue;
      this.running.delete(id);
      one.media.stop();
      this.told.notify('clio/media/ended', { request: id });
    }
  }

  private tell(): void {
    this.told.changed(this.uses, this.allowed);
  }
}
