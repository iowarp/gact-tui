import { ChartLineIcon } from 'lucide-react';
import { useContext, useEffect, useRef, useState } from 'react';
import { Button } from '../react/button.js';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../react/tooltip.js';
import { a2uiHost } from './host.js';
import type { DataZoneReference } from './data-zone-reference.js';
import { SurfaceReferenceContext } from './surface-reference-context.js';
import { referenceSelectedText, surfaceTextSelection } from './surface-text-selection.js';
import { t } from '@lingui/core/macro';

/**
 * "Reference this" (#1533 item 5): attaches a chart/map/table zone to the
 * message through the host. The reference itself is
 * computed lazily (only on click): building the preview and the exact
 * re-query JSON on every render would be wasted work for a control that is
 * clicked rarely.
 *
 * Where the host has no message box to attach to, there is no control.
 */
export function DataReferenceThisButton({
  buildReference,
  disabled,
  onReferenced,
}: {
  buildReference: () => DataZoneReference;
  disabled?: boolean;
  onReferenced?: () => void;
}) {
  const attach = a2uiHost().useDataReference();
  const referenceAndClose = useContext(SurfaceReferenceContext);
  const button = useRef<HTMLButtonElement>(null);
  const [selectedText, setSelectedText] = useState('');
  const selectionRoot = () =>
    button.current?.closest('[data-a2ui-component-id]') ??
    button.current?.closest('[data-slot="dialog-content"]') ??
    button.current?.closest('.group') ??
    null;
  useEffect(() => {
    const update = () => setSelectedText(surfaceTextSelection(selectionRoot()));
    document.addEventListener('selectionchange', update);
    return () => document.removeEventListener('selectionchange', update);
  }, []);
  if (!attach) return null;
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            aria-label={selectedText ? t`Reference selected text` : t`Reference this`}
            ref={button}
            disabled={disabled}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              const reference = referenceSelectedText(
                buildReference(),
                surfaceTextSelection(selectionRoot()),
              );
              const run = attach(reference);
              if (!run) return;
              const runReference = () => {
                run();
                window.getSelection()?.removeAllRanges();
                setSelectedText('');
                onReferenced?.();
              };
              if (referenceAndClose) referenceAndClose(runReference);
              else runReference();
            }}
            size="icon-sm"
            variant="ghost"
          >
            <ChartLineIcon aria-hidden="true" className="size-3.5" />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="bottom">
          {selectedText
            ? t`Reference selected text in your message`
            : t`Reference this data in your message`}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
