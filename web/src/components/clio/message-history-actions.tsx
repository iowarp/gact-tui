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
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { FieldError } from '@/components/ui/field';
import type { CodeCheckpoint } from '@/lib/external-agents';
import { IconButton } from './primitives/icon-button';
import { t } from '@lingui/core/macro';

type RestoreMode = Exclude<keyof CodeCheckpoint, 'detail'>;

export interface ClioMessageHistoryActionsProps {
  forking?: boolean;
  rewinding?: boolean;
  onFork?: () => void | Promise<unknown>;
  onRewind?: () => void | Promise<unknown>;
  checkpoint?: CodeCheckpoint & { restore: (mode: RestoreMode) => Promise<unknown> };
}

export function ClioMessageHistoryActions({
  forking,
  rewinding,
  onFork,
  onRewind,
  checkpoint,
}: ClioMessageHistoryActionsProps) {
  const [confirmingRewind, setConfirmingRewind] = useState(false);
  const [localPending, setLocalPending] = useState<'fork' | 'rewind'>();
  const [mode, setMode] = useState<RestoreMode>('paired');
  const [error, setError] = useState<string>();

  const run = async (kind: 'fork' | 'rewind', action?: () => void | Promise<unknown>) => {
    if (!action) return false;
    setLocalPending(kind);
    try {
      await action();
      return true;
    } catch (failure) {
      if (checkpoint && kind === 'rewind') {
        setError(failure instanceof Error ? failure.message : String(failure));
      }
      return false;
    } finally {
      setLocalPending(undefined);
    }
  };

  const forkPending = forking || localPending === 'fork';
  const rewindPending = rewinding || localPending === 'rewind';

  const rewind = checkpoint ? () => checkpoint.restore(mode) : onRewind;
  if (!onFork && !rewind) return null;

  const confirmLabel = checkpoint ? t`Restore checkpoint` : t`Remove later messages`;
  const option = (value: RestoreMode, label: string) => (
    <label className="flex items-start gap-2">
      <input
        type="radio"
        name="rewind-mode"
        value={value}
        checked={mode === value}
        disabled={!checkpoint?.[value]}
        onChange={() => {
          setMode(value);
          setError(undefined);
        }}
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
          setMode('paired');
          setError(undefined);
          setConfirmingRewind(true);
        }}
        size="sm"
        type="button"
      />
      <AlertDialog
        onOpenChange={setConfirmingRewind}
        open={confirmingRewind && Boolean(rewind)}
      >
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
              <FieldError>{error}</FieldError>
            </fieldset>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={rewindPending}>{t`Cancel`}</AlertDialogCancel>
            <AlertDialogAction
              disabled={!rewind || rewindPending || checkpoint?.[mode] === false}
              onClick={(event) => {
                event.preventDefault();
                void run('rewind', rewind).then((succeeded) => {
                  if (succeeded) setConfirmingRewind(false);
                });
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

export function CheckpointRecovery({
  disabled,
  onRecover,
}: {
  disabled: boolean;
  onRecover: () => void;
}) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button className="self-center" disabled={disabled} size="sm" variant="outline">
          {t`Recover interrupted rewind`}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t`Recover interrupted rewind`}</AlertDialogTitle>
          <AlertDialogDescription>
            {t`Restore the conversation and any affected files to their state before the interrupted rewind.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t`Cancel`}</AlertDialogCancel>
          <AlertDialogAction disabled={disabled} onClick={onRecover} variant="destructive">
            {t`Restore`}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
