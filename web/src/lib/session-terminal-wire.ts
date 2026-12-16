/**
 * The session terminal's `clio.terminal.v1` socket, as the service's
 * `/v1/sessions/{sid}/terminal/stream` route speaks it: a `ready` message with the
 * terminal's description, the scrollback and live output as binary frames, `exit` when the
 * shell ends and `error` for a refused message. The client sends `input` and `resize`.
 */
import type {
  CodeTerminalClientMessage,
  CodeTerminalProtocol,
  CodeTerminalServerMessage,
} from '@clio/core/v3';

export const SESSION_TERMINAL_PROTOCOL: CodeTerminalProtocol = 'clio.terminal.v1';

export interface SessionTerminalHandlers {
  onOutput: (bytes: Uint8Array) => void;
  onMessage: (message: CodeTerminalServerMessage) => void;
  /** The socket closed: the service's close code and its reason (`code_session_not_found`). */
  onClose: (code: number, reason: string) => void;
}

function base64Url(value: string): string {
  let binary = '';
  for (const byte of new TextEncoder().encode(value)) binary += String.fromCharCode(byte);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/u, '');
}

export function sessionTerminalSocketTarget(
  endpoint: string,
  token: string | undefined,
  sessionId: string,
  size: { cols: number; rows: number },
): { url: URL; protocols: string[] } {
  const url = new URL(endpoint.endsWith('/') ? endpoint : `${endpoint}/`);
  url.protocol = url.protocol === 'https:' ? 'wss:' : 'ws:';
  url.pathname = `/v1/sessions/${encodeURIComponent(sessionId)}/terminal/stream`;
  url.search = new URLSearchParams({ cols: String(size.cols), rows: String(size.rows) }).toString();
  // Browsers cannot set Authorization on a WebSocket, so the bearer rides as a subprotocol.
  const protocols: string[] = [SESSION_TERMINAL_PROTOCOL];
  if (token) protocols.push(`clio-bearer.${base64Url(token)}`);
  return { url, protocols };
}

function parseMessage(text: string): CodeTerminalServerMessage | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  const type = (value as { type?: unknown } | null)?.type;
  return type === 'ready' || type === 'exit' || type === 'error'
    ? (value as CodeTerminalServerMessage)
    : null;
}

export function openSessionTerminal(
  endpoint: string,
  token: string | undefined,
  sessionId: string,
  size: { cols: number; rows: number },
  handlers: SessionTerminalHandlers,
): { send: (message: CodeTerminalClientMessage) => void; close: () => void } {
  const { url, protocols } = sessionTerminalSocketTarget(endpoint, token, sessionId, size);
  const socket = new WebSocket(url, protocols);
  socket.binaryType = 'arraybuffer';
  socket.addEventListener('message', (event: MessageEvent<ArrayBuffer | string>) => {
    if (typeof event.data !== 'string') {
      handlers.onOutput(new Uint8Array(event.data));
      return;
    }
    const message = parseMessage(event.data);
    handlers.onMessage(
      message ?? { type: 'error', reason: 'terminal_bad_message', message: event.data },
    );
  });
  socket.addEventListener('close', (event) => handlers.onClose(event.code, event.reason));
  return {
    send: (message) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
    },
    close: () => socket.close(),
  };
}
