import { useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useId, useState } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Checkbox } from '@/components/ui/checkbox';
import { Spinner } from '@/components/ui/spinner';
import { useDesktopZoom } from '@/hooks/use-desktop-zoom';
import { vocab } from '@/lib/brand-vocabulary';
import { CloseIcon } from '@/lib/icon-vocabulary';
import { isMacOS, isWindows } from '@/lib/platform';
import { countRunningSessions } from '@/lib/running-sessions';
import { useShortcut } from '@/lib/shortcuts/hooks';
import { inTauri } from '@/lib/transport/tauri-runtime';
import {
  listenForCloseFallbackHidden,
  listenForCloseRequested,
  listenForQuitRequested,
} from '@/tauri/desktop-lifecycle';
import {
  ackClosePromptShown,
  ackQuitPromptShown,
  quitDesktop,
  readQuitPrompt,
  type DesktopQuitPrompt,
} from '@/tauri/desktop-window';
import { dispatchMenuAction, useMenuAction } from '@/tauri/menu-actions';
import {
  drawsWindowControls,
  requestAppMenu,
  requestClosePrompt,
  runWindowAction,
  useClosePromptRequests,
} from '@/tauri/window-chrome';
import { ph, plural, t } from '@lingui/core/macro';

/**
 * The quit prompts' "Also close open relays" choice. The host reports the saved
 * answer and whether the local agent has relay endpoints each time a prompt opens;
 * with none the box stays hidden and quitting keeps the saved answer. Quitting with
 * the box ticked keeps the prompt up, showing that the relays are closing, until the
 * host has closed them (bounded) and hides the window.
 */
function useQuitRelays(promptOpen: boolean) {
  const [prompt, setPrompt] = useState<DesktopQuitPrompt | null>(null);
  const [closeRelays, setCloseRelays] = useState(true);
  const [closing, setClosing] = useState(false);
  useEffect(() => {
    if (!promptOpen) return;
    let current = true;
    void readQuitPrompt().then(
      (next) => {
        if (!current) return;
        setPrompt(next);
        setCloseRelays(next.closeRelaysOnQuit);
      },
      (error: unknown) => console.error('Could not read the quit choices', error),
    );
    return () => {
      current = false;
    };
  }, [promptOpen]);
  const endpoints = prompt?.relays?.available ? prompt.relays.endpoints : 0;
  const quit = () => {
    if (endpoints === 0) {
      void runWindowAction('quit');
      return;
    }
    setClosing(closeRelays);
    void quitDesktop(closeRelays).catch((error: unknown) =>
      console.error('Desktop window action failed: quit', error),
    );
  };
  return { closeRelays, closing, endpoints, quit, setCloseRelays };
}

function QuitRelaysOption({
  checked,
  disabled,
  endpoints,
  onCheckedChange,
}: {
  checked: boolean;
  disabled: boolean;
  endpoints: number;
  onCheckedChange: (checked: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex min-w-0 items-start gap-2.5 text-left">
      <Checkbox
        aria-describedby={`${id}-hint`}
        checked={checked}
        className="mt-0.5"
        disabled={disabled}
        id={id}
        onCheckedChange={(value) => onCheckedChange(value === true)}
      />
      <div className="grid min-w-0 gap-0.5">
        <label className="text-sm font-medium [overflow-wrap:anywhere]" htmlFor={id}>
          {t`Also close open relays`}
        </label>
        <p className="text-meta text-muted-foreground [overflow-wrap:anywhere]" id={`${id}-hint`}>
          {plural(endpoints, {
            one: 'Stops the relay services on your site and this computer. Running jobs keep running.',
            other:
              'Stops the relay services on your # sites and this computer. Running jobs keep running.',
          })}
        </p>
      </div>
    </div>
  );
}

function QuitButtonLabel({ closing }: { closing: boolean }) {
  if (!closing) return t`Quit ${ph({ product: vocab.product })}`;
  return (
    <>
      <Spinner aria-hidden="true" role="presentation" />
      {t`Closing relays…`}
    </>
  );
}

/** Whether a key goes to a tab row, which takes Alt+Left and Alt+Right for its own tabs. */
function inTabRow(event: KeyboardEvent): boolean {
  const target = event.target instanceof Element ? event.target : null;
  return Boolean(target?.closest('[role=tablist], [data-slot=workbench-keeper]'));
}

/**
 * A bare Alt press opens the ☰ menu, as Alt opens a window's menu bar; any other
 * key or click while Alt is down (Alt+Space, Alt+Left) leaves it closed.
 */
function useAltOpensAppMenu(enabled: boolean) {
  useEffect(() => {
    if (!enabled) return;
    let armed = false;
    const keydown = (event: KeyboardEvent) => {
      armed =
        event.key === 'Alt' && !event.repeat && !event.ctrlKey && !event.shiftKey && !event.metaKey;
    };
    const keyup = (event: KeyboardEvent) => {
      if (event.key !== 'Alt') return;
      const open = armed;
      armed = false;
      if (!open) return;
      event.preventDefault();
      requestAppMenu();
    };
    const cancel = () => {
      armed = false;
    };
    window.addEventListener('keydown', keydown, true);
    window.addEventListener('keyup', keyup, true);
    window.addEventListener('pointerdown', cancel, true);
    window.addEventListener('blur', cancel);
    return () => {
      window.removeEventListener('keydown', keydown, true);
      window.removeEventListener('keyup', keyup, true);
      window.removeEventListener('pointerdown', cancel, true);
      window.removeEventListener('blur', cancel);
    };
  }, [enabled]);
}

/**
 * The desktop window's lifecycle, wherever its bands are drawn: the close and
 * quit prompts, the native close and quit requests, and the keys and menu
 * actions that belong to the window rather than a page.
 */
export function DesktopWindowLifecycle() {
  const [closePromptOpen, setClosePromptOpen] = useState(false);
  const [runningAtQuit, setRunningAtQuit] = useState(0);
  const quitRelays = useQuitRelays(closePromptOpen || runningAtQuit > 0);
  const { product } = vocab;
  const [macOS] = useState(isMacOS);
  const [windows] = useState(isWindows);
  const desktopZoom = useDesktopZoom();
  const queryClient = useQueryClient();

  useClosePromptRequests(useCallback(() => setClosePromptOpen(true), []));

  // macOS quits like a Mac app: at once, unless a conversation is still
  // running, in which case it asks first.
  const quitOrConfirm = useCallback((running: number) => {
    if (running > 0) setRunningAtQuit(running);
    else void runWindowAction('quit');
  }, []);

  // macOS Cmd-Q and the app or menu bar Quit arrive from the native side,
  // which brings the window forward when a confirmation is needed.
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void listenForQuitRequested((seq) => {
      const running = countRunningSessions(queryClient);
      void ackQuitPromptShown(seq, running > 0).finally(() => quitOrConfirm(running));
    }).then(
      (dispose) => {
        if (disposed) dispose();
        else unlisten = dispose;
      },
      () => undefined,
    );
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [queryClient, quitOrConfirm]);

  // Windows and Linux: native close (Alt+F4) opens the same prompt as the
  // window's close button. Each request is acknowledged with its own seq, so
  // a fast repeat correlates with the right request; the native side hides
  // the window itself when a request goes unacknowledged for 500ms.
  useEffect(() => {
    let disposed = false;
    let unlistenRequested: (() => void) | undefined;
    let unlistenFallbackHidden: (() => void) | undefined;
    void listenForCloseRequested((seq) => {
      setClosePromptOpen(true);
      void ackClosePromptShown(seq);
    }).then(
      (dispose) => {
        if (disposed) dispose();
        else unlistenRequested = dispose;
      },
      () => undefined,
    );
    // The native side hid the window because a request went unanswered (an
    // unloaded WebView): clear the prompt so a later Show doesn't resurface it.
    void listenForCloseFallbackHidden(() => setClosePromptOpen(false)).then(
      (dispose) => {
        if (disposed) dispose();
        else unlistenFallbackHidden = dispose;
      },
      () => undefined,
    );
    return () => {
      disposed = true;
      unlistenRequested?.();
      unlistenFallbackHidden?.();
    };
  }, []);

  // WKWebView offers a key to the page before the native menu, and these
  // handlers prevent the default, so a macOS accelerator never runs twice.
  // Settings (Ctrl+,) is bound in App for web and desktop alike.
  useShortcut('new-conversation', () => dispatchMenuAction('new-session'));
  useShortcut('fullscreen', () => void runWindowAction('toggleFullscreen'));
  useShortcut('reload', () => window.location.reload());
  useShortcut('close-window', requestClosePrompt);
  useShortcut('go-back', () => window.history.back(), { when: (event) => !inTabRow(event) });
  useShortcut('go-forward', () => window.history.forward(), { when: (event) => !inTabRow(event) });
  useMenuAction('reload', () => window.location.reload());
  useMenuAction('zoom-in', desktopZoom.zoomIn);
  useMenuAction('zoom-out', desktopZoom.zoomOut);
  useMenuAction('zoom-reset', desktopZoom.resetZoom);
  useMenuAction('go-back', () => window.history.back());
  useMenuAction('go-forward', () => window.history.forward());
  useAltOpensAppMenu(inTauri() && drawsWindowControls());

  if (!inTauri()) return null;
  return (
    <>
      <AlertDialog
        onOpenChange={(open) => !quitRelays.closing && setClosePromptOpen(open)}
        open={closePromptOpen}
      >
        <AlertDialogContent
          onBackdropClick={() => !quitRelays.closing && setClosePromptOpen(false)}
          onEscapeKeyDown={(event) => {
            if (quitRelays.closing) event.preventDefault();
            else setClosePromptOpen(false);
          }}
        >
          <AlertDialogCancel
            aria-label={t`Dismiss close prompt`}
            className="absolute right-2 top-2 text-muted-foreground"
            disabled={quitRelays.closing}
            size="icon-sm"
            variant="ghost"
          >
            <CloseIcon aria-hidden="true" className="size-4" />
          </AlertDialogCancel>
          <AlertDialogHeader>
            <AlertDialogTitle>{t`Keep ${product} running?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {macOS
                ? t`Keep ${product} available in the menu bar, or quit and stop its local services. Ongoing work can continue only while ${product} is running.`
                : windows
                  ? t`Keep ${product} available in the system tray (hidden icons), or quit and stop its local services. Ongoing work can continue only while ${product} is running.`
                  : t`Keep ${product} available in the system tray, if your desktop shows one, or quit and stop its local services. Ongoing work can continue only while ${product} is running. Opening ${product} again brings this window back.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {quitRelays.endpoints > 0 ? (
            <QuitRelaysOption
              checked={quitRelays.closeRelays}
              disabled={quitRelays.closing}
              endpoints={quitRelays.endpoints}
              onCheckedChange={quitRelays.setCloseRelays}
            />
          ) : null}
          <AlertDialogFooter className="sm:flex-wrap">
            <AlertDialogCancel
              disabled={quitRelays.closing}
              onClick={() => void runWindowAction('hide')}
            >
              {t`Keep running`}
            </AlertDialogCancel>
            <AlertDialogAction
              aria-busy={quitRelays.closing || undefined}
              disabled={quitRelays.closing}
              onClick={(event) => {
                if (quitRelays.endpoints > 0 && quitRelays.closeRelays) event.preventDefault();
                quitRelays.quit();
              }}
              variant="destructive"
            >
              <QuitButtonLabel closing={quitRelays.closing} />
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog
        onOpenChange={(open) => !open && !quitRelays.closing && setRunningAtQuit(0)}
        open={runningAtQuit > 0}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t`Quit ${ph({ product: vocab.product })}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {plural(runningAtQuit, {
                one: `# conversation is still running. Quitting stops it and ${product}'s local services.`,
                other: `# conversations are still running. Quitting stops them and ${product}'s local services.`,
              })}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {quitRelays.endpoints > 0 ? (
            <QuitRelaysOption
              checked={quitRelays.closeRelays}
              disabled={quitRelays.closing}
              endpoints={quitRelays.endpoints}
              onCheckedChange={quitRelays.setCloseRelays}
            />
          ) : null}
          <AlertDialogFooter className="sm:flex-wrap">
            <AlertDialogCancel disabled={quitRelays.closing}>{t`Cancel`}</AlertDialogCancel>
            <AlertDialogAction
              aria-busy={quitRelays.closing || undefined}
              disabled={quitRelays.closing}
              onClick={(event) => {
                if (quitRelays.endpoints > 0 && quitRelays.closeRelays) event.preventDefault();
                quitRelays.quit();
              }}
              variant="destructive"
            >
              <QuitButtonLabel closing={quitRelays.closing} />
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
