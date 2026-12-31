import { useId, useRef, useState } from 'react';
import { Textarea } from '@/components/ui/textarea';
import { EditIcon } from '@clio/view-kit/react/icon-vocabulary';
import { cn } from '@clio/view-kit/react/cn';
import { AskSection } from './ask-card';
import { t } from '@lingui/core/macro';

/**
 * Every ask's ✎ comment (spec rev 4, B3/B4): a quiet "Add a comment" that opens a note for the
 * agent. The note goes with whichever answer the person gives, so a comment written and then
 * declined is the decline's reason. Esc in an empty note closes it; it never answers.
 */
export function AskComment({
  value,
  onValueChange,
  disabled,
  className,
}: {
  value: string;
  onValueChange: (value: string) => void;
  disabled?: boolean;
  className?: string;
}) {
  const fieldId = useId();
  const [open, setOpen] = useState(() => value !== '');
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  return (
    <AskSection className={cn('mt-2 shrink-0 text-meta', className)} data-slot="ask-comment">
      {open ? (
        <Textarea
          aria-label={t`Comment`}
          className="min-h-14 resize-y text-menu"
          disabled={disabled}
          id={fieldId}
          onChange={(event) => onValueChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Escape') return;
            event.stopPropagation();
            if (!value) setOpen(false);
          }}
          placeholder={t`A note for the agent. Declining sends it as the reason.`}
          ref={fieldRef}
          value={value}
        />
      ) : (
        <button
          aria-controls={fieldId}
          aria-expanded={false}
          className="inline-flex items-center gap-1.5 rounded-sm font-medium text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          disabled={disabled}
          onClick={() => {
            setOpen(true);
            requestAnimationFrame(() => fieldRef.current?.focus());
          }}
          type="button"
        >
          <EditIcon aria-hidden="true" className="size-3.5 shrink-0" />
          {t`Add a comment`}
        </button>
      )}
    </AskSection>
  );
}
