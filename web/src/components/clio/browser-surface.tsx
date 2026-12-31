import { isA2uiLoopbackLink, type BrowserLiveState } from '@clio/core/v3';
import { useQueryClient } from '@tanstack/react-query';
import { BanIcon, CheckIcon, CopyIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { useRepository } from '@/hooks/use-repository';
import { connectionIsLocal } from '@/lib/connection';
import { useActiveDeviceSignIn } from '@/lib/device-sign-in';
import { useConnectionSettings } from '@/providers/connection-provider';
import { BrowserCertificateNotice } from './browser-certificate-notice';
import { BrowserFrame } from './browser-frame';
import { BrowserLiveView } from './browser-live-view';
import { useCommentSession } from './comments/comment-session';
import { FrameCommentsIcon, FrameCommentsUnavailable } from './comments/frame-comments';
import {
  BrowserPageComments,
  BrowserRegionCapture,
  type SubscribeMarks,
  type SubscribePicks,
} from './comments/browser-page-comments';
import type { Viewport } from './browser-live-input';
import {
  liveRefusalMessage,
  openBrowserLive,
  type BrowserInput,
  type BrowserLiveConnection,
  type MarksReport,
} from './browser-live-socket';
import { browserPagesKey, useBrowserPages } from './use-browser-pages';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';

/** The frame's Comments icon on a page: the shared session's count, toggling its controls. */
function BrowserCommentsIcon({ interactive }: { interactive: boolean }) {
  const session = useCommentSession();
  if (!session || !interactive)
    return <FrameCommentsUnavailable reason={t`Comments open once the page is live here`} />;
  return (
    <FrameCommentsIcon
      count={session.threadCount + session.marks.length}
      pressed={session.open}
      onClick={() => (session.open ? session.stop() : session.start())}
    />
  );
}

function accentColor(): string {
  const value = getComputedStyle(document.documentElement).getPropertyValue('--primary').trim();
  if (/^#[0-9a-f]{3,6}$/iu.test(value)) return value;
  const probe = document.createElement('span');
  probe.style.color = 'var(--primary)';
  document.body.append(probe);
  const rgb = getComputedStyle(probe).color.match(/\d+/gu)?.slice(0, 3).map(Number) ?? [];
  probe.remove();
  return rgb.length === 3 ? `#${rgb.map((n) => n.toString(16).padStart(2, '0')).join('')}` : '';
}

/**
 * The Browser surface: one page the person and the agent share, live, in the one frame row
 * (`BrowserFrame`). Back, forward, reload and the address act on the page; Reload's place
 * shows the load, and the row's facts say when the agent is acting, when this window only
 * views it and when Chromium's sandbox is off. A page the server presents as an app
 * (content opened for the person) draws its label in place of the address; Show the
 * address in its … menu asks the server for the full row. Below the row, notices say when the
 * page was refused a site (with a control to allow it for this conversation), and when it
 * shows a certificate warning (with a control to trust that certificate).
 */
export function BrowserSurface({
  sessionId,
  pageId,
  label,
}: {
  sessionId: string;
  pageId: string;
  label: string;
}) {
  const { settings } = useConnectionSettings();
  const repository = useRepository();
  const queryClient = useQueryClient();
  const [frame, setFrame] = useState<Blob | null>(null);
  const [state, setState] = useState<BrowserLiveState | null>(null);
  const [ended, setEnded] = useState('');
  const [notice, setNotice] = useState('');
  const [allowing, setAllowing] = useState(false);
  const [codeCopied, setCodeCopied] = useState(false);
  const deviceSignIn = useActiveDeviceSignIn();
  const connection = useRef<BrowserLiveConnection | null>(null);
  const pickListeners = useRef(new Set<(anchor: unknown) => void>());
  const subscribePicks = useCallback<SubscribePicks>((listener) => {
    const listeners = pickListeners.current;
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);
  const markListeners = useRef(new Set<(report: MarksReport) => void>());
  const subscribeMarks = useCallback<SubscribeMarks>((listener) => {
    const listeners = markListeners.current;
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }, []);

  useEffect(() => {
    let disposed = false; // a socket this view closed itself reports nothing back
    const live = openBrowserLive(settings.endpoint, settings.token, sessionId, pageId, {
      onFrame: (next) => {
        if (!disposed) setFrame(next);
      },
      onState: (next) => {
        if (disposed) return;
        setState(next);
        setEnded('');
        if (next.navigation_blocked === null) setNotice('');
      },
      onPick: (anchor) => {
        if (!disposed) for (const listener of pickListeners.current) listener(anchor);
      },
      onMarks: (report) => {
        if (!disposed) for (const listener of markListeners.current) listener(report);
      },
      onNotice: (reason) => {
        if (!disposed)
          setNotice(reason === 'view_only' ? t`Another window is using this page.` : '');
      },
      onClose: (code, reason) => {
        if (disposed) return;
        if (code !== 1000) setEnded(liveRefusalMessage(code, reason));
        void queryClient.invalidateQueries({
          queryKey: browserPagesKey(settings.endpoint, sessionId),
        });
      },
    });
    connection.current = live;
    const accent = accentColor();
    const greet = window.setTimeout(() => accent && live.send({ type: 'theme', accent }), 300);
    return () => {
      disposed = true;
      window.clearTimeout(greet);
      live.close();
      connection.current = null;
    };
  }, [pageId, queryClient, sessionId, settings.endpoint, settings.token]);

  const send = useCallback((input: BrowserInput) => connection.current?.send(input), []);
  const viewport: Viewport = state?.viewport ?? { width: 0, height: 0 };
  const interactive = Boolean(state && !state.view_only && !ended);

  const allow = async () => {
    setAllowing(true);
    try {
      await repository.allowBrowserHost(sessionId, pageId);
    } finally {
      setAllowing(false);
    }
  };

  // The server switches the page and every viewer's state follows; nothing is drawn ahead.
  const showAddress = () =>
    void repository.showBrowserAddress(sessionId, pageId).catch((reason: unknown) => {
      setNotice(reason instanceof Error ? reason.message : String(reason));
    });

  // Until the live view's first state, the page list says how the page is drawn, so an
  // app's tab does not open on an empty address row.
  const listed = useBrowserPages(sessionId).data?.find((entry) => entry.id === pageId);
  const presentation = state?.presentation ?? listed?.presentation ?? 'browser';
  const currentUrl = state?.url ?? listed?.url ?? '';
  const shareUrl = state?.launch_url || listed?.launch_url || currentUrl;
  const canOpenExternal =
    Boolean(shareUrl) &&
    !shareUrl.toLowerCase().startsWith('file:') &&
    (!isA2uiLoopbackLink(shareUrl) || connectionIsLocal(settings));
  const blocked = state?.navigation_blocked ?? null;
  const blockedHost = blocked?.host ?? '';
  const page = { id: pageId, url: currentUrl, title: state?.title || label };
  return (
    <BrowserPageComments
      interactive={interactive}
      page={page}
      subscribe={subscribePicks}
      subscribeMarks={subscribeMarks}
      send={send}
    >
      <BrowserFrame
        canOpenExternal={canOpenExternal}
        comments={<BrowserCommentsIcon interactive={interactive} />}
        editable={interactive}
        facts={
          <>
            {state?.agent_acting ? (
              <span data-hint={state.last_action || undefined}>{t`Agent acting`}</span>
            ) : null}
            {state?.view_only ? (
              <span data-hint={t`Another window is using this page`}>{t`View only`}</span>
            ) : null}
            {state?.sandbox_off ? (
              <span data-hint={state.sandbox_reason || undefined}>{t`Sandbox off`}</span>
            ) : null}
          </>
        }
        label={
          presentation === 'app'
            ? state?.label || state?.title || listed?.label || listed?.title || label
            : label
        }
        loading={Boolean(state?.loading)}
        onShowAddress={interactive ? showAddress : undefined}
        presentation={presentation}
        navigation={
          interactive
            ? {
                back: () => send({ type: 'navigate', action: 'back' }),
                forward: () => send({ type: 'navigate', action: 'forward' }),
                reload: () => send({ type: 'navigate', action: 'reload' }),
              }
            : undefined
        }
        navigationReason={
          state?.view_only ? t`Another window is using this page` : t`The page is not live`
        }
        onGo={(url) => send({ type: 'navigate', action: 'goto', url })}
        screenshot={() => frame}
        shareUrl={shareUrl}
        title={state?.title || label}
        url={currentUrl}
      >
        {deviceSignIn ? (
          <div
            className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-3 py-1.5 text-xs"
            data-slot="browser-device-code-bar"
            role="status"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium text-foreground">
                {t`${deviceSignIn.providerLabel} sign-in code`}
              </span>
              <code className="rounded bg-background px-2 py-0.5 font-mono text-sm font-semibold tracking-widest text-foreground">
                {deviceSignIn.userCode}
              </code>
            </div>
            <Button
              aria-label={codeCopied ? t`Code copied` : t`Copy code`}
              onClick={() => {
                void navigator.clipboard.writeText(deviceSignIn.userCode).then(() => {
                  setCodeCopied(true);
                  window.setTimeout(() => setCodeCopied(false), 1800);
                });
              }}
              size="sm"
              type="button"
              variant="outline"
            >
              {codeCopied ? (
                <CheckIcon aria-hidden="true" className="size-3.5" />
              ) : (
                <CopyIcon aria-hidden="true" className="size-3.5" />
              )}
              <span>{codeCopied ? t`Copied` : t`Copy code`}</span>
            </Button>
          </div>
        ) : null}
        {blocked ? (
          <div
            role="status"
            className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-1.5 text-sm"
          >
            <BanIcon aria-hidden className="size-4 shrink-0" />
            <span className="min-w-0 flex-1">
              {blocked.reason === 'browser_scheme_refused' ? (
                <Trans>
                  The page tried to open a <strong className="font-medium">{blockedHost}</strong>{' '}
                  address. The shared browser opens only web pages.
                </Trans>
              ) : blockedHost ? (
                <Trans>
                  The page could not open <strong className="font-medium">{blockedHost}</strong> and
                  stayed here.
                </Trans>
              ) : (
                <Trans>
                  The page could not open <strong className="font-medium">its next page</strong> and
                  stayed here.
                </Trans>
              )}
            </span>
            {blocked.reason !== 'browser_scheme_refused' && blocked.host ? (
              <Button size="sm" variant="outline" disabled={allowing} onClick={() => void allow()}>
                {t`Try again`}
              </Button>
            ) : null}
          </div>
        ) : null}
        {state?.certificate_untrusted ? (
          <BrowserCertificateNotice
            key={state.certificate_untrusted.fingerprint}
            sessionId={sessionId}
            pageId={pageId}
            certificate={state.certificate_untrusted}
          />
        ) : null}
        {ended ? (
          <p role="status" className="px-3 py-2 text-sm text-muted-foreground">
            {ended}
          </p>
        ) : null}
        {notice ? (
          <p role="status" className="px-3 py-1 text-xs text-muted-foreground">
            {notice}
          </p>
        ) : null}
        <BrowserLiveView
          frame={frame}
          viewport={viewport}
          interactive={interactive}
          label={state?.title || label}
          send={send}
        >
          <BrowserRegionCapture page={page} state={state} />
        </BrowserLiveView>
      </BrowserFrame>
    </BrowserPageComments>
  );
}
