import type { ReactNode } from 'react';
import { CollapsibleContent } from '@clio/view-kit/react/collapsible';
import { InfoIcon } from '@clio/view-kit/react/icon-vocabulary';
import { ResultDialogContent } from './result-dialog-content';
import { ActivityBody } from './activity-row';
import { cn } from '@clio/view-kit/react/cn';
import { t } from '@lingui/core/macro';

/** Bound an inline readable result (the row's framed body) or a result dialog. */
export function ToolDetailsContent({
  inline,
  title,
  children,
  bounded = true,
  flush = false,
  headerAction,
  description = t`Original tool arguments, result, and diagnostics.`,
}: {
  inline: boolean;
  title: string;
  children: ReactNode;
  /** Terminal command/output sections already bound their own previews. */
  bounded?: boolean;
  /** The body draws its own header bars and edges (a diff or a command). */
  flush?: boolean;
  /** Optional top-right action (e.g. technical details info button) when the body has no top bar of its own. */
  headerAction?: ReactNode;
  /** The dialog subtitle: what the recorded content is. */
  description?: string;
}) {
  return inline ? (
    <CollapsibleContent>
      <ActivityBody
        label={title}
        className={cn(
          flush
            ? 'p-0'
            : 'space-y-3 px-3 py-2.5 [&_[data-slot=terminal]]:-mx-3 [&_[data-slot=terminal]]:rounded-none [&_[data-slot=terminal]]:border-x-0',
          // The row's frame is the only box: a result's own panel sits flush inside it.
          !flush &&
            '[&_[data-slot=tool-human-result]]:ml-0 [&_[data-slot=tool-result-panel]]:rounded-none [&_[data-slot=tool-result-panel]]:border-0 [&_[data-slot=tool-result-panel]]:bg-transparent',
          // Prose keeps a reading measure; code, output and tables use the full width.
          bounded && !flush && '[&_p]:max-w-[72ch]',
        )}
      >
        <div className="contents" data-slot="transcript-tool-details">
          {headerAction ? (
            <div
              className={cn(
                'flex items-center justify-end',
                flush ? 'border-b border-border/60 px-2 py-1' : '-mb-1',
              )}
              data-slot="tool-details-header-action"
            >
              {headerAction}
            </div>
          ) : null}
          {children}
        </div>
      </ActivityBody>
    </CollapsibleContent>
  ) : (
    <ResultDialogContent icon={<InfoIcon />} title={title} description={description}>
      {children}
    </ResultDialogContent>
  );
}
