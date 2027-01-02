import type { NavigateFunction } from 'react-router-dom';
import { brand } from '@brand';
import {
  VIEW_PROTOCOL_VERSION,
  ViewProtocolError,
  type Artifact,
  type ClioRepository,
  type JsonValue,
  type OpenedViewFile,
  type PageCapability,
  type ViewAccessRequested,
  type ViewChanged,
  type ViewControls,
  type ViewFileFacts,
  type ViewHostRequested,
  type ViewOpening,
  type ViewParams,
  type ViewResult,
} from '@clio/core/v3';
import { formatLocale } from '@clio/view-kit/react/locale-format';
import { isDarkTheme } from '@clio/view-kit/react/theme-values';
import { pageThemeVariables } from './page-theme';
import type { ClioWorkbenchOpenRequest } from '../workbench-open-request';
import { PageAccess, type PageUse } from './requests/access';
import { ViewAnswers } from './requests/answer';
import { ViewData } from './requests/data';
import { offerDraft } from './requests/draft';
import type { Enlarge } from './requests/enlarge';
import { asViewFailure } from './requests/failure';
import { fileRead } from './requests/file-read';
import {
  keepSettings,
  keptSettings,
  recallView,
  rememberView,
  settingsKey,
} from './requests/memory';
import { listenFor } from './requests/listen';
import { openTarget } from './requests/open';
import { ViewProposals, type WaitingSave } from './requests/propose';
import { a2uiAction, toolCall } from './requests/tools';
import { ViewBridge, type PageRequests } from './view-bridge';
import type { ViewSignInAsked } from './view-asks';
import { onViewEvents } from './view-events';

const NO_CONTROLS: ViewControls = {
  buttons: [],
  modes: [],
  menu: [],
  facts: [],
  exports: [],
  contents: false,
  unsaved: false,
};

/** What one question about a host is about: the host, and the method or sign-in when that is asked. */
export type HostAsked = Pick<ViewHostRequested, 'host' | 'method' | 'sign_in'>;

const sameAsk = (one: HostAsked, other: HostAsked): boolean =>
  one.host === other.host && one.method === other.method && one.sign_in === other.sign_in;

export type ViewSelection = NonNullable<ViewParams<'clio/selection'>['selection']>;

/** An address the page wants opened, until the person says. */
export interface LinkQuestion {
  url: string;
  answer: (opened: boolean) => void;
}

/** What the page has told CLIO to show around it. */
export interface PageState {
  /** Changes with each load, for the frame's key. */
  loads: number;
  /** The page has drawn, so its loading state goes. */
  drawn: boolean;
  controls: ViewControls;
  selection: ViewSelection | null;
  /** What is on screen, for the agent. */
  lines: readonly string[];
  link: LinkQuestion | undefined;
  hosts: readonly ViewHostRequested[];
  /**
   * Its plugin's code cannot be confined any more, is to read a file, or its page wants to use
   * something the plugin does not list, until the person says.
   */
  access: ViewAccessRequested | undefined;
  /** The sign-in the person did not give when the plugin needed it. */
  lacks: ViewSignInAsked | undefined;
  /** Edited files the page offers, until the person saves them or not. */
  save: WaitingSave | undefined;
  /** What the person can turn off for this view. */
  uses: readonly PageUse[];
  /** CLIO's own dictation listens for this view. */
  listening: boolean;
}

/** What surrounds the view now. It changes with a render; the page's connection does not. */
export interface PageSurroundings {
  /** Tells a file apart from others of its name in what is remembered. */
  memoryKey: string;
  /** What to show first: a place in the file, or an entry of the tab. */
  locator?: string;
  /** Which request for `locator` this is. */
  locatorAt?: number;
  /** The connection, for the address of a conversation. */
  scope: string;
  openTab: ((request: ClioWorkbenchOpenRequest, workspaceId?: string) => void) | undefined;
  enlarge: Enlarge | undefined;
  navigate: NavigateFunction;
  artifacts: Readonly<Record<string, Artifact>>;
  /** It took the place of an opening of this view: it starts from what that one remembered. */
  resumed?: boolean;
  /** The page cannot show the file; the next viewer that fits opens it. */
  onUnsupported?: (message: string) => void;
  /** The person saved files from the page; `opened` is what the open file is now. */
  onSaved: (names: string[], message: string, opened?: OpenedViewFile) => void;
  /** The page saved this by itself. A message is what the person should know all the same. */
  onPageSaved: (file: OpenedViewFile, message: string) => void;
  /** The keyboard comes back from the page. */
  onLeave: () => void;
  /** The page is a saved copy in an exported conversation, which had these settings. */
  saved?: { settings?: JsonValue };
}

const factsOf = (file: OpenedViewFile): ViewFileFacts => ({
  name: file.name,
  mimeType: file.media_type,
  size: file.size,
  version: file.version,
});

const themeNow = () => ({
  mode: isDarkTheme() ? ('dark' as const) : ('light' as const),
  variables: pageThemeVariables(),
});

/** Answered elsewhere, or the view that asked is gone: there is no question any more. */
async function unlessOver(answer: Promise<void>): Promise<void> {
  try {
    await answer;
  } catch (error) {
    const { reason } = asViewFailure(error);
    if (reason !== 'not_found' && reason !== 'view_closed') throw error;
  }
}

/**
 * One opening's page and its requests. Every request of the protocol has one answer here or in
 * a module of `requests/`; what the page tells CLIO to draw comes out as {@link PageState}. It
 * is no part of a render, so that nothing the app draws can cut a page off in mid-sentence.
 */
export class PageSession {
  readonly data: ViewData;
  readonly proposals: ViewProposals;
  private readonly use: PageAccess;
  private readonly answered: ViewAnswers;
  private readonly bridge: ViewBridge;
  private readonly listeners = new Set<() => void>();
  private readonly first: Pick<PageSurroundings, 'locator' | 'locatorAt'>;
  private frame: HTMLIFrameElement | null = null;
  private file: ViewFileFacts | undefined;
  private companions: ViewFileFacts[];
  private state: PageState = {
    loads: 0,
    drawn: false,
    controls: NO_CONTROLS,
    selection: null,
    lines: [],
    link: undefined,
    hosts: [],
    access: undefined,
    lacks: undefined,
    save: undefined,
    uses: [],
    listening: false,
  };

  constructor(
    private readonly repository: ClioRepository,
    readonly opening: ViewOpening,
    private around: PageSurroundings,
  ) {
    this.file = opening.file ? factsOf(opening.file) : undefined;
    this.companions = opening.companions.map(factsOf);
    this.first = { locator: around.locator, locatorAt: around.locatorAt };
    this.data = new ViewData(
      repository,
      opening,
      (changed) => this.bridge.notify('clio/data/changed', changed),
      (at) => this.bridge.notify('notifications/progress', at),
    );
    this.proposals = new ViewProposals(
      repository,
      opening,
      (save) => this.set({ save }),
      (outcome) => this.bridge.notify('clio/file/proposal', outcome),
      (...saved) => this.around.onSaved(...saved),
      (...written) => this.around.onPageSaved(...written),
    );
    this.use = new PageAccess(
      repository,
      opening,
      `${settingsKey(around.scope, opening)} switches`,
      {
        notify: (method, params) => this.bridge.notify(method, params),
        changed: (uses, allowed) => {
          this.set({ uses });
          this.bridge.notify('ui/notifications/host-context-changed', { allowed });
        },
      },
    );
    this.answered = new ViewAnswers(opening.session_id, (changed) =>
      this.bridge.notify('clio/answer/changed', changed),
    );
    this.state = { ...this.state, uses: this.use.uses };
    this.bridge = new ViewBridge(
      opening.id,
      () => this.frame?.contentWindow,
      this.withOff(this.answers()),
      {
        'ui/notifications/initialized': () => this.set({ drawn: true }),
        'clio/leave': () => {
          this.around.enlarge?.set(false);
          this.around.onLeave();
        },
        'notifications/cancelled': (id) => {
          this.data.end(id);
          this.proposals.withdraw(id);
          this.use.end(id);
          this.answered.end(id);
        },
      },
      // A saved page has no outer document of CLIO's around it.
      Boolean(around.saved),
    );
  }

  readonly subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };
  readonly read = (): PageState => this.state;
  /** The frame's element, for its `ref`. */
  readonly attach = (frame: HTMLIFrameElement | null): void => {
    this.frame = frame;
  };

  /** Answer the page and hear of what concerns it, until the returned function is called. */
  start(): () => void {
    const stop = this.bridge.listen();
    const forget = onViewEvents(this.opening.id, {
      hostRequested: (question) => this.set({ hosts: [...this.askedBut(question), question] }),
      hostSettled: (settled) => this.set({ hosts: this.askedBut(settled) }),
      accessRequested: (access) => this.set({ access }),
      accessSettled: () => this.set({ access: undefined }),
      reload: ({ allowed }) => {
        this.use.granted(allowed);
        this.reload();
      },
      changed: (what) => this.changed(what),
      recheck: () => this.data.refresh(),
    });
    return () => {
      forget();
      stop();
      this.data.clear();
      this.proposals.clear();
      this.use.clear();
      this.answered.clear();
    };
  }

  /** What surrounds the view is another now. */
  surround(around: PageSurroundings): void {
    const { locator, locatorAt } = around;
    const moved =
      locator !== undefined &&
      (locator !== this.around.locator || locatorAt !== this.around.locatorAt);
    const was = this.enlarged;
    this.around = around;
    const { enlarged } = this;
    if (enlarged !== was) this.bridge.notify('ui/notifications/host-context-changed', { enlarged });
    // Before it has loaded, the page reads the newest one as it starts.
    if (moved) this.bridge.request('clio/focus', { locator }).catch(() => undefined);
  }

  /** Load the page again, with what its policy allows now. */
  readonly reload = (): void => {
    this.bridge.restart();
    this.data.clear();
    this.proposals.clear();
    this.use.clear();
    this.answered.clear();
    this.set({
      loads: this.state.loads + 1,
      drawn: false,
      controls: NO_CONTROLS,
      selection: null,
      lines: [],
      link: undefined,
    });
  };

  /** A page that never says it has drawn is shown anyway. */
  readonly uncover = (): void => this.set({ drawn: true });

  readonly themeChanged = (): void =>
    this.bridge.notify('ui/notifications/host-context-changed', { theme: themeNow() });

  /** The page of the view's plugin in Settings, where its keys and settings are. */
  readonly pluginPage = (): void =>
    void this.around.navigate('/settings/plugins', {
      state: { selectPluginRef: this.opening.view.split('/')[0] },
    });

  /** The person used one of the page's controls. */
  readonly control = (id: string, value?: string): void =>
    this.bridge.notify('clio/control', { id, ...(value === undefined ? {} : { value }) });

  readonly export = (id: string): Promise<ViewResult<'clio/export'>> =>
    this.bridge.request('clio/export', { id });

  readonly contents = async (): Promise<string> =>
    (await this.bridge.request('clio/contents', {})).text;

  readonly look = (asked: ViewParams<'clio/look'>): Promise<ViewResult<'clio/look'>> =>
    this.bridge.request('clio/look', asked);

  readonly answerHost = async (asked: HostAsked, allow: boolean): Promise<void> => {
    const { host, method, sign_in } = asked;
    await unlessOver(
      this.repository.answerViewHost(this.opening, { host, method, sign_in, allow }),
    );
    this.set({ hosts: this.askedBut(asked) });
  };

  readonly answerAccess = async (allow: boolean): Promise<void> => {
    const { access } = this.state;
    const { file = '', capability = '', sign_in: signIn } = access ?? {};
    const said = { allow, file, capability, sign_in: signIn?.name ?? '' };
    await unlessOver(this.repository.answerViewAccess(this.opening, said));
    const lacks = access && signIn && !allow ? { ...access, sign_in: signIn } : undefined;
    this.set({ access: undefined, lacks });
  };

  /** The person gave what the plugin lacked: what the page follows is read again. */
  readonly given = (): void => {
    this.set({ lacks: undefined });
    this.data.refresh();
  };

  /** The person turned something the page uses on or off, for this view. */
  readonly turn = (capability: PageCapability, on: boolean): void => this.use.turn(capability, on);

  private set(changes: Partial<PageState>): void {
    this.state = { ...this.state, ...changes };
    for (const listener of this.listeners) listener();
  }

  private askedBut(asked: HostAsked): ViewHostRequested[] {
    return this.state.hosts.filter((question) => !sameAsk(question, asked));
  }

  get saved(): boolean {
    return Boolean(this.around.saved);
  }

  /** The page has the room of the conversation too; one in the left bar always does. */
  private get enlarged(): boolean {
    return this.around.enlarge?.enlarged ?? this.opening.placement === 'page';
  }

  /** The canvas's own enlarge control, used for the page while the person looks at it. */
  private enlarge(enlarged: boolean): { enlarged: boolean } {
    const { enlarge } = this.around;
    if (!enlarge) return { enlarged: this.enlarged };
    if (!this.frame?.checkVisibility())
      // i18n-ignore: an error for the page's author, in English like the protocol
      throw new ViewProtocolError('unavailable', 'The view is behind another tab now.');
    enlarge.set(enlarged);
    return { enlarged };
  }

  private changed({ file, companions, follows }: ViewChanged): void {
    if (file) {
      this.file = factsOf(file);
      this.companions = companions.map(factsOf);
      this.bridge.notify('clio/file/changed', { file: this.file, companions: this.companions });
    }
    this.data.refresh(follows);
  }

  /** The requests this opening does not offer are refused, whatever would answer them. */
  private withOff(requests: PageRequests): PageRequests {
    const refusals = this.opening.off.map(({ request, reason }) => [
      request,
      () => {
        throw new ViewProtocolError(
          'off',
          reason === 'saved_copy'
            ? // i18n-ignore: an error for the page's author, in English like the protocol
              `This is a saved copy: ${request} works only in ${brand.name}.`
            : `${request} is off here: ${reason}.`,
        );
      },
    ]);
    return { ...requests, ...Object.fromEntries(refusals) } as PageRequests;
  }

  private answers(): PageRequests {
    const { opening, repository } = this;
    return {
      'ui/initialize': ({ protocolVersion }) => this.initialize(protocolVersion),
      'clio/data': this.data.answer,
      'clio/file/read': fileRead(repository, opening, (target, version) =>
        this.proposals.wasRead(target, version),
      ),
      'clio/file/propose': this.proposals.answer,
      'clio/file/save': async (asked, call) => {
        if (!this.use.allowed.includes('save_changes'))
          throw new ViewProtocolError(
            'refused',
            // i18n-ignore: an error for the page's author, in English like the protocol
            `The person has not let this view save by itself. Ask with clio/allow, or propose the file.`,
          );
        return this.proposals.saveNow(asked, call);
      },
      'tools/call': toolCall(repository, opening, (at) =>
        this.bridge.notify('notifications/progress', at),
      ),
      'clio/a2ui/action': a2uiAction(repository, opening),
      'clio/controls': (controls) => (this.set({ controls }), {}),
      'clio/state': ({ lines }) => (this.set({ lines }), {}),
      'clio/selection': ({ selection }) => (this.set({ selection }), {}),
      'clio/memory': ({ value, everywhere }) => {
        const { memoryKey, saved, scope } = this.around;
        if (everywhere && !saved) keepSettings(settingsKey(scope, opening), value);
        else if (everywhere) saved!.settings = value;
        else rememberView(memoryKey, value);
        return {};
      },
      'clio/open': ({ target }) =>
        openTarget(target, {
          ...this.around,
          repository,
          workspaceId: opening.workspace_id,
          sessionId: opening.session_id,
        }),
      'clio/draft': ({ text }) => (offerDraft(opening.view, text), {}),
      'clio/enlarge': ({ enlarged }) => this.enlarge(enlarged),
      'clio/answer': async ({ thinking }, { id, signal }) => {
        for (const needed of thinking ? (['answer', 'thinking'] as const) : (['answer'] as const))
          if (!(await this.use.ask(needed, signal)))
            throw new ViewProtocolError(
              'refused',
              // i18n-ignore: an error for the page's author, in English like the protocol
              `The person does not let this view read the agent's ${needed}.`,
            );
        return this.answered.follow(id, thinking);
      },
      'clio/listen': listenFor(opening, {
        listening: (listening) => this.set({ listening }),
        maySend: () => this.use.allowed.includes('send_messages'),
        reveal: () => this.around.enlarge?.set(false),
      }),
      'clio/allow': this.use.allow,
      'clio/media': this.use.media,
      'clio/link': ({ url }, { signal }) => this.ask(url, signal),
      'clio/unsupported': ({ message }) => (this.around.onUnsupported?.(message), {}),
    };
  }

  private initialize(asked: string): ViewResult<'ui/initialize'> {
    if (asked !== VIEW_PROTOCOL_VERSION)
      throw new ViewProtocolError(
        'protocol_version_unsupported',
        `This app speaks version ${VIEW_PROTOCOL_VERSION} of the view protocol, and the page ` +
          `${asked}. Update the older of the app and the agent.`,
      );
    const { opening } = this;
    const { locator, memoryKey, saved, scope } = this.around;
    const memory = recallView(memoryKey);
    // The place it was opened on is behind the person by then, unless they ask for another.
    const { first } = this;
    const been =
      this.around.resumed === true &&
      memory !== undefined &&
      locator === first.locator &&
      this.around.locatorAt === first.locatorAt;
    const settings = saved ? saved.settings : keptSettings(settingsKey(scope, opening));
    const [plugin = '', id = ''] = opening.view.split('/');
    return {
      protocolVersion: VIEW_PROTOCOL_VERSION,
      hostInfo: {
        name: brand.name,
        version: String(import.meta.env.VITE_CLIO_WORKSPACE_VERSION ?? ''),
      },
      hostContext: {
        theme: themeNow(),
        locale: formatLocale(),
        timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
        view: { plugin, id, title: opening.title, placement: opening.placement },
        companions: this.companions,
        allowed: this.use.allowed,
        enlarged: this.enlarged,
        ...(this.file ? { file: this.file } : {}),
        ...(locator && !been ? { locator } : {}),
        ...(memory === undefined ? {} : { memory }),
        ...(settings === undefined ? {} : { settings }),
      },
      off: opening.off,
    };
  }

  /** One link at a time: a page cannot bury the person in questions. */
  private ask(url: string, signal: AbortSignal): Promise<{ opened: boolean }> {
    this.state.link?.answer(false);
    return new Promise((resolve) => {
      const question: LinkQuestion = {
        url,
        answer: (opened) => {
          if (this.state.link === question) this.set({ link: undefined });
          resolve({ opened });
        },
      };
      signal.addEventListener('abort', () => question.answer(false), { once: true });
      this.set({ link: question });
    });
  }
}
