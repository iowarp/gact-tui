import {
  type ClioRepository,
  type OpenedViewFile,
  type ProposalReview,
  type ViewFileTarget,
  type ViewOpening,
  type ViewParams,
  type ViewParamsInput,
  type ViewRequestId,
  type ViewSaveRequest,
} from '@clio/core/v3';
import { t } from '@lingui/core/macro';
import type { PageCall, PageRequests } from '../view-bridge';
import { asViewFailure } from './failure';

/** Edited files that wait for the person. */
export interface WaitingSave {
  review: ProposalReview;
  /** The person is choosing which version of a changed file to keep. */
  choosing: boolean;
  pending: boolean;
  /** Why the last try did not save it. It can be tried again. */
  failure: string;
}

export type KeepOnConflict = NonNullable<ViewSaveRequest['keep']>;

/** Whether a file is another than the page edited, which the person has to decide. */
export const isConflict = ({ changes }: ProposalReview): boolean =>
  changes.some((change) => change.changed_since);

const keyOf = (target: ViewFileTarget) => JSON.stringify(target);

interface Waiting {
  request: ViewRequestId;
  targets: ViewFileTarget[];
  save: WaitingSave;
}

/**
 * `clio/file/propose`: a page offers edited files, and the person's click saves them or not. One
 * waits at a time, and a newer one takes its place. It keeps which version of each file the page
 * read last, since that is the one it edited.
 */
export class ViewProposals {
  private readonly read = new Map<string, string>();
  private waiting: Waiting | undefined;
  /** One after another, so that the last one offered is the one that waits. */
  private last: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly repository: ClioRepository,
    private readonly opening: ViewOpening,
    private readonly show: (save: WaitingSave | undefined) => void,
    private readonly tell: (outcome: ViewParamsInput<'clio/file/proposal'>) => void,
    /**
     * The person saved these; `opened` is what the open file is now. A message is what they
     * should know all the same.
     */
    private readonly saved: (names: string[], message: string, opened?: OpenedViewFile) => void,
    /** The page saved this by itself. */
    private readonly written: (file: OpenedViewFile, message: string) => void,
  ) {
    if (opening.file) this.wasRead({ kind: 'open' }, opening.file.version);
    for (const { name, version } of opening.companions)
      this.wasRead({ kind: 'companion', name }, version);
  }

  /** The page has read this version of a file: what it edits next is that. */
  wasRead(target: ViewFileTarget, version: string): void {
    this.read.set(keyOf(target), version);
  }

  readonly answer: PageRequests['clio/file/propose'] = (asked, call) => {
    const answer = this.last.then(() => this.propose(asked, call));
    this.last = answer.catch(() => undefined);
    return answer;
  };

  private async propose(
    { files, summary }: ViewParams<'clio/file/propose'>,
    { id, signal }: PageCall,
  ): Promise<{ proposal: string }> {
    const request = {
      summary,
      files: files.map(({ target, bytes, version }) => ({
        target,
        size: bytes.byteLength,
        version: version ?? this.read.get(keyOf(target)) ?? null,
      })),
    };
    const review = await this.repository
      .proposeViewFiles(
        this.opening,
        request,
        files.map((file) => file.bytes),
        signal,
      )
      .catch((error: unknown) => {
        throw asViewFailure(error);
      });
    if (signal.aborted) {
      await this.repository.dropViewProposal(this.opening, review.proposal).catch(() => undefined);
      signal.throwIfAborted();
    }
    if (this.waiting) this.end('discarded', t`Newer changes took its place.`);
    this.waiting = {
      request: id,
      targets: files.map((file) => file.target),
      save: { review, choosing: false, pending: false, failure: '' },
    };
    this.show(this.waiting.save);
    // After the answer, which is how the page learns the proposal's name.
    if (isConflict(review)) window.setTimeout(() => this.tellConflict(review), 0);
    return { proposal: review.proposal };
  }

  /**
   * `clio/file/save`: the page writes the person's edits itself, on the version it read. What it
   * offered of the file before is in them.
   */
  readonly saveNow: PageRequests['clio/file/save'] = async (asked, { signal }) => {
    try {
      const { file, message } = await this.repository.saveViewFile(this.opening, asked, signal);
      this.wasRead(asked.target, file.version);
      this.written(file, message);
      const { media_type: mimeType, name, size, version } = file;
      return { file: { name, mimeType, size, version } };
    } catch (error) {
      throw asViewFailure(error);
    }
  };

  /** The page withdraws what it offered. It knows, so it is not told. */
  withdraw(request: ViewRequestId): void {
    if (this.waiting?.request !== request) return;
    void this.drop(this.waiting);
  }

  /** The page is gone: nothing it offered can be told to it any more. */
  clear(): void {
    this.last = Promise.resolve();
    if (this.waiting) void this.drop(this.waiting);
  }

  /** The person opens or closes the choice between two versions. */
  readonly choose = (choosing: boolean): void => this.change({ choosing });

  /** The person does not save, or keeps the file as it is. */
  readonly discard = (): void => {
    const { waiting } = this;
    if (!waiting) return;
    this.end('discarded', '');
    void this.drop(waiting);
  };

  /** The person saves; with a conflict, saying which version to keep. */
  readonly save = async (keep?: KeepOnConflict): Promise<void> => {
    const { waiting } = this;
    if (!waiting || waiting.save.pending) return;
    const { review } = waiting.save;
    this.change({ pending: true, failure: '' });
    try {
      const { state, files, conflict, message } = await this.repository.saveViewProposal(
        this.opening,
        review.proposal,
        { review: review.review, keep: keep ?? null },
      );
      if (this.waiting !== waiting) return;
      if (state === 'conflict') {
        this.change({ review: conflict, pending: false, choosing: isConflict(conflict) });
        if (isConflict(conflict)) this.tellConflict(conflict);
        return;
      }
      waiting.targets.forEach((target, index) => {
        const file = files[index];
        // One kept beside the file is another file: the open one is still as it was.
        if (file && file.name === review.changes[index]?.name) this.wasRead(target, file.version);
      });
      this.end(
        'saved',
        message,
        files.map(({ name, media_type, size, version }) => ({
          name,
          mimeType: media_type,
          size,
          version,
        })),
      );
      this.saved(
        files.map((file) => file.name),
        message,
        files[waiting.targets.findIndex((target) => target.kind === 'open')],
      );
    } catch (error) {
      if (this.waiting !== waiting) return;
      const { message, reason } = asViewFailure(error);
      // The service has it no more, so that there is nothing to try again.
      if (reason === 'not_found' || reason === 'view_closed') this.end('failed', message);
      else this.change({ pending: false, failure: message });
    }
  };

  private change(changes: Partial<WaitingSave>): void {
    if (!this.waiting) return;
    this.waiting.save = { ...this.waiting.save, ...changes };
    this.show(this.waiting.save);
  }

  private tellConflict({ proposal }: ProposalReview): void {
    if (this.waiting?.save.review.proposal === proposal) this.tell({ proposal, state: 'conflict' });
  }

  private end(
    state: 'saved' | 'discarded' | 'failed',
    message: string,
    files: ViewParamsInput<'clio/file/proposal'>['files'] = [],
  ): void {
    if (!this.waiting) return;
    const { proposal } = this.waiting.save.review;
    this.waiting = undefined;
    this.show(undefined);
    this.tell({ proposal, state, files, message });
  }

  private async drop(waiting: Waiting): Promise<void> {
    if (this.waiting === waiting) {
      this.waiting = undefined;
      this.show(undefined);
    }
    try {
      await this.repository.dropViewProposal(this.opening, waiting.save.review.proposal);
    } catch {
      // It goes with the view, or with the next proposal.
    }
  }
}
