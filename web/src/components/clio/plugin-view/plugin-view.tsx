import {
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  MAX_STATE_LINE_CHARS,
  MAX_STATE_LINES,
  type OpenedViewFile,
  type ViewOpening,
} from '@clio/core/v3';
import { Button } from '@clio/view-kit/react/button';
import { useListedView } from '@/hooks/use-listed-view';
import { useRepository } from '@/hooks/use-repository';
import { RetryIcon } from '@clio/view-kit/react/icon-vocabulary';
import { useClientFileView, type ClientFileViewDeclaration } from '../client-file-view';
import { FileViewLooks, fileViewId } from '../file-view-look';
import type { TakeSnapshot } from '../mcp-app-look';
import { StateView } from '@clio/view-kit/react/state-view';
import { PageControls } from './page-controls';
import { PageFrame } from './page-frame';
import type { PageSession, PageState } from './page-session';
import { SavedPage } from './saved-page-context';
import { usePageSession } from './use-page-session';
import { useOnSaved } from './use-on-saved';
import { useUnsaved } from './unsaved';
import { ViewKept, ViewOff, ViewUpdated } from './view-version';
import {
  useViewOpening,
  type OpeningState,
  type PackagesSoFar,
  type ViewTarget,
} from './use-view-opening';
import { ph, t } from '@lingui/core/macro';

export interface PluginViewProps {
  target: ViewTarget;
  /** What the view is called while it opens. */
  title: string;
  /** What to show first: a place in the file, or an entry of the tab. */
  locator?: string;
  /** A number for each request to show `locator`, so that the same place is shown again. */
  locatorAt?: number;
  /** The page cannot show this file. The caller opens the next viewer that fits. */
  onUnsupported?: (message: string) => void;
  /** The view is not there any more, and the person wants the file shown another way. */
  onElsewhere?: () => void;
  /** The person saved the open file from the page. It is this now: for a view on something that
   * never changes, such as a version, it is another. */
  onSavedAs?: (file: OpenedViewFile) => void;
}

/** Why a view's plugin does not bring it now. */
const offOf = ({ placement, sessionId }: ViewTarget): string =>
  placement === 'tab' && sessionId
    ? t`Its plugin is turned off, removed or not trusted, or this conversation’s agent does not have it.`
    : t`Its plugin is turned off, removed or not trusted.`;

/** Why a view did not open, in the person's words; the service's own sentence otherwise. */
function failureOf(
  { code, message }: Extract<OpeningState, { status: 'failed' }>,
  target: ViewTarget,
): string {
  switch (code) {
    case 'view_plugin_off':
      return offOf(target);
    case 'view_not_found':
      return t`Its plugin has no such view any more.`;
    case 'view_needs_conversation':
      return t`It works in a conversation. Open it there once you have sent a message.`;
    case 'view_page_missing':
      return t`The page is missing from the installed plugin. Update the plugin, or install it again.`;
    case 'view_packages_failed':
      return t`Its packages could not be installed. ${ph({ why: message })}`;
    case 'view_file_not_found':
      return t`The file is no longer there.`;
    default:
      return message;
  }
}

/** What a page waits for, in the person's words. */
function gettingPackages(packages: PackagesSoFar | null): string {
  return packages
    ? t`Getting the packages it needs, for the first use on this computer: ${ph({ done: packages.done })} of ${ph({ total: packages.total })}.`
    : t`Getting the packages it needs, for the first use on this computer.`;
}

/** Focus what surrounds the page, so that the app's own keys work again. */
function takeKeyboard(inside: HTMLElement | null): void {
  const frame = inside?.closest('[data-slot="file-viewer"], [data-slot="plugin-tab"]');
  const buttons = frame?.querySelectorAll<HTMLElement>('[data-slot="frame-bar"] button') ?? [];
  // A button that has folded away, or is disabled, refuses focus: try the next.
  for (const place of [...buttons, inside]) {
    place?.focus({ preventScroll: true });
    if (place && document.activeElement === place) return;
  }
}

/** How long the state settles before it is reported again (a drag changes it all the time). */
const STATE_SETTLE_MS = 400;

/** What the agent reads of the page: its own lines, then what the person has selected. */
function reportOf({ lines, selection }: PageState): string[] {
  if (!selection) return [...lines];
  const { label, locator, text } = selection;
  const said = [label, locator, text === label ? '' : text].filter(Boolean).join(': ');
  // i18n-ignore: words the agent reads
  const row = `Selected: ${said.replace(/\s+/gu, ' ')}`.slice(0, MAX_STATE_LINE_CHARS);
  return [...lines.slice(0, MAX_STATE_LINES - 1), row];
}

/** Whether any part of an element is on screen. A tab's page stays mounted behind another tab. */
function useOnScreen(element: HTMLElement | null): boolean {
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    if (!element) return;
    const observer = new IntersectionObserver((entries) => {
      const last = entries.at(-1);
      if (last) setSeen(last.isIntersecting);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      setSeen(false);
    };
  }, [element]);
  return seen;
}

/**
 * The page for the agent, as it has a file CLIO draws: its state beside the next message, and a
 * picture when it looks (`look_at_view`). A viewer declares itself to the file's frame, which
 * offers region comments as well; a tab of a conversation says it itself.
 */
function useAgentView(session: PageSession, page: PageState, root: HTMLElement | null) {
  const { opening } = session;
  const { drawn } = page;
  const report = useMemo(() => reportOf(page), [page]);
  const latest = useRef(report);
  useLayoutEffect(() => {
    latest.current = report;
  });
  const snapshot = useCallback<TakeSnapshot>(
    async ({ scale = 1, maxSide = 4096 }) => {
      try {
        const picture = await session.look({ scale, maxSide });
        return {
          image: await dataUrl(picture.image),
          width: picture.width,
          height: picture.height,
          scale: picture.scale,
          painted: {},
          skipped: picture.skipped,
        };
      } catch (error) {
        return {
          error: {
            reason: 'snapshot_failed',
            message: error instanceof Error ? error.message : String(error),
          },
        };
      }
    },
    [session],
  );
  const stateKey = report.join('\n');
  // Behind another tab it is not what the person sees: the agent looks at it by itself then.
  const shown = useOnScreen(root) && drawn;
  const declaration = useMemo<ClientFileViewDeclaration | undefined>(() => {
    if (!root || !drawn || opening.file === null) return undefined;
    return {
      // i18n-ignore: words the agent reads; they say whose view it is
      kind: `${opening.title} (from the plugin ${opening.plugin_title})`.slice(0, 80),
      root,
      snapshot,
      state: () => latest.current,
      stateKey,
    };
  }, [drawn, opening, root, snapshot, stateKey]);
  useClientFileView(declaration);

  const repository = useRepository();
  const looks = useRef<FileViewLooks | undefined>(undefined);
  useEffect(() => {
    const { file, plugin_title, session_id: sessionId, title, view, workspace_id } = opening;
    if (!shown || file !== null || !sessionId || opening.scope !== 'conversation') return;
    const created = new FileViewLooks(
      repository,
      sessionId,
      fileViewId(workspace_id, `view:${view}`),
      // i18n-ignore: words the agent reads; they say whose tab it is
      {
        workspace_id,
        path: '',
        view,
        name: title,
        kind: `tab of the plugin ${plugin_title}`.slice(0, 80),
      },
      snapshot,
      () => latest.current,
    );
    created.start();
    looks.current = created;
    const leave = () => created.stop();
    window.addEventListener('pagehide', leave);
    return () => {
      window.removeEventListener('pagehide', leave);
      created.stop();
      looks.current = undefined;
    };
  }, [opening, repository, shown, snapshot]);
  useEffect(() => {
    const timer = window.setTimeout(() => looks.current?.report(), STATE_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [stateKey]);
}

function dataUrl(png: ArrayBuffer): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error ?? new Error('The picture could not be read.'));
    reader.readAsDataURL(new Blob([png], { type: 'image/png' }));
  });
}

/** The page of an opening and what CLIO draws around it. */
export function OpenView({
  opening,
  target,
  locator,
  locatorAt,
  onSavedAs,
  onUnsupported,
  resumed,
}: Pick<PluginViewProps, 'target' | 'locator' | 'locatorAt' | 'onSavedAs' | 'onUnsupported'> & {
  opening: ViewOpening;
  /** It took the place of an opening of this view. */
  resumed?: boolean;
}) {
  const repository = useRepository();
  const [root, setRoot] = useState<HTMLDivElement | null>(null);
  const onLeave = useCallback(() => takeKeyboard(root), [root]);
  const saySaved = useOnSaved(opening.workspace_id);
  const onSaved = useCallback(
    (names: string[], message: string, opened?: OpenedViewFile) => {
      saySaved(names, message);
      if (opened) onSavedAs?.(opened);
    },
    [onSavedAs, saySaved],
  );
  const onPageSaved = useCallback(
    ({ name }: OpenedViewFile, message: string) => saySaved([name], message, true),
    [saySaved],
  );
  const { session, page } = usePageSession(repository, opening, {
    file: target.file,
    locator,
    locatorAt,
    resumed,
    onSaved,
    onPageSaved,
    onUnsupported,
    onLeave,
  });
  // No agent looks at a saved copy.
  useAgentView(session, page, useContext(SavedPage) ? null : root);
  useUnsaved(
    opening.id,
    opening.file?.name ?? opening.title,
    page.controls.unsaved || page.save !== undefined,
  );
  return (
    <div className="relative h-full min-h-0 outline-none" ref={setRoot} tabIndex={-1}>
      <PageControls opening={opening} page={page} session={session} />
      <PageFrame opening={opening} page={page} session={session} />
    </div>
  );
}

/**
 * A view of a plugin: its page, opened on this service and shown in a frame that holds it. The
 * page's controls go into the file toolbar around it (`FileViewerShell`, or `ViewTabFrame` for
 * a tab), so a view looks and works like CLIO's own.
 */
export function PluginView({ onElsewhere, target, title, ...view }: PluginViewProps): ReactNode {
  const repository = useRepository();
  const { state, reopen, replace } = useViewOpening(repository, target, useListedView(target));
  if (state.status === 'opening')
    return (
      <StateView kind="loading" size="viewer" title={t`Opening ${ph({ title })}`}>
        {state.packages === undefined ? null : (
          <p className="text-menu text-muted-foreground">{gettingPackages(state.packages)}</p>
        )}
      </StateView>
    );
  if (state.status === 'failed') {
    const gone = state.code === 'view_plugin_off' || state.code === 'view_not_found';
    return (
      <StateView
        detail={failureOf(state, target)}
        kind={gone ? 'unavailable' : 'error'}
        size="viewer"
        title={
          gone ? t`${ph({ title })} is not available` : t`${ph({ title })} could not be opened`
        }
      >
        <Button
          className="rounded-[7px] border-input text-foreground"
          onClick={reopen}
          size="xs"
          variant="outline"
        >
          <RetryIcon aria-hidden="true" className="size-3.5" />
          {t`Retry`}
        </Button>
        {gone && onElsewhere ? (
          <Button
            className="rounded-[7px] border-input text-foreground"
            onClick={onElsewhere}
            size="xs"
            variant="outline"
          >
            {t`Open without it`}
          </Button>
        ) : null}
      </StateView>
    );
  }
  const { kept, opening, resumed } = state;
  return (
    <div className="relative flex h-full min-h-0 flex-col">
      {kept === 'updated' || kept === 'ended' ? (
        <ViewKept onReplace={replace} opening={opening} why={kept} />
      ) : null}
      <div className="min-h-0 flex-1" inert={kept === 'off'}>
        <OpenView
          key={opening.id}
          opening={opening}
          resumed={resumed !== undefined}
          target={target}
          {...view}
        />
      </div>
      {kept === 'off' ? (
        <ViewOff detail={offOf(target)} onElsewhere={onElsewhere} opening={opening} />
      ) : null}
      {resumed === 'updated' ? (
        <ViewUpdated key={`updated ${opening.id}`} opening={opening} />
      ) : null}
    </div>
  );
}
