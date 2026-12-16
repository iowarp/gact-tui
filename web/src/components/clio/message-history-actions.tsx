import { GitForkIcon, LoaderCircleIcon, RewindIcon } from 'lucide-react';
import { useState } from 'react';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { FieldError } from '@/components/ui/field';
import { IconButton } from './primitives/icon-button';
import { t } from '@lingui/core/macro';

export interface ClioMessageHistoryActionsProps {
  forking?: boolean;
  rewinding?: boolean;
  onFork?: () => void | Promise<unknown>;
  onRewind?: () => void | Promise<unknown>;
  checkpoint?: CodeCheckpoint & { restore: (mode: CodeRewindMode) => Promise<void> };
}

type RewindOptions = { paired: boolean; files: boolean; summary?: boolean };
export type CodeRewindMode = keyof RewindOptions;
export type CodeCheckpoint = RewindOptions & { detail: string };

export function ClioMessageHistoryActions({
  forking,
  rewinding,
  onFork,
  onRewind,
  checkpoint,
}: ClioMessageHistoryActionsProps) {
  const [confirmingRewind, setConfirmingRewind] = useState(false);
  const [localPending, setLocalPending] = useState<'fork' | 'rewind'>();
  const [choice, choose] = useState<{ mode: CodeRewindMode; error?: string }>({ mode: 'paired' });

  const run = async (kind: 'fork' | 'rewind', action?: () => void | Promise<unknown>) => {
    if (!action) return false;
    setLocalPending(kind);
    try {
      await action();
      return true;
    } catch (failure) {
      const error = failure instanceof Error ? failure.message : String(failure);
      choose((current) => ({ ...current, error }));
      return false;
    } finally {
      setLocalPending(undefined);
    }
  };

  const forkPending = forking || localPending === 'fork';
  const rewindPending = rewinding || localPending === 'rewind';
  const rewind = checkpoint ? () => checkpoint.restore(choice.mode) : onRewind;

  if (!onFork && !rewind) return null;

  const confirmLabel = checkpoint ? t`Restore checkpoint` : t`Remove later messages`;
  const option = (value: CodeRewindMode, label: string) => (
    <label className="flex items-start gap-2">
      <input
        type="radio"
        name="rewind-mode"
        value={value}
        checked={choice.mode === value}
        disabled={checkpoint?.[value] === false}
        onChange={() => choose({ mode: value })}
      />
      {label}
    </label>
  );
  return (
    <>
      {onFork ? (
        <IconButton
          disabled={forkPending || rewindPending}
          icon={
            forkPending ? (
              <LoaderCircleIcon aria-hidden="true" className="motion-safe:animate-spin" />
            ) : (
              <GitForkIcon aria-hidden="true" />
            )
          }
          label={forkPending ? t`Forking into a new conversation` : t`Fork into a new conversation`}
          onClick={() => void run('fork', onFork)}
          size="sm"
          type="button"
        />
      ) : null}
      <IconButton
        disabled={!rewind || forkPending || rewindPending}
        icon={<RewindIcon aria-hidden="true" />}
        label={t`Rewind to here`}
        onClick={() => {
          choose({ mode: 'paired' });
          setConfirmingRewind(true);
        }}
        size="sm"
        type="button"
      />
      <AlertDialog onOpenChange={setConfirmingRewind} open={confirmingRewind}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              {checkpoint ? t`Restore this checkpoint?` : t`Rewind this conversation?`}
            </AlertDialogTitle>
            <AlertDialogDescription>
              {checkpoint
                ? t`Later work is kept in an archived continuation. Ignored files, running services and external shell effects are not restored.`
                : t`Remove every later message from this conversation. The selected message remains as the new end. Files and artifacts already created or edited are kept.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {checkpoint ? (
            <fieldset className="space-y-2 text-sm" disabled={rewindPending}>
              {option('paired', t`Restore files and conversation`)}
              {option('files', t`Restore files only; keep the current conversation`)}
              {option('summary', t`Restart from conversation excerpts; keep the current files`)}
              {checkpoint.detail && <p className="text-muted-foreground">{checkpoint.detail}</p>}
            </fieldset>
          ) : null}
          <FieldError>{choice.error}</FieldError>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={rewindPending}>{t`Cancel`}</AlertDialogCancel>
            <AlertDialogAction
              disabled={rewindPending || (choice.mode === 'paired' && checkpoint?.paired === false)}
              onClick={async (event) => {
                event.preventDefault();
                if (await run('rewind', rewind)) setConfirmingRewind(false);
              }}
              variant="destructive"
            >
              {rewindPending ? t`Rewinding…` : confirmLabel}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
