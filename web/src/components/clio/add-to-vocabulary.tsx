import { useEffect, useRef, useState } from 'react';
import { t } from '@lingui/core/macro';
import { Button } from '@clio/view-kit/react/button';
import { Input } from '@clio/view-kit/react/input';
import { Popover, PopoverAnchor, PopoverContent } from '@clio/view-kit/react/popover';

/**
 * Floating selection popover above selected plain text inside ClioComposer.
 * Uses the shared Radix Popover + Floating UI collision handling so both the
 * compact trigger and expanded form stay inside narrow viewports and reposition
 * immediately when expanding.
 */
export function AddToVocabularyPopover({
  selectedText,
  anchorRect,
  onExpand,
  onSubmit,
  onCancel,
  onDismissTrigger,
  onDismissOutside,
  onTabForward,
  onTabBackward,
}: {
  selectedText: string;
  anchorRect: { left: number; top: number; width: number; height: number };
  onExpand?: () => void;
  onSubmit: (replacement: string) => void;
  onCancel: () => void;
  onDismissTrigger?: () => void;
  onDismissOutside?: () => void;
  onTabForward?: () => void;
  onTabBackward?: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [value, setValue] = useState(selectedText);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!expanded) return;
    const frame = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [expanded]);

  const handleConfirm = (event?: React.FormEvent) => {
    event?.preventDefault();
    const trimmed = value.trim();
    if (!trimmed) return;
    onSubmit(trimmed);
  };

  return (
    <Popover
      open
      onOpenChange={(nextOpen) => {
        if (!nextOpen && expanded) {
          onCancel();
        }
      }}
    >
      <PopoverAnchor asChild>
        <span
          aria-hidden="true"
          className="pointer-events-none fixed"
          style={{
            left: `${anchorRect.left}px`,
            top: `${anchorRect.top}px`,
            width: `${Math.max(1, anchorRect.width)}px`,
            height: `${Math.max(1, anchorRect.height)}px`,
          }}
        />
      </PopoverAnchor>
      <PopoverContent
        align="center"
        aria-label={t`Add to vocabulary`}
        avoidCollisions
        className={
          expanded
            ? 'w-[min(280px,calc(100vw-1rem))] gap-0 border border-border p-2.5'
            : 'w-auto gap-0 border-0 bg-transparent p-0 shadow-none ring-0'
        }
        collisionPadding={8}
        data-slot="add-to-vocabulary-popover"
        onCloseAutoFocus={(event) => event.preventDefault()}
        onEscapeKeyDown={(event) => {
          event.preventDefault();
          if (expanded) {
            onCancel();
          } else {
            (onDismissTrigger ?? onCancel)();
          }
        }}
        onInteractOutside={(event) => {
          if (!expanded) {
            event.preventDefault();
            onDismissOutside?.();
          }
        }}
        onMouseDown={(event) => {
          // Keep editor selection intact while clicking the compact trigger button.
          if (!expanded) event.preventDefault();
        }}
        onOpenAutoFocus={(event) => event.preventDefault()}
        side="top"
        sideOffset={8}
      >
        {expanded ? (
          <form className="grid gap-2" onSubmit={handleConfirm}>
            <label className="text-micro text-muted-foreground" htmlFor="voice-add-vocab-input">
              {t`Write "${selectedText}" as`}
            </label>
            <Input
              className="h-8 text-ui"
              id="voice-add-vocab-input"
              onChange={(event) => setValue(event.target.value)}
              ref={inputRef}
              value={value}
            />
            <div className="flex items-center justify-end gap-1.5">
              <Button onClick={onCancel} size="sm" type="button" variant="ghost">
                {t`Cancel`}
              </Button>
              <Button disabled={!value.trim()} size="sm" type="submit">
                {t`Add`}
              </Button>
            </div>
          </form>
        ) : (
          <Button
            className="h-7 rounded-md border border-border bg-popover px-2.5 text-micro font-medium text-popover-foreground shadow-sm hover:bg-accent"
            data-slot="add-to-vocabulary-trigger"
            onClick={() => {
              onExpand?.();
              setValue(selectedText);
              setExpanded(true);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Escape') {
                event.preventDefault();
                (onDismissTrigger ?? onCancel)();
                return;
              }
              if (event.key === 'Tab') {
                event.preventDefault();
                if (event.shiftKey) {
                  (onTabBackward ?? onCancel)();
                } else {
                  onTabForward?.();
                }
              }
            }}
            size="sm"
            type="button"
            variant="ghost"
          >
            {t`Add to vocabulary`}
          </Button>
        )}
      </PopoverContent>
    </Popover>
  );
}
