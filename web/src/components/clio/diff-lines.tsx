import { useMemo, useRef } from 'react';
import { useVirtualizer } from '@tanstack/react-virtual';
import { cn } from '@/lib/utils';
import { diffRows, type DiffRow } from './diff-rows';
import { t } from '@lingui/core/macro';

/** Matches the source view's line height. Unit: CSS px. */
const DIFF_LINE_HEIGHT_PX = 20;
const MARK: Record<DiffRow['kind'], string> = {
  addition: '+',
  deletion: '−',
  context: ' ',
  hunk: ' ',
  file: ' ',
};

/** One line-number gutter, with only rows in view mounted. Long lines scroll sideways. */
export function DiffLines({ unified, className }: { unified: string; className?: string }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const rows = useMemo(() => diffRows(unified), [unified]);
  // oxlint-disable-next-line react/incompatible-library -- TanStack owns these functions.
  const virtualizer = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => DIFF_LINE_HEIGHT_PX,
    overscan: 20,
  });
  const items = virtualizer.getVirtualItems();
  const widest = rows.reduce((most, row) => Math.max(most, row.line ?? 0), 0);
  const gutter = `calc(${String(widest).length + 1}ch + 1.5rem)`;
  return (
    <div
      ref={scrollRef}
      aria-label={t`Changed lines`}
      className={cn(
        'min-h-0 min-w-0 overflow-auto bg-background font-mono text-ui text-foreground',
        className,
      )}
      data-slot="diff-lines"
      role="region"
      tabIndex={0}
    >
      <div
        className="relative w-max min-w-full py-2"
        style={{ height: virtualizer.getTotalSize() + 16 }}
      >
        {/* i18n-ignore: a CSS transform */}
        <div style={{ transform: `translateY(${items[0]?.start ?? 0}px)` }}>
          {items.map((item) => {
            const row = rows[item.index]!;
            return (
              <div
                key={item.key}
                className={cn(
                  'flex whitespace-pre',
                  row.kind === 'hunk' && 'bg-muted/60 text-muted-foreground italic',
                  row.kind === 'file' && 'border-y border-border bg-muted font-medium',
                )}
                data-diff-file={row.kind === 'file' ? row.text : undefined}
                data-diff-line={
                  row.kind === 'addition' || row.kind === 'deletion' ? row.kind : undefined
                }
                data-index={item.index}
                style={{
                  height: DIFF_LINE_HEIGHT_PX,
                  lineHeight: `${DIFF_LINE_HEIGHT_PX}px`,
                  paddingInline: 0,
                }}
              >
                <span
                  aria-hidden="true"
                  className="sticky left-0 shrink-0 select-none bg-background px-3 text-right text-muted-foreground/60"
                  style={{ width: gutter }}
                >
                  {row.kind === 'hunk' ? '⋯' : row.kind === 'file' ? '' : row.line}
                </span>
                <span
                  aria-label={
                    row.kind === 'addition'
                      ? t`Added`
                      : row.kind === 'deletion'
                        ? t`Removed`
                        : undefined
                  }
                  className="sticky w-3 shrink-0 select-none bg-background text-muted-foreground"
                  style={{ left: gutter }}
                >
                  {MARK[row.kind]}
                </span>
                <span className="pr-4">{row.text}</span>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
