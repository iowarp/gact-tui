import type { CommentMode } from '@clio/core/v3';
import { GripVerticalIcon, ListIcon, SendIcon } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Button } from '@clio/view-kit/react/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@clio/view-kit/react/select';
import { CloseIcon } from '@clio/view-kit/react/icon-vocabulary';
import type { WorkspaceRefusal } from '@/lib/workspace-limits';
import { WorkspaceRefusalNotice } from '../sandbox-boundary-notice';
import { MODE_LABELS } from './comment-model';
import { t } from '@lingui/core/macro';

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

interface DragState {
  /** Where the pointer and the panel were when the drag began. */
  x: number;
  y: number;
  left: number;
  top: number;
  /** The panel's place for the latest pointer position, drawn on the next frame. */
  next: { x: number; y: number };
  frame: number;
}

/** One mark as the controls list it: its label and comment. */
export interface ControlsMark {
  label: string;
  comment: string;
  /** Shown under the mark, such as an anchor the surface could not find again. */
  note?: string;
}

/**
 * The comment controls every surface shares, first built for A2UI region capture: a small
 * floating bar the person can move, with Select (marking on or off), the list of marks made
 * so far, Close, an optional Add region, the send control and any extra action (the
 * attention set). Each mark opens its editor from the list or from its box on the surface.
 */
export function CommentControls({
  title,
  selecting,
  onToggleSelect,
  modes = [],
  mode,
  onMode,
  hint,
  marks,
  onOpenMark,
  onAddRegion,
  addRegionDisabled,
  sendLabel,
  onSend,
  sendDisabled,
  busy,
  busyLabel = t`Capturing…`,
  onClose,
  error,
  refusal,
  conflict,
  initialPosition,
  children,
}: {
  title: string;
  selecting: boolean;
  onToggleSelect: () => void;
  /** The modes the surface offers; a choice of mode shows when there is more than one. */
  modes?: readonly CommentMode[];
  mode?: CommentMode;
  onMode?: (mode: CommentMode) => void;
  /** What to do to make a mark, shown when the list is empty. */
  hint: string;
  marks: readonly ControlsMark[];
  onOpenMark: (label: string) => void;
  onAddRegion?: () => void;
  addRegionDisabled?: boolean;
  /** Omitted when the marks cannot be sent from here (the attention set only). */
  sendLabel?: string;
  onSend?: () => void;
  sendDisabled?: boolean;
  busy?: boolean;
  busyLabel?: string;
  onClose: () => void;
  error?: string;
  /** Why the sandbox kept the send from starting, in words with a remedy. */
  refusal?: WorkspaceRefusal;
  /** A send that needs the person's choice, offered in place of the send control. */
  conflict?: { message: string; actions: readonly { label: string; onClick: () => void }[] };
  initialPosition?: { x: number; y: number };
  children?: ReactNode;
}) {
  const [listOpen, setListOpen] = useState(false);
  const [position, setPosition] = useState(initialPosition);
  const panel = useRef<HTMLDivElement>(null);
  const drag = useRef<DragState | undefined>(undefined);
  const placed = position ?? {
    x: Math.max(8, window.innerWidth - 272),
    y: Math.max(8, window.innerHeight - 220),
  };
  // What it says can grow under it (a refusal with its remedies): it then moves up to fit.
  const [height, setHeight] = useState(0);
  useLayoutEffect(() => {
    const element = panel.current;
    if (!element) return undefined;
    const observer = new ResizeObserver(() => setHeight(element.offsetHeight));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  const top = Math.max(8, Math.min(placed.y, window.innerHeight - height - 8));
  // The drag moves the panel with a transform written once per frame; React only learns
  // the final place when the pointer lets go, so no render sits between pointer and panel.
  const endDrag = () => {
    const state = drag.current;
    if (!state) return;
    drag.current = undefined;
    cancelAnimationFrame(state.frame);
    const element = panel.current;
    if (element) {
      element.style.left = `${state.next.x}px`;
      element.style.top = `${state.next.y}px`;
      element.style.transform = '';
    }
    setPosition(state.next);
  };
  return (
    <div
      aria-label={t`Comments on ${title}`}
      className="clio-scrollbar fixed z-[90] max-h-[calc(100dvh-16px)] w-64 overflow-y-auto rounded-lg border bg-popover p-2 text-popover-foreground shadow-lg"
      data-capture-ui="true"
      data-slot="comment-controls"
      ref={panel}
      role="group"
      style={{ left: placed.x, top }}
    >
      <div className="flex items-center gap-1">
        <button
          aria-label={t`Move capture controls`}
          className="cursor-move touch-none rounded p-1 text-muted-foreground select-none hover:bg-muted"
          onLostPointerCapture={endDrag}
          onPointerCancel={endDrag}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = {
              x: event.clientX,
              y: event.clientY,
              left: placed.x,
              top,
              next: { x: placed.x, y: top },
              frame: 0,
            };
          }}
          onPointerMove={(event) => {
            const state = drag.current;
            if (!state) return;
            state.next = {
              x: clamp(state.left + event.clientX - state.x, 0, window.innerWidth - 250),
              y: clamp(state.top + event.clientY - state.y, 0, window.innerHeight - 60),
            };
            if (state.frame) return;
            state.frame = requestAnimationFrame(() => {
              state.frame = 0;
              if (drag.current !== state || !panel.current) return;
              panel.current.style.transform = `translate3d(${state.next.x - state.left}px, ${state.next.y - state.top}px, 0)`;
            });
          }}
          onPointerUp={endDrag}
          type="button"
        >
          <GripVerticalIcon aria-hidden="true" className="size-4" />
        </button>
        <Button
          aria-pressed={selecting}
          onClick={() => {
            window.getSelection()?.removeAllRanges();
            onToggleSelect();
          }}
          size="sm"
          variant={selecting ? 'secondary' : 'ghost'}
        >
          {t`Select`}
        </Button>
        <Button
          aria-expanded={listOpen}
          aria-label={t`Selections list`}
          onClick={() => setListOpen((open) => !open)}
          size="icon-sm"
          variant="ghost"
        >
          <ListIcon aria-hidden="true" className="size-4" />
        </Button>
        {marks.length ? (
          <span className="text-xs tabular-nums text-muted-foreground">{marks.length}</span>
        ) : null}
        <Button
          aria-label={t`Close capture`}
          className="ml-auto"
          onClick={onClose}
          size="icon-sm"
          variant="ghost"
        >
          <CloseIcon aria-hidden="true" className="size-4" />
        </Button>
      </div>
      {modes.length > 1 && mode && onMode ? (
        <div className="mt-2 flex items-center gap-2 text-xs">
          <span className="text-muted-foreground">{t`Mark`}</span>
          <Select value={mode} onValueChange={(value) => onMode(value as CommentMode)}>
            <SelectTrigger aria-label={t`Comment mode`} className="h-7 flex-1" size="sm">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="z-[95]">
              {modes.map((option) => (
                <SelectItem key={option} value={option}>
                  {MODE_LABELS[option]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
      {onAddRegion ? (
        <Button
          className="mt-2 w-full"
          disabled={busy || addRegionDisabled}
          onClick={onAddRegion}
          size="sm"
          variant="outline"
        >
          {t`Add region`}
        </Button>
      ) : null}
      {listOpen || !marks.length ? (
        <div className="mt-2 max-h-44 space-y-1 overflow-auto border-t pt-2 text-xs">
          {marks.length ? (
            marks.map((mark) => (
              <button
                className="block w-full truncate rounded p-1 text-left hover:bg-muted"
                key={mark.label}
                onClick={() => onOpenMark(mark.label)}
                type="button"
              >
                {mark.label}: {mark.comment || t`Add a comment`}
                {mark.note ? (
                  <span className="block truncate text-muted-foreground" data-slot="mark-note">
                    {mark.note}
                  </span>
                ) : null}
              </button>
            ))
          ) : (
            <p className="text-muted-foreground">{hint}</p>
          )}
        </div>
      ) : null}
      {conflict ? (
        <div className="mt-2 space-y-1.5 border-t pt-2" data-slot="comment-conflict" role="alert">
          <p className="text-xs text-muted-foreground">{conflict.message}</p>
          {conflict.actions.map((action) => (
            <Button
              className="w-full"
              disabled={busy}
              key={action.label}
              onClick={action.onClick}
              size="sm"
              type="button"
              variant="outline"
            >
              {action.label}
            </Button>
          ))}
        </div>
      ) : marks.length && sendLabel && onSend ? (
        <Button
          className="mt-2 w-full"
          disabled={busy || sendDisabled}
          onClick={onSend}
          size="sm"
          type="button"
        >
          <SendIcon aria-hidden="true" className="size-3.5" />
          {busy ? busyLabel : sendLabel}
        </Button>
      ) : null}
      {children}
      {refusal ? <WorkspaceRefusalNotice placement="message" refusal={refusal} /> : null}
      {error ? (
        <p className="mt-2 text-xs text-destructive" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
