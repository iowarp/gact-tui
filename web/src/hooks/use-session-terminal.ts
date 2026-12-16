import { useEffect, useRef, useState, type RefObject } from 'react';
import type { CodeTerminalErrorReason, CodeTerminalInfo } from '@clio/core/v3';
import { openSessionTerminal } from '@/lib/session-terminal-wire';
import { STREAM_RECONNECT_BASE_MS } from '@/lib/runtime-limits';
import { nextReconnectDelay } from '@/lib/streaming/reconnect';
import { copyText } from '@/lib/clipboard';
import { toast } from 'sonner';
import { createXterm, loadXterm, observeTerminalResize } from '@/tauri/workspace-terminal';
import type { ITheme, Terminal } from '@xterm/xterm';
import { isDarkTheme, readThemeColor as pick, useThemeKey } from '@/theme/runtime';
import { useConnectionSettings } from '@/providers/connection-provider';
import { t } from '@lingui/core/macro';

export type SessionTerminalState =
  | { kind: 'connecting'; disconnectCode?: number }
  /** `notice` is a refused message on a shell that still runs, such as blocked input. */
  | { kind: 'ready'; info: CodeTerminalInfo; notice?: { reason: string; message: string } }
  | { kind: 'exited'; info?: CodeTerminalInfo; exitCode: number | null }
  | { kind: 'failed'; reason: string; message: string };

/** Errors after which the shell still runs and takes the next input. */
const RECOVERABLE: ReadonlySet<CodeTerminalErrorReason> = new Set([
  'terminal_input_blocked',
  'terminal_bad_message',
]);

function refusalMessage(code: number): string {
  const messages: Record<number, string> = {
    4401: t`The service needs a valid access token for the terminal.`,
    4403: t`The service does not accept terminal connections from this page's origin.`,
    4404: t`This session no longer exists.`,
    4409: t`This session has no folder to open a shell in.`,
    4500: t`The shell could not start.`,
  };
  return messages[code] ?? t`The terminal connection closed.`;
}

/** The shell reads as part of the pane around it, in the light theme and the dark one. */
function sessionTerminalTheme(): ITheme {
  const dark = isDarkTheme();
  const ink = pick('foreground');
  const ansi = {
    black: pick(dark ? 'muted' : 'foreground'),
    red: pick('destructive-text'),
    green: pick('success'),
    yellow: pick('warning'),
    blue: pick('link'),
    magenta: pick('category-7'),
    cyan: pick('category-8'),
    white: pick(dark ? 'foreground' : 'muted-foreground'),
  };
  return {
    background: pick('card'),
    foreground: ink,
    cursor: ink,
    cursorAccent: pick('card'),
    selectionBackground: pick('accent'),
    selectionForeground: pick('accent-foreground'),
    ...ansi,
    brightBlack: pick('muted-foreground'),
    brightRed: ansi.red,
    brightGreen: ansi.green,
    brightYellow: ansi.yellow,
    brightBlue: ansi.blue,
    brightMagenta: ansi.magenta,
    brightCyan: ansi.cyan,
    brightWhite: ink,
  };
}

/** Attach a session's shell to `container`; a new `generation` reconnects, which opens a new shell after an exit. */
export function useSessionTerminal(
  sessionId: string,
  container: RefObject<HTMLDivElement | null>,
  generation: number,
): SessionTerminalState {
  const { settings } = useConnectionSettings();
  // Each connection's state is keyed by what opened it, so a new connection reads as connecting.
  const key = `${settings.endpoint}\n${sessionId}\n${generation}`;
  const [current, setCurrent] = useState<{ key: string; state: SessionTerminalState }>();
  const themeKey = useThemeKey();
  const termRef = useRef<Terminal | null>(null);

  useEffect(() => {
    if (termRef.current) termRef.current.options.theme = sessionTerminalTheme();
  }, [themeKey]);

  useEffect(() => {
    const node = container.current;
    if (!node) return;
    let disposed = false;
    let cleanup = () => {};
    const setState = (state: SessionTerminalState) => setCurrent({ key, state });
    loadXterm()
      .then((xterm) => {
        if (disposed) return;
        const { term, fit } = createXterm(xterm, {
          disableStdin: true,
          theme: sessionTerminalTheme(),
        });
        termRef.current = term;
        term.open(node);
        fit.fit();
        term.attachCustomKeyEventHandler((event) => {
          const copy = event.key.toLowerCase() === 'c' && (event.ctrlKey || event.metaKey);
          if (!copy || event.altKey || event.type !== 'keydown' || !term.hasSelection())
            return true;
          event.preventDefault();
          void copyText(term.getSelection()).catch((error: unknown) =>
            toast.error(t`Could not copy the selection.`, { description: String(error) }),
          );
          return false;
        });
        let info: CodeTerminalInfo | undefined;
        let settled = false;
        let retry: number | undefined;
        let delay = STREAM_RECONNECT_BASE_MS;
        const connect = (): ReturnType<typeof openSessionTerminal> =>
          openSessionTerminal(
            settings.endpoint,
            settings.token,
            sessionId,
            { cols: term.cols, rows: term.rows },
            {
              onOutput: (bytes) => {
                if (!disposed) term.write(bytes);
              },
              onMessage: (message) => {
                if (disposed) return;
                if (message.type === 'ready') {
                  // The server replays a surviving shell. Keep the old screen only when
                  // this is a different shell and it cannot replay the previous one.
                  if (info?.started_at === message.started_at && info.pid === message.pid)
                    term.reset();
                  else if (info) term.writeln(`\r\n${t`Reconnected to a new shell.`}`);
                  info = message;
                  delay = STREAM_RECONNECT_BASE_MS;
                  term.options.disableStdin = false;
                  if (term.cols !== info.cols || term.rows !== info.rows)
                    connection.send({ type: 'resize', cols: term.cols, rows: term.rows });
                  setState({ kind: 'ready', info });
                  term.focus();
                } else if (message.type === 'exit') {
                  settled = true;
                  term.options.disableStdin = true;
                  setState({ kind: 'exited', info, exitCode: message.exit_code });
                } else if (info && !settled && RECOVERABLE.has(message.reason)) {
                  const notice = { reason: message.reason, message: message.message ?? '' };
                  setState({ kind: 'ready', info, notice });
                } else {
                  settled = true;
                  term.options.disableStdin = true;
                  setState({
                    kind: 'failed',
                    reason: message.reason,
                    message: message.message ?? refusalMessage(4500),
                  });
                }
              },
              onClose: (code, reason) => {
                if (disposed || settled) return;
                term.options.disableStdin = true;
                if (info && [1001, 1006, 1012, 1013].includes(code)) {
                  setState({ kind: 'connecting', disconnectCode: code });
                  retry = window.setTimeout(() => {
                    connection = connect();
                  }, delay);
                  delay = nextReconnectDelay(delay);
                  return;
                }
                setState({
                  kind: 'failed',
                  reason: reason || `close_${code}`,
                  message: refusalMessage(code),
                });
              },
            },
          );
        let connection = connect();
        term.onData((data) => connection.send({ type: 'input', data }));
        term.onResize(({ cols, rows }) => connection.send({ type: 'resize', cols, rows }));
        const stopObserving = observeTerminalResize(node, () => fit.fit());
        cleanup = () => {
          window.clearTimeout(retry);
          stopObserving();
          connection.close();
          termRef.current = null;
          term.dispose();
        };
      })
      .catch((err: unknown) => {
        if (!disposed)
          setState({
            kind: 'failed',
            reason: 'terminal_unavailable',
            message: err instanceof Error ? err.message : t`Could not load the terminal.`,
          });
      });
    return () => {
      disposed = true;
      cleanup();
    };
  }, [container, key, sessionId, settings.endpoint, settings.token]);

  return current?.key === key ? current.state : { kind: 'connecting' };
}
