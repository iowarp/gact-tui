import { memo, useCallback, useRef, useState, type ReactNode } from 'react';
import { DialogFrame } from './dialog-frame';

export interface ConfirmDialogProps {
  /** Controlled open state. Omit it and pass `trigger` to let the dialog own it. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  /** The control that opens the dialog; focus returns to it on close. */
  trigger?: ReactNode;
  icon?: ReactNode;
  /** A question: "Delete Soil moisture regrid?" */
  title: string;
  /** One line under the title. */
  description?: string;
  /** Secondary detail behind the ⓘ in the title row, when one line is not enough. */
  help?: ReactNode;
  /** The verb on the confirm button: "Delete permanently". */
  confirmLabel: string;
  /** The confirm button's label while the confirmation runs: "Deleting…". */
  pendingLabel?: string;
  /** The safe button. For a destructive confirm, name what is kept: "Keep conversation". */
  cancelLabel?: string;
  /** `destructive` makes the confirm button red. Only for deleting or discarding. */
  tone?: 'default' | 'destructive';
  /**
   * Runs on the confirm button or Ctrl+Enter. A returned promise keeps the dialog
   * open and busy until it settles; it closes on success. Returning `false`, or a
   * rejected promise, keeps it open so the caller can show `error`.
   */
  onConfirm: () => unknown;
  /** Runs when the safe button is pressed (not on Esc or ×). */
  onCancel?: () => void;
  /** The confirmation is running elsewhere (a mutation): disable both buttons. */
  pending?: boolean;
  /** The confirm button is unavailable. */
  disabled?: boolean;
  /** Why the last attempt failed. A string renders as an alert line. */
  error?: ReactNode;
  /** A small body for the rare confirm that needs one (the target's path, a checkbox). */
  children?: ReactNode;
  /** A click on the backdrop closes the dialog. */
  dismissOnBackdrop?: boolean;
  /** Stack above popovers, for a confirmation opened from inside one. */
  layer?: 'task-confirmation';
  className?: string;
}

function isThenable(value: unknown): value is PromiseLike<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { then?: unknown }).then === 'function'
  );
}

/**
 * The one confirmation: a `DialogFrame` with a question, one line, the safe
 * button (focused, Esc) and the verb (Ctrl+Enter). Red only on a button that
 * deletes. While `onConfirm` runs the dialog stays open and cannot be dismissed.
 */
export const ConfirmDialog = memo(function ConfirmDialog({
  open,
  onOpenChange,
  trigger,
  icon,
  title,
  description,
  help,
  confirmLabel,
  pendingLabel,
  cancelLabel = 'Cancel',
  tone = 'default',
  onConfirm,
  onCancel,
  pending = false,
  disabled = false,
  error,
  children,
  dismissOnBackdrop,
  layer,
  className,
}: ConfirmDialogProps) {
  const [ownOpen, setOwnOpen] = useState(false);
  const [running, setRunning] = useState(false);
  const runningRef = useRef(false);
  const controlled = open !== undefined;
  const isOpen = controlled ? open : ownOpen;
  const busy = pending || running;

  const close = useCallback(() => {
    if (!controlled) setOwnOpen(false);
    onOpenChange?.(false);
  }, [controlled, onOpenChange]);

  const changeOpen = useCallback(
    (next: boolean) => {
      if (!next && (pending || runningRef.current)) return;
      if (!controlled) setOwnOpen(next);
      onOpenChange?.(next);
    },
    [controlled, onOpenChange, pending],
  );

  const confirm = useCallback(() => {
    if (disabled || pending || runningRef.current) return;
    let result: unknown;
    try {
      result = onConfirm();
    } catch {
      return;
    }
    if (!isThenable(result)) {
      if (result !== false) close();
      return;
    }
    runningRef.current = true;
    setRunning(true);
    const settle = (succeeded: boolean) => {
      runningRef.current = false;
      setRunning(false);
      if (succeeded) close();
    };
    result.then(
      (value) => settle(value !== false),
      () => settle(false),
    );
  }, [close, disabled, onConfirm, pending]);

  const errorLine =
    typeof error === 'string' ? (
      <p role="alert" className="text-[12.5px] text-destructive [overflow-wrap:anywhere]">
        {error}
      </p>
    ) : (
      error
    );
  const body =
    children || errorLine ? (
      <div className="grid min-w-0 gap-2">
        {children}
        {errorLine}
      </div>
    ) : null;

  return (
    <DialogFrame
      busy={busy}
      cancelLabel={cancelLabel}
      className={className}
      confirm={{
        label: busy && pendingLabel ? pendingLabel : confirmLabel,
        onConfirm: confirm,
        tone,
        disabled,
      }}
      description={description}
      dismissOnBackdrop={dismissOnBackdrop}
      help={help}
      icon={icon}
      layer={layer}
      onCancel={onCancel}
      onOpenChange={changeOpen}
      open={isOpen}
      role="alertdialog"
      title={title}
      trigger={trigger}
    >
      {body}
    </DialogFrame>
  );
});
