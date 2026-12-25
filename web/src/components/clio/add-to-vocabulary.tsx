import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { t } from '@lingui/core/macro';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

/**
 * Floating selection popover above selected plain text inside ClioComposer.
 * Allows turning a misheard word/phrase into a custom vocabulary term and
 * replacing the selected text inline.
 */
export function AddToVocabularyPopover({
  selectedText,
  anchorRect,
  onExpand,
  onSubmit,
  onCancel,
}: {
  selectedText: string;
  anchorRect: { left: number; top: number; width: number; height: number };
  onExpand?: () => void;
  onSubmit: (replacement: string) => void;
  onCancel: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const [value, setValue] = useState(selectedText);
  const [position, setPosition] = useState<{ left: number; top: number } | null>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useLayoutEffect(() => {
    const parent = wrapperRef.current?.offsetParent;
    if (!(parent instanceof HTMLElement)) return;
    const containerRect = parent.getBoundingClientRect();
    const centerX = anchorRect.left - containerRect.left + anchorRect.width / 2;
    setPosition({
      left: Math.max(12, Math.min(containerRect.width - 12, centerX)),
      top: Math.max(0, anchorRect.top - containerRect.top - 8),
    });
  }, [anchorRect.height, anchorRect.left, anchorRect.top, anchorRect.width]);

  useEffect(() => {
    if (!expanded) return;
    const frame = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && wrapperRef.current?.contains(target)) return;
      onCancel();
    };
    document.addEventListener('pointerdown', handlePointerDown);
    return () => {
      window.cancelAnimationFrame(frame);
      document.removeEventListener('pointerdown', handlePointerDown);
    };
  }, [expanded, onCancel]);

  const handleConfirm = (event?: React.FormEvent) => {
    event?.preventDefault();
    const trimmed = value.trim();
    if (!trimmed) return;
    onSubmit(trimmed);
  };

  return (
    <div
      className="absolute z-30 -translate-x-1/2 -translate-y-full"
      data-slot="add-to-vocabulary-popover"
      onMouseDown={(event) => {
        // Keep editor selection intact while clicking the compact trigger button.
        if (!expanded) event.preventDefault();
      }}
      ref={wrapperRef}
      style={
        position
          ? { left: `${position.left}px`, top: `${position.top}px` }
          : { visibility: 'hidden' }
      }
    >
      {expanded ? (
        <form
          className="grid w-[min(280px,calc(100vw-2rem))] gap-2 rounded-lg border border-border bg-popover p-2.5 text-popover-foreground shadow-md"
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              event.preventDefault();
              event.stopPropagation();
              onCancel();
            }
          }}
          onSubmit={handleConfirm}
        >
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
          onClick={() => {
            onExpand?.();
            setExpanded(true);
          }}
          size="sm"
          type="button"
          variant="ghost"
        >
          {t`Add to vocabulary`}
        </Button>
      )}
    </div>
  );
}
