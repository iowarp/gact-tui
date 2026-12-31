import type { RunState } from '@clio/core/v3';
import { useState } from 'react';
import { clioStatusLabel } from '@clio/view-kit/react/status';
import { plural, t } from '@lingui/core/macro';

const RUN_ANNOUNCEMENTS: Partial<Record<RunState, string>> = {
  running: t`Running`,
  queued: t`Queued, waiting to start`,
  waiting_permission: t`Permission needed`,
  waiting_user: t`Waiting for your answer`,
  completed: t`Finished`,
  failed: t`Run failed`,
  cancelled: t`Stopped`,
};

const queuedCount = (count: number) =>
  plural(count, { one: '# queued message', other: '# queued messages' });

/**
 * Says what changed, politely: the run starting, waiting, failing or ending,
 * and the queue growing or draining. Mounted with the composer so the region
 * exists before its first change; the state it opens on is not announced.
 * The page reports `queued` while a send is in flight; that is not a run state
 * of its own, so a send that fails says nothing here (its toast speaks) and a
 * send that starts a run is announced when the run does.
 */
export function ComposerRunAnnouncer({
  queued,
  sending,
  state,
}: {
  queued: number;
  sending: boolean;
  state: RunState;
}) {
  // Adjusted during render rather than in an effect, so the announcement lands
  // in the same commit as the change it describes.
  // When mounted mid-send (e.g. welcome -> docked on a fresh session's first
  // prompt), `sending && state === 'queued'` is the page's optimistic send
  // state, not a real run. Keep `seen.state` unset so settling back to idle
  // `completed` before SSE reports `running` (or after a failed send) does not
  // falsely announce "Finished".
  const inFlightSend = sending && state === 'queued';
  const [seen, setSeen] = useState<{
    message: string;
    queued: number;
    state: RunState | undefined;
  }>(() => ({ message: '', queued, state: inFlightSend ? undefined : state }));
  const settled = inFlightSend ? seen.state : state;
  if (settled !== seen.state || queued !== seen.queued) {
    const parts: string[] = [];
    if (settled !== undefined && settled !== seen.state) {
      if (!(seen.state === undefined && settled === 'completed')) {
        parts.push(RUN_ANNOUNCEMENTS[settled] ?? clioStatusLabel(settled));
      }
    }
    if (queued > seen.queued)
      parts.push(
        plural(queued, {
          one: 'Message queued. # queued message',
          other: 'Message queued. # queued messages',
        }),
      );
    else if (queued < seen.queued) parts.push(queued ? queuedCount(queued) : t`Queue is empty`);
    setSeen({ message: parts.length ? parts.join('. ') : seen.message, queued, state: settled });
  }
  const { message } = seen;
  return (
    <p aria-atomic="true" aria-live="polite" className="sr-only" data-slot="composer-run-status">
      {message}
    </p>
  );
}
