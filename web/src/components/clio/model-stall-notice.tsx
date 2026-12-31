import { t } from '@lingui/core/macro';
import { TriangleAlertIcon } from 'lucide-react';
import { type NoticeBlock, readStall, stallEnded, stallSentence } from './model-stall';
import { StateView } from '@clio/view-kit/react/state-view';
import { TechnicalDetails } from '@clio/view-kit/react/technical-details';

/**
 * A model call that sent nothing: one row for all its tries, updated in place while it
 * is tried again, then counting the tries once they are spent, or saying which try
 * answered. The reply's own failure row below says the reply stopped and offers Retry,
 * so this row only says what the model did. Provider, model id and reasoning effort
 * stay in Technical details. A record without the typed fields (older services) shows
 * its own sentence.
 */
export function ModelStallNotice({ block }: { block: NoticeBlock }) {
  const stall = readStall(block);
  const sentence = stall ? stallSentence(stall) : block.text;
  const state = stall ? (stall.settled ?? (stallEnded(stall) ? 'ended' : 'retrying')) : undefined;
  return (
    <div
      className="my-px min-w-0 max-w-full"
      data-slot="model-stall-notice"
      data-stall-state={state}
    >
      <StateView icon={TriangleAlertIcon} kind="marker" size="row" title={sentence} />
      {block.metadata ? (
        // Aligned under the line's text, past its icon.
        <div className="pb-1 pl-[30px] pr-2 text-menu">
          <TechnicalDetails className="text-caption" title={t`Technical details`}>
            <pre className="mt-1 max-h-48 overflow-auto rounded-md bg-muted p-2 font-mono text-caption whitespace-pre-wrap [overflow-wrap:anywhere]">
              {JSON.stringify({ source: block.source, ...block.metadata }, null, 2)}
            </pre>
          </TechnicalDetails>
        </div>
      ) : null}
    </div>
  );
}
