import type { ClosedViewFrame, ClosedViewReason, ClosedViewRecord } from '@clio/core/v3';
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  PanelsTopLeftIcon,
  UnplugIcon,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { useObjectUrl } from '@/hooks/use-object-url';
import { useRepository } from '@/hooks/use-repository';
import { requestComposerDraft } from '@/lib/composer-draft-actions';
import { InfoIcon, RetryIcon } from '@/lib/icon-vocabulary';
import { pictureCoverage } from './mcp-app-first-paint';
import { ph, t } from '@lingui/core/macro';

/**
 * Frames with less non-background pixel variation than this are blank canvases
 * or "Opening the view…" loading placeholders, not rendered visualizations.
 */
const MIN_RENDERED_COVERAGE = 0.025;

/**
 * Plain-language reason why a live view closed, chosen from the typed
 * closed reason and whether frames were kept rather than raw server wording.
 * Falls back to the server message only when the reason is unknown.
 */
function closedViewReasonLine(
  reason: ClosedViewReason,
  {
    hasFrames,
    viewName,
    site,
    fallbackMessage,
  }: {
    hasFrames: boolean;
    viewName?: string;
    site?: string;
    fallbackMessage?: string;
  },
): string {
  switch (reason) {
    case 'run_ended':
      if (hasFrames) {
        return t`The run finished; this is its last frame.`;
      }
      return viewName
        ? t`The run finished, so this ${ph({ service: viewName })} view has ended.`
        : t`The run finished, so this view has ended.`;
    case 'server_stopped':
      return site
        ? t`Compute is allocated only for a set time, so this live view closed when its service stopped on ${site}.`
        : t`This live view closed when its connected service stopped.`;
    case 'replaced':
      return t`A newer live view replaced this one.`;
    case 'expired':
      return t`This live view closed after its session lease expired.`;
    case 'closed':
      return t`This live view was closed and is no longer connected.`;
    default:
      return (
        fallbackMessage?.trim() ||
        t`This live view was closed and is no longer connected.`
      );
  }
}

function formatViewDetail(key: string, value: string): string {
  switch (key) {
    case 'reader':
      return `using ${value}`; // i18n-ignore: draft sent to agent
    case 'format':
      return `as ${value}`; // i18n-ignore: draft sent to agent
    case 'color_by':
      return `colored by ${value}`; // i18n-ignore: draft sent to agent
    case 'field':
    case 'variable':
    case 'array':
    case 'channel':
    case 'column':
      return `showing ${value}`; // i18n-ignore: draft sent to agent
    case 'sheet':
    case 'table':
    case 'layer':
      return `${key} ${value}`; // i18n-ignore: draft sent to agent
    default:
      return `${key} ${value}`; // i18n-ignore: draft sent to agent
  }
}

/**
 * Build an editable composer prompt from the closed view's typed fields.
 * Sent to the agent in English (matching composer-sent agent prompts).
 */
export function buildRelaunchDraft(record: ClosedViewRecord): string {
  const service =
    record.service_name.trim() || record.label.trim() || record.tool_name.trim() || 'the service';
  const fallbackLabel =
    record.label.trim() || record.service_name.trim() || record.tool_name.trim() || 'the service';
  const site = record.site.trim();
  const paths = record.data_paths.map((item) => item.trim()).filter(Boolean);
  const pathText = paths.length > 0 ? paths.join(', ') : '';

  const supportingParts = (record.supporting_files ?? [])
    .map((item) => {
      const filePath = item.path.trim();
      if (!filePath) return '';
      const itemLabel = (item.label ?? '').trim();
      return itemLabel && itemLabel !== filePath
        ? `${itemLabel} from ${filePath}` // i18n-ignore: draft sent to agent
        : filePath;
    })
    .filter(Boolean);

  const detailParts = Object.entries(record.view_details ?? {})
    .map(([key, raw]) => {
      const value = raw.trim();
      return value ? formatViewDetail(key.trim(), value) : '';
    })
    .filter(Boolean);

  if (pathText) {
    const withSupporting =
      supportingParts.length > 0
        ? ` with ${supportingParts.join(', ')}` // i18n-ignore: draft sent to agent
        : '';
    const withDetails = detailParts.length > 0 ? ` (${detailParts.join(', ')})` : '';
    const launchClause = site
      ? `Can you launch ${service} on ${site} with it?` // i18n-ignore: draft sent to agent
      : `Can you launch ${service} with it?`; // i18n-ignore: draft sent to agent
    return `I'd like to see the data in ${pathText}${withSupporting}${withDetails} again. ${launchClause}`; // i18n-ignore: draft sent to agent
  }

  const runId = record.run_id.trim();
  const runSuffix = runId ? ` (from run ${runId})` : ''; // i18n-ignore: draft sent to agent
  if (site) {
    return `Can you launch ${fallbackLabel} on ${site} again${runSuffix}?`; // i18n-ignore: draft sent to agent
  }
  return `Can you launch ${fallbackLabel} again${runSuffix}?`; // i18n-ignore: draft sent to agent
}

function formatCaptureTime(iso: string): string | undefined {
  if (!iso) return undefined;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return undefined;
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(parsed);
  } catch {
    return undefined;
  }
}

function resolveFrames(record: ClosedViewRecord): ClosedViewFrame[] {
  if (record.frames.length > 0) return record.frames;
  return record.last_frame ? [record.last_frame] : [];
}

function SavedFrameImage({
  frame,
  alt,
  onUnrendered,
}: {
  frame: ClosedViewFrame;
  alt: string;
  onUnrendered?: () => void;
}) {
  const repository = useRepository();
  const hostRef = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(() => typeof IntersectionObserver === 'undefined');
  const [bytes, setBytes] = useState<Uint8Array | undefined>(undefined);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (near) return;
    const node = hostRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      // oxlint-disable-next-line react/set-state-in-effect -- fallback when IO is absent
      setNear(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setNear(true);
          observer.disconnect();
        }
      },
      { rootMargin: '400px 0px' },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [near]);

  useEffect(() => {
    if (!near) return;
    let active = true;
    const controller = new AbortController();
    // oxlint-disable-next-line react/set-state-in-effect -- reset state for new frame URL
    setFailed(false);
    void repository
      .closedMcpAppFrameBytes(frame.url, controller.signal)
      .then((loaded) => {
        if (active) setBytes(loaded);
      })
      .catch(() => {
        if (active && !controller.signal.aborted) setFailed(true);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [frame.url, near, repository]);

  const objectUrl = useObjectUrl(bytes, frame.mime_type || 'image/png');
  useEffect(() => {
    if (!objectUrl || !onUnrendered) return;
    let cancelled = false;
    void pictureCoverage(objectUrl).then((coverage) => {
      if (!cancelled && coverage !== undefined && coverage < MIN_RENDERED_COVERAGE) {
        onUnrendered();
      }
    });
    return () => {
      cancelled = true;
    };
  }, [objectUrl, onUnrendered]);
  const aspectStyle =
    frame.width && frame.height
      ? { aspectRatio: `${frame.width} / ${frame.height}`, maxHeight: 'min(420px, 50vh)' }
      : { maxHeight: 'min(420px, 50vh)' };

  return (
    <div
      className="relative flex w-full items-center justify-center overflow-hidden rounded-md bg-muted/15"
      ref={hostRef}
      style={aspectStyle}
    >
      {objectUrl ? (
        <img
          alt={alt}
          className="block max-h-[min(420px,50vh)] max-w-full rounded-md object-contain"
          decoding="async"
          draggable={false}
          loading="lazy"
          src={objectUrl}
        />
      ) : failed ? (
        <p className="px-3 py-6 text-xs text-muted-foreground">
          {t`Saved frame could not be loaded.`}
        </p>
      ) : (
        <div
          aria-busy="true"
          className="flex min-h-16 w-full items-center justify-center px-3 py-4 text-xs text-muted-foreground"
        >
          {t`Loading saved view…`}
        </div>
      )}
    </div>
  );
}

export interface ClosedViewCardProps {
  record: ClosedViewRecord;
  /** Optional fallback title when the record has no service_name or label. */
  fallbackName?: string;
}

/**
 * Shared presentation for any image or interactive view whose backing service
 * ended:
 *  - When frames were kept: a calm saved-view card at full image strength,
 *    with capture time, frame stepper (when multiple), info popover, and one
 *    "Restart live view" action that drafts a prompt into the composer.
 *  - When nothing was kept: a neutral "Service disconnected" card with the
 *    typed reason line and the same "Restart live view" composer-draft action.
 */
export function ClosedViewCard({ record, fallbackName }: ClosedViewCardProps) {
  const allFrames = useMemo(() => resolveFrames(record), [record]);
  const [unrenderedUrls, setUnrenderedUrls] = useState<ReadonlySet<string>>(() => new Set());
  const frames = useMemo(
    () => allFrames.filter((frame) => !unrenderedUrls.has(frame.url)),
    [allFrames, unrenderedUrls],
  );
  const [frameIndex, setFrameIndex] = useState(() => Math.max(0, frames.length - 1));
  const safeIndex = Math.min(Math.max(0, frameIndex), Math.max(0, frames.length - 1));
  const activeFrame = frames[safeIndex];

  const viewName =
    record.label.trim() || fallbackName?.trim() || record.service_name.trim() || '';
  const isRunEnded = record.reason === 'run_ended';
  const reasonLine = closedViewReasonLine(record.reason, {
    hasFrames: Boolean(activeFrame),
    viewName: viewName || undefined,
    site: record.site || undefined,
    fallbackMessage: record.message,
  });
  const relaunchDraft = useMemo(() => buildRelaunchDraft(record), [record]);
  const handleRestart = () => requestComposerDraft(relaunchDraft);

  if (activeFrame) {
    const capturedLabel = formatCaptureTime(activeFrame.captured_at || record.closed_at);
    const savedTitle = viewName
      ? t`Saved view of ${ph({ service: viewName })}`
      : t`Saved view`;
    const frameAlt = viewName
      ? t`Saved view of ${ph({ service: viewName })}`
      : t`Saved view`;
    return (
      <section
        aria-label={savedTitle}
        className="grid min-w-0 gap-2 rounded-lg border bg-card p-3 text-sm"
        data-closed-view-state="saved"
        data-closed-view-reason={record.reason}
      >
        <SavedFrameImage
          alt={frameAlt}
          frame={activeFrame}
          onUnrendered={() =>
            setUnrenderedUrls((prev) => {
              if (prev.has(activeFrame.url)) return prev;
              const next = new Set(prev);
              next.add(activeFrame.url);
              return next;
            })
          }
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="grid min-w-0 gap-0.5">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="font-medium text-foreground">{savedTitle}</span>
              {capturedLabel ? (
                <span className="text-xs text-muted-foreground">
                  {t`Captured ${ph({ time: capturedLabel })}`}
                </span>
              ) : null}
              {!isRunEnded ? (
                <Popover>
                  <PopoverTrigger asChild>
                    <Button
                      aria-label={t`Why this live view closed`}
                      className="size-6 text-muted-foreground"
                      size="icon"
                      type="button"
                      variant="ghost"
                    >
                      <InfoIcon aria-hidden="true" className="size-3.5" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent align="start" className="max-w-xs text-xs leading-relaxed">
                    <p>{reasonLine}</p>
                  </PopoverContent>
                </Popover>
              ) : null}
            </div>
            {isRunEnded ? (
              <p className="text-xs leading-relaxed text-muted-foreground">{reasonLine}</p>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {frames.length > 1 ? (
              <div className="flex items-center gap-1">
                <Button
                  aria-label={t`Previous frame`}
                  disabled={safeIndex === 0}
                  onClick={() => setFrameIndex((index) => Math.max(0, index - 1))}
                  size="icon"
                  type="button"
                  variant="outline"
                >
                  <ChevronLeftIcon aria-hidden="true" className="size-3.5" />
                </Button>
                <span className="px-1 text-xs tabular-nums text-muted-foreground">
                  {t`Frame ${safeIndex + 1} of ${frames.length}`}
                </span>
                <Button
                  aria-label={t`Next frame`}
                  disabled={safeIndex >= frames.length - 1}
                  onClick={() =>
                    setFrameIndex((index) => Math.min(frames.length - 1, index + 1))
                  }
                  size="icon"
                  type="button"
                  variant="outline"
                >
                  <ChevronRightIcon aria-hidden="true" className="size-3.5" />
                </Button>
              </div>
            ) : null}
            <Button onClick={handleRestart} size="sm" type="button" variant="outline">
              <RetryIcon aria-hidden="true" className="size-3.5" />
              {t`Restart live view`}
            </Button>
          </div>
        </div>
      </section>
    );
  }

  const emptyTitle = isRunEnded ? t`Run finished` : t`Service disconnected`;
  const EmptyIcon = isRunEnded ? PanelsTopLeftIcon : UnplugIcon;

  return (
    <section
      aria-label={emptyTitle}
      className="grid min-w-0 gap-2 rounded-lg border bg-muted/20 p-3 text-sm"
      data-closed-view-state={isRunEnded ? 'ended' : 'disconnected'}
      data-closed-view-reason={record.reason}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="flex min-w-0 items-start gap-2.5">
          <EmptyIcon
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
          />
          <div className="grid min-w-0 gap-0.5">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
              <span className="font-medium text-foreground">{emptyTitle}</span>
              {viewName ? (
                <span className="text-xs text-muted-foreground">{viewName}</span>
              ) : null}
            </div>
            <p className="text-xs leading-relaxed text-muted-foreground">{reasonLine}</p>
          </div>
        </div>
        <Button onClick={handleRestart} size="sm" type="button" variant="outline">
          <RetryIcon aria-hidden="true" className="size-3.5" />
          {t`Restart live view`}
        </Button>
      </div>
    </section>
  );
}
