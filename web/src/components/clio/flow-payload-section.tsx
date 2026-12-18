import { BracesIcon, CheckIcon, CopyIcon, FileTextIcon, Maximize2Icon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog } from '@/components/ui/dialog';
import { cn } from '@/lib/utils';
import { ContentMarkdown } from './content-markdown';
import { extractReadablePayload } from './flow-run-presentation';
import { ResultDialogContent } from './result-dialog-content';
import { t } from '@lingui/core/macro';

/**
 * Shared readable payload surface used across every flow view: Flow Input,
 * Flow result, Step Input, Step Output, and Side-panel delegated Input.
 *
 * Structure:
 * - Header row outside/above the preview box: plain label left, `{ } JSON` switch right.
 * - Inset box showing a clamped readable prose preview (or formatted JSON when switched).
 * - `Show full text` ALWAYS opens the full-text popup modal (`ResultDialogContent` with
 *   `Text | { } JSON` segmented switch and `Copy`) — never expands in place.
 */
export function FlowPayloadSection({
  label,
  dialogTitle,
  text,
  raw,
  previewLines = 3,
  emptyMessage,
  className,
  boxClassName,
}: {
  label: string;
  dialogTitle?: string;
  text?: string;
  raw?: unknown;
  /** Number of visible preview lines before clamping (default 3; Flow result uses 4). */
  previewLines?: 3 | 4 | 5;
  /** Muted placeholder when no value has arrived yet (e.g. step still working). */
  emptyMessage?: string;
  className?: string;
  boxClassName?: string;
}) {
  const payload = useMemo(() => {
    const extracted = extractReadablePayload(raw !== undefined ? raw : text);
    return {
      text: text?.trim() || extracted.text,
      rawJson: extracted.rawJson,
    };
  }, [raw, text]);
  const [asJson, setAsJson] = useState(false);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogMode, setDialogMode] = useState<'text' | 'json'>('text');
  const [copied, setCopied] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const previewRef = useRef<HTMLDivElement>(null);

  const hasText = Boolean(payload.text.trim());
  const hasJson = Boolean(payload.rawJson.trim());
  const hasContent = hasText || hasJson;
  const showingJson = asJson || (!hasText && hasJson);
  const showJsonToggle = hasContent && hasJson && hasText;

  // Measure real rendered overflow so short 1–2 line payloads don't display a redundant trigger.
  useEffect(() => {
    const element = previewRef.current;
    if (!element || !hasContent) {
      setOverflows(false);
      return;
    }
    const measure = () => {
      setOverflows(element.scrollHeight > element.clientHeight + 2);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [hasContent, showingJson, payload.text, payload.rawJson, previewLines]);

  const openPopup = useCallback(() => {
    setDialogMode(showingJson ? 'json' : 'text');
    setCopied(false);
    setDialogOpen(true);
  }, [showingJson]);

  const copyActive = useCallback(() => {
    const value = dialogMode === 'json' ? payload.rawJson : payload.text || payload.rawJson;
    if (!value) return;
    void navigator.clipboard?.writeText(value).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    });
  }, [dialogMode, payload.rawJson, payload.text]);

  const maxHeightClass =
    previewLines === 5
      ? 'max-h-[7.5rem]'
      : previewLines === 4
        ? 'max-h-[6rem]'
        : 'max-h-[4.75rem]';

  return (
    <div className={cn('grid min-w-0 gap-1.5', className)} data-slot="flow-payload-section">
      <div className="flex min-w-0 items-center justify-between gap-2">
        <span className="text-xs font-medium text-muted-foreground">{label}</span>
        {showJsonToggle ? (
          <Button
            aria-pressed={asJson}
            className={cn(
              'h-6 cursor-pointer gap-1 rounded-md px-2 font-mono text-[11px]',
              asJson
                ? 'border border-border bg-secondary text-secondary-foreground'
                : 'text-muted-foreground hover:text-foreground',
            )}
            onClick={() => setAsJson((prev) => !prev)}
            size="xs"
            type="button"
            variant="ghost"
          >
            <BracesIcon aria-hidden="true" className="size-3" />
            {t`JSON`}
          </Button>
        ) : null}
      </div>

      <div
        className={cn(
          'min-w-0 rounded-lg border border-border/70 bg-muted/35 px-3 py-2 text-xs leading-5 text-foreground',
          boxClassName,
        )}
      >
        {!hasContent ? (
          <p className="text-xs leading-5 text-muted-foreground">{emptyMessage ?? t`Not recorded.`}</p>
        ) : showingJson ? (
          <div className="relative min-w-0">
            <div
              className={cn('min-w-0 overflow-hidden', maxHeightClass)}
              ref={previewRef}
            >
              <pre className="m-0 whitespace-pre-wrap break-words font-mono text-[11px] leading-[1.45] text-foreground/90">
                {payload.rawJson}
              </pre>
            </div>
            {overflows ? (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 h-5 bg-gradient-to-t from-background/85 to-transparent"
              />
            ) : null}
          </div>
        ) : (
          <div className="relative min-w-0">
            <div
              className={cn('min-w-0 overflow-hidden', maxHeightClass)}
              ref={previewRef}
            >
              <ContentMarkdown
                className="text-xs leading-5 text-foreground/90 [&_:first-child]:mt-0 [&_:last-child]:mb-0 [&_h1]:text-xs [&_h1]:font-semibold [&_h2]:text-xs [&_h2]:font-semibold [&_h3]:text-xs [&_h3]:font-semibold [&_ol]:my-1 [&_p]:my-1 [&_pre]:my-1 [&_ul]:my-1"
                controls={false}
              >
                {payload.text}
              </ContentMarkdown>
            </div>
            {overflows ? (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 h-5 bg-gradient-to-t from-background/85 to-transparent"
              />
            ) : null}
          </div>
        )}

        {hasContent && overflows ? (
          <div className="mt-1.5 flex items-center">
            <Button
              className="h-auto cursor-pointer gap-1 px-0 py-0 text-xs font-medium text-primary hover:underline"
              onClick={openPopup}
              size="xs"
              type="button"
              variant="link"
            >
              <Maximize2Icon aria-hidden="true" className="size-3" />
              {t`Show full text`}
            </Button>
          </div>
        ) : null}
      </div>

      <Dialog onOpenChange={setDialogOpen} open={dialogOpen}>
        <ResultDialogContent
          icon={dialogMode === 'json' || !hasText ? <BracesIcon /> : <FileTextIcon />}
          headerAction={
            <div className="flex items-center gap-1.5">
              {hasText && hasJson ? (
                <div
                  aria-label={t`View format`}
                  className="inline-flex items-center rounded-md border border-border bg-muted/50 p-0.5"
                  role="group"
                >
                  <button
                    aria-pressed={dialogMode === 'text'}
                    className={cn(
                      'cursor-pointer rounded-sm px-2 py-0.5 text-xs font-medium transition-colors',
                      dialogMode === 'text'
                        ? 'bg-background text-foreground shadow-2xs'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                    onClick={() => setDialogMode('text')}
                    type="button"
                  >
                    {t`Text`}
                  </button>
                  <button
                    aria-pressed={dialogMode === 'json'}
                    className={cn(
                      'inline-flex cursor-pointer items-center gap-1 rounded-sm px-2 py-0.5 font-mono text-xs font-medium transition-colors',
                      dialogMode === 'json'
                        ? 'bg-background text-foreground shadow-2xs'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                    onClick={() => setDialogMode('json')}
                    type="button"
                  >
                    <BracesIcon aria-hidden="true" className="size-3" />
                    {t`JSON`}
                  </button>
                </div>
              ) : null}
              <Button
                className="h-7 cursor-pointer gap-1 px-2 text-xs"
                onClick={copyActive}
                size="xs"
                type="button"
                variant="outline"
              >
                {copied ? (
                  <>
                    <CheckIcon aria-hidden="true" className="size-3" />
                    {t`Copied`}
                  </>
                ) : (
                  <>
                    <CopyIcon aria-hidden="true" className="size-3" />
                    {t`Copy`}
                  </>
                )}
              </Button>
            </div>
          }
          title={dialogTitle || label}
        >
          {dialogMode === 'json' || !hasText ? (
            <pre className="m-0 whitespace-pre-wrap break-words rounded-lg border border-border/70 bg-muted/35 p-3 font-mono text-xs leading-5 text-foreground">
              {payload.rawJson}
            </pre>
          ) : (
            <div className="min-w-0 px-0.5 py-0.5 text-sm leading-6">
              <ContentMarkdown>{payload.text}</ContentMarkdown>
            </div>
          )}
        </ResultDialogContent>
      </Dialog>
    </div>
  );
}
