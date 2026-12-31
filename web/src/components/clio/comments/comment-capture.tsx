import type { DocumentAnchor } from '@clio/core/v3';
import { MessageSquarePlusIcon } from 'lucide-react';
import { useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { useSelectionComment } from '@/hooks/use-selection-action-file';
import { cn } from '@clio/view-kit/react/cn';
import { anchorPreview } from './comment-model';
import { CommentRegionLayer, type Rect } from './comment-region-layer';
import { useCommentSession } from './comment-session';
import { CommentTextLayer } from './comment-text-layer';
import { FrameCommentsSessionIcon } from './frame-comments';
import { useInFrameComments } from './frame-comments-slot';
import { SvgElementLayer } from './svg-element-layer';
import { textQuoteFromSelection } from './text-anchor';
import { t } from '@lingui/core/macro';

function screenBox(rect: DOMRect) {
  return { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
}

/** The toolbar control that opens and closes the surface's comment session. */
export function CommentToggle({ className }: { className?: string }) {
  const session = useCommentSession();
  const inFrame = useInFrameComments();
  const destination = session?.surface.destination;
  if (!session || (destination?.kind === 'artifact' && !destination.artifactId)) return null;
  if (inFrame) return <FrameCommentsSessionIcon />;
  const count = session.marks.length;
  return (
    <Button
      aria-pressed={session.open}
      className={className}
      data-comment-toggle="true"
      onClick={() => (session.open ? session.stop() : session.start())}
      size="sm"
      type="button"
      variant={session.open ? 'secondary' : 'ghost'}
    >
      <MessageSquarePlusIcon aria-hidden="true" />
      <span className="@max-[520px]/viewer:sr-only">{t`Comment`}</span>
      {count ? <span className="tabular-nums">{count}</span> : null}
    </Button>
  );
}

/**
 * Text and region capture over one viewer. In text mode, a selection inside it becomes a
 * text-quote mark; in region mode, a drag over it becomes a region mark normalized to it.
 * `regionAnchor` turns the rectangle into the viewer's own anchor (a page and rectangle on
 * a PDF, the image's rectangle on an image); without it the viewer takes no regions.
 */
export function CommentCapture({
  children,
  sourcePath,
  regionAnchor,
  svg,
  className,
}: {
  children: ReactNode;
  sourcePath?: string;
  regionAnchor?: (rect: Rect, host: HTMLElement) => DocumentAnchor | undefined;
  /** An SVG shown as an image: its bytes, so element marks can pick its elements. */
  svg?: Uint8Array;
  className?: string;
}) {
  const session = useCommentSession();
  // Panes side by side (a paper's source and PDF) share one session; each draws its own marks.
  const viewer = useId();
  const mine = (mark: { viewer?: string }) => !mark.viewer || mark.viewer === viewer;
  const host = useRef<HTMLDivElement>(null);
  const [hostElement, setHostElement] = useState<HTMLDivElement | null>(null);
  // The selection menu's Comment opens this session with the selected passage.
  useSelectionComment(hostElement, sourcePath);
  const elementMode = Boolean(session?.active && session.mode === 'element' && svg);
  const textMode = session?.active && session.mode === 'text';
  const regionMode = Boolean(session?.active && session.mode === 'region' && regionAnchor);
  // A triple-click's second click has already marked a word; the third widens that mark to
  // the paragraph instead of adding another.
  const doubleClickMark = useRef<string>(undefined);
  const captureText = (clicks = 0) => {
    if (!textMode || !host.current) return;
    // A viewer that makes its own text marks (the PDF viewer's pdf-quad) owns its selections.
    const anchorNode = window.getSelection()?.anchorNode;
    const at = anchorNode instanceof Element ? anchorNode : anchorNode?.parentElement;
    if (at && host.current.contains(at) && at.closest('[data-comment-text="own"]')) return;
    const quote = textQuoteFromSelection(host.current);
    if (!quote) return;
    const anchor = sourcePath ? { ...quote, source_path: sourcePath } : quote;
    const range = window.getSelection()?.rangeCount
      ? window.getSelection()!.getRangeAt(0)
      : undefined;
    const selected =
      typeof range?.getBoundingClientRect === 'function'
        ? range.getBoundingClientRect()
        : undefined;
    const box = selected ? screenBox(selected) : undefined;
    const widened = clicks >= 3 ? doubleClickMark.current : undefined;
    if (widened && session!.marks.some((mark) => mark.label === widened)) {
      session!.updateMark(widened, { anchor, preview: anchorPreview(anchor), box });
      session!.setEditing(widened);
    } else {
      const label = session!.addMark(anchor, { box, viewer });
      doubleClickMark.current = clicks === 2 ? label : undefined;
    }
    window.getSelection()?.removeAllRanges();
  };
  const shown = session?.open
    ? session.marks.flatMap((mark) =>
        mark.view && mine(mark) ? [{ label: mark.label, rect: mark.view }] : [],
      )
    : [];
  // Text marks are drawn on the viewer they were made on: the one showing their file.
  const open = Boolean(session?.open);
  const marks = session?.marks;
  const quoted = useMemo(
    () =>
      open && marks
        ? marks.filter(
            (mark) =>
              mark.mode === 'text' &&
              mark.anchor.exact &&
              (!mark.viewer || mark.viewer === viewer) &&
              (mark.anchor.source_path ?? '') === (sourcePath ?? ''),
          )
        : [],
    [open, marks, sourcePath, viewer],
  );
  return (
    <div
      // The marks' layers are positioned against this element, whatever its size classes.
      className={cn('relative', className ?? 'h-full min-h-0 min-w-0')}
      data-comment-capture={session?.active ? session.mode : undefined}
      onKeyUp={(event) => {
        if (event.shiftKey) captureText();
      }}
      onMouseDown={(event) => {
        if (event.detail < 2) doubleClickMark.current = undefined;
      }}
      onMouseUp={(event) => captureText(event.detail)}
      onTouchEnd={() => captureText()}
      ref={(element) => {
        host.current = element;
        setHostElement(element);
      }}
    >
      {children}
      {elementMode && hostElement && svg ? (
        <SvgElementLayer
          bytes={svg}
          host={hostElement}
          onPick={(anchor, box) =>
            session!.addMark(sourcePath ? { ...anchor, source_path: sourcePath } : anchor, {
              box: { left: box.left, top: box.top, width: box.width, height: box.height },
            })
          }
        />
      ) : null}
      {quoted.length && hostElement ? (
        <CommentTextLayer host={hostElement} marks={quoted} onOpenMark={session?.setEditing} />
      ) : null}
      {regionMode || shown.length ? (
        <CommentRegionLayer
          capturing={regionMode}
          label={t`Drag to mark a region`}
          marks={shown}
          onOpenMark={session?.setEditing}
          onRegion={(rect) => {
            const anchor = regionAnchor?.(rect, host.current!);
            if (!anchor) return;
            const at = host.current!.getBoundingClientRect();
            session!.addMark(anchor, {
              view: rect,
              viewer,
              box: {
                left: at.left + rect[0] * at.width,
                top: at.top + rect[1] * at.height,
                width: rect[2] * at.width,
                height: rect[3] * at.height,
              },
            });
          }}
        />
      ) : null}
    </div>
  );
}
