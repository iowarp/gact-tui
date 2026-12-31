import type { Message as DomainMessage, MessageBlock } from '@clio/core/v3';
import { CopyIcon } from 'lucide-react';
import { useState } from 'react';
import { Dialog } from '@clio/view-kit/react/dialog';
import { TooltipProvider } from '@clio/view-kit/react/tooltip';
import { copyText } from '@clio/view-kit/react/clipboard';
import { InfoIcon } from '@clio/view-kit/react/icon-vocabulary';
import { formatClockTime, formatDateTime } from '@clio/view-kit/react/locale-format';
import { FlowPayloadSection } from './flow-payload-section';
import { parseDelegatedInput } from './flow-run-presentation';
import { isParentDelegation } from './parent-delegation';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { ResultDialogContent } from './result-dialog-content';
import { t } from '@lingui/core/macro';

type DelegationBlock = Extract<MessageBlock, { type: 'injection' }>;

/**
 * Delegated Input shown at the top of a subagent transcript in the same
 * readable payload style as Flow Input, Step Input, Step Output and Flow result.
 */
export function ParentDelegationMessage({ message }: { message: DomainMessage }) {
  return message.blocks
    .filter(isParentDelegation)
    .map((block) => (
      <ParentAssignment key={block.id} block={block} createdAt={message.created_at} />
    ));
}

function ParentAssignment({ block, createdAt }: { block: DelegationBlock; createdAt: string }) {
  const [detailsOpen, setDetailsOpen] = useState(false);
  const parsed = parseDelegatedInput(block.text);
  return (
    <div className="group/prompt flex w-full min-w-0 flex-col gap-1" data-slot="parent-delegation">
      <FlowPayloadSection
        dialogTitle={t`Delegated input`}
        label={t`Input`}
        previewLines={4}
        raw={parsed.raw}
        text={parsed.text}
      />
      <Dialog open={detailsOpen} onOpenChange={setDetailsOpen}>
        <div
          className="flex h-6 max-w-full items-center justify-end gap-3 whitespace-nowrap text-label text-muted-foreground"
          data-slot="parent-delegation-actions"
        >
          <div className="flex items-center gap-3 sm:pointer-events-none sm:opacity-0 sm:group-focus-within/prompt:pointer-events-auto sm:group-focus-within/prompt:opacity-100 sm:group-hover/prompt:pointer-events-auto sm:group-hover/prompt:opacity-100">
            <time dateTime={createdAt} data-hint={formatDateTime(createdAt)}>
              {formatClockTime(createdAt)}
            </time>
            <TooltipProvider>
              <div className="flex items-center">
                <IconButton
                  icon={<CopyIcon aria-hidden="true" />}
                  label={t`Copy delegated input`}
                  onClick={() => void copyText(parsed.text)}
                  size="sm"
                  type="button"
                />
                <IconButton
                  icon={<InfoIcon aria-hidden="true" />}
                  label={t`Technical details for delegated input`}
                  onClick={() => setDetailsOpen(true)}
                  size="sm"
                  type="button"
                />
              </div>
            </TooltipProvider>
          </div>
        </div>
        <ResultDialogContent
          icon={<InfoIcon />}
          title={t`Delegated input: Technical details`}
          description={t`The parent's original assignment envelope.`}
        >
          <pre className="min-h-0 overflow-auto whitespace-pre-wrap rounded-md bg-muted p-4 text-sm leading-6 [overflow-wrap:anywhere]">
            {block.text}
          </pre>
        </ResultDialogContent>
      </Dialog>
    </div>
  );
}
