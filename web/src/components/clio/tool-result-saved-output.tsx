import { useContext } from 'react';
import { FileTextIcon } from 'lucide-react';
import type { ToolPresentationBlock } from '@clio/core/v3';
import { Button } from '@clio/view-kit/react/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@clio/view-kit/react/tooltip';
import { PresentationNavigation } from './presentation-navigation';
import { t } from '@lingui/core/macro';

/**
 * Saved-file metadata and its open action, attached to the single output section.
 * Excerpts belong to that section's shared preview, not another result segment.
 */
export function SavedTerminalOutput({ block }: { block: ToolPresentationBlock }) {
  const navigation = useContext(PresentationNavigation);
  const uri = block.uri ?? '';
  const onOpenFile = navigation?.onOpenFile;
  const normalizedStatus = block.status?.trim().toLowerCase();
  const isFailed =
    block.severity === 'error' ||
    normalizedStatus === 'failed' ||
    normalizedStatus === 'error';
  const hasSavedFile = Boolean(uri.trim()) && !isFailed;
  const canOpen = Boolean(hasSavedFile && onOpenFile);
  const action =
    block.action_label && hasSavedFile ? (
      <Button
        className="shrink-0 text-terminal-foreground/80 hover:bg-terminal-border hover:text-terminal-foreground disabled:opacity-60"
        disabled={!canOpen}
        onClick={canOpen ? () => onOpenFile?.(uri) : undefined}
        size="sm"
        data-hint={canOpen ? uri : undefined}
        variant="ghost"
      >
        <FileTextIcon aria-hidden="true" data-icon="inline-start" />
        {block.action_label}
      </Button>
    ) : null;
  return (
    <section
      aria-label={block.label}
      className="border-t border-terminal-border pt-2"
      data-slot="terminal-saved-output"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-3">
        <p className="min-w-0 text-sm text-terminal-foreground/80">{block.label}</p>
        {action && !canOpen ? (
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <span tabIndex={0}>{action}</span>
              </TooltipTrigger>
              <TooltipContent className="max-w-sm text-sm">
                {t`Open this session in its workspace to view the saved file.`}
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        ) : (
          action
        )}
      </div>
    </section>
  );
}
