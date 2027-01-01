import { ViewProtocolError, type ViewOpening } from '@clio/core/v3';
import {
  ListenError,
  messageBoxOf,
  ViewListening,
  type ListenFailure,
} from '@/lib/voice/view-listening';
import type { PageRequests } from '../view-bridge';

/** What the page's author reads when it did not listen. The message box tells the person. */
const FAILURES: Record<ListenFailure, string> = {
  // i18n-ignore: errors for the page's author, in English like the protocol
  unavailable: 'The message box of this conversation is not on screen.',
  // i18n-ignore: errors for the page's author, in English like the protocol
  busy: 'CLIO is listening already.',
  // i18n-ignore: errors for the page's author, in English like the protocol
  not_ready: 'Dictation could not start. The message box says why, and has its set-up.',
};

/**
 * `clio/listen`: CLIO's own dictation, in the message box of the view's conversation. Before a
 * new conversation's first message that is the box that makes it: what is said is sent as it.
 */
export function listenFor(
  { session_id: sessionId, workspace_id: workspaceId }: ViewOpening,
  around: {
    /** Show, above the page, that CLIO listens. */
    listening: (listening: boolean) => void;
    /** The page may send what was heard, and the person has not turned that off. */
    maySend: () => boolean;
    /** Show the message box, which the view may cover. */
    reveal: () => void;
  },
): PageRequests['clio/listen'] {
  let running: ViewListening | undefined;
  return async ({ action, untilPause }, { signal }) => {
    if (action !== 'start') {
      running?.[action]();
      return { outcome: null };
    }
    let listening: ViewListening;
    try {
      listening = await ViewListening.start(messageBoxOf(workspaceId, sessionId));
    } catch (error) {
      if (!(error instanceof ListenError)) throw error;
      if (error.reason === 'not_ready') around.reveal();
      throw new ViewProtocolError('unavailable', FAILURES[error.reason]);
    }
    running = listening;
    around.listening(true);
    const stop = () => listening.discard();
    signal.addEventListener('abort', stop, { once: true });
    if (signal.aborted) stop();
    try {
      return { outcome: await listening.outcome(untilPause, around.maySend) };
    } finally {
      signal.removeEventListener('abort', stop);
      running = undefined;
      around.listening(false);
    }
  };
}
