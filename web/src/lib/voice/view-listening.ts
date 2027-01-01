import type { ListenOutcome } from '@clio/core/v3';
import { voiceDictationController, type DictationSnapshot } from './session';

/**
 * CLIO's own dictation, started by a plugin's view for the person: the message box of the view's
 * conversation listens as if they had pressed its microphone, so the words go there and what is
 * said about it is the same. The view has neither the microphone nor the words.
 */

/**
 * Which message box a view talks to: its conversation's, or before the first message the one of
 * the new conversation in its workspace, where what is said becomes that message.
 */
export const messageBoxOf = (workspaceId: string, sessionId?: string | null): string =>
  sessionId || `new:${workspaceId}`;

/** The dictation of one message box, offered to the views of its conversation. */
export interface ComposerDictation {
  /** The message box, as {@link messageBoxOf} names it. */
  messageBox: string;
  /** Whose dictation it is, as {@link DictationSnapshot.ownerKey} has it. */
  ownerKey: string;
  /** `false`: it could not start, and the message box says why. */
  start: () => Promise<boolean>;
  /** Send the message box as the person's Enter does. `false`: it cannot be sent now. */
  send: () => Promise<boolean>;
}

const offered = new Map<string, ComposerDictation>();

export function offerDictation(dictation: ComposerDictation): () => void {
  offered.set(dictation.messageBox, dictation);
  return () => {
    if (offered.get(dictation.messageBox) === dictation) offered.delete(dictation.messageBox);
  };
}

/** Without a new word for this long, the person has stopped talking. Unit: ms. */
const PAUSE_MS = 1_800;
/** How often that is looked at. Unit: ms. */
const LOOK_MS = 200;

/** What was heard so far, to tell a new word from a level that moved. */
const heardIn = ({ settledAnnouncement, unsettledRange }: DictationSnapshot): string =>
  `${settledAnnouncement} ${unsettledRange?.start ?? ''} ${unsettledRange?.end ?? ''}`;

export type ListenFailure = 'unavailable' | 'busy' | 'not_ready';

/** Why it did not listen. The message box says what the person can do. */
export class ListenError extends Error {
  constructor(readonly reason: ListenFailure) {
    super(reason);
  }
}

/** One time of listening for a view. */
export class ViewListening {
  private constructor(private readonly dictation: ComposerDictation) {}

  /**
   * Listen in `messageBox`.
   *
   * @throws {@link ListenError} when there is no message box, it listens already, or dictation is
   *   not set up.
   */
  static async start(messageBox: string): Promise<ViewListening> {
    const dictation = offered.get(messageBox);
    if (!dictation) throw new ListenError('unavailable');
    if (voiceDictationController.getSnapshot().phase !== 'idle') throw new ListenError('busy');
    if (!(await dictation.start())) throw new ListenError('not_ready');
    return new ViewListening(dictation);
  }

  /** Once it is over, whoever ended it. `send` is asked then, not before. */
  async outcome(untilPause: boolean, send: () => boolean): Promise<ListenOutcome> {
    const { settledAnnouncement, problem } = await this.over(untilPause);
    if (!settledAnnouncement) return problem?.code === 'nothing_heard' ? 'nothing' : 'discarded';
    return send() && (await this.dictation.send()) ? 'sent' : 'drafted';
  }

  finish(): void {
    if (this.mine(voiceDictationController.getSnapshot())) void voiceDictationController.finish();
  }

  discard(): void {
    if (this.mine(voiceDictationController.getSnapshot())) void voiceDictationController.discard();
  }

  private mine({ ownerKey }: DictationSnapshot): boolean {
    return ownerKey === this.dictation.ownerKey;
  }

  private over(untilPause: boolean): Promise<DictationSnapshot> {
    return new Promise((done) => {
      let heard = heardIn(voiceDictationController.getSnapshot());
      const silent = heard;
      let at = performance.now();
      const timer = window.setInterval(() => {
        if (untilPause && heard !== silent && performance.now() - at > PAUSE_MS) this.finish();
      }, LOOK_MS);
      const stop = voiceDictationController.subscribe(() => {
        const now = voiceDictationController.getSnapshot();
        if (!this.mine(now)) {
          stop();
          window.clearInterval(timer);
          done(now);
          return;
        }
        const words = heardIn(now);
        if (words === heard) return;
        heard = words;
        at = performance.now();
      });
    });
  }
}
