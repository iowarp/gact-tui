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
import { Button } from '@clio/view-kit/react/button';
import { FieldError } from '@clio/view-kit/react/field';
import type { CodeCheckpoint } from '@/lib/external-agents';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { t } from '@lingui/core/macro';

type RestoreMode = Exclude<keyof CodeCheckpoint, 'detail'>;

export interface ClioMessageHistoryActionsProps {
  forking?: boolean;
  rewinding?: boolean;
  onFork?: () => void | Promise<unknown>;
  onRewind?: () => void | Promise<unknown>;
  checkpoint?: CodeCheckpoint & { restore: (mode: RestoreMode) => Promise<unknown> };
}

function RewindActionControl({
  checkpoint,
  onRewind,
  disabled,
  rewindPending,
  onRunRewind,
}: {
  checkpoint?: ClioMessageHistoryActionsProps['checkpoint'];
  onRewind?: ClioMessageHistoryActionsProps['onRewind'];
  disabled: boolean;
  rewindPending: boolean;
  onRunRewind: (action: () => void | Promise<unknown>) => Promise<void>;
}) {
  const [confirmingRewind, setConfirmingRewind] = useState(false);
  const [mode, setMode] = useState<RestoreMode>('paired');
  const [error, setError] = useState<string>();

  const rewind = checkpoint ? () => checkpoint.restore(mode) : onRewind;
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
      <IconButton
        disabled={!rewind || disabled}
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
        onOpenChange={(open) => {
          setConfirmingRewind(open);
          if (!open) {
            setMode('paired');
            setError(undefined);
          }
        }}
        open={confirmingRewind}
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
                if (!rewind) return;
                void onRunRewind(rewind)
                  .then(() => {
                    setConfirmingRewind(false);
                  })
                  .catch((failure: unknown) => {
                    if (checkpoint) {
                      setError(failure instanceof Error ? failure.message : String(failure));
                    }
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

export function ClioMessageHistoryActions({
  forking,
  rewinding,
  onFork,
  onRewind,
  checkpoint,
}: ClioMessageHistoryActionsProps) {
  const [localPending, setLocalPending] = useState<'fork' | 'rewind'>();
  const hasRewind = Boolean(checkpoint || onRewind);

  const run = async (kind: 'fork' | 'rewind', action?: () => void | Promise<unknown>) => {
    if (!action) return;
    setLocalPending(kind);
    try {
      await action();
    } finally {
      setLocalPending(undefined);
    }
  };

  const forkPending = forking || localPending === 'fork';
  const rewindPending = rewinding || localPending === 'rewind';

  if (!onFork && !hasRewind) return null;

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
          onClick={() => void run('fork', onFork).catch(() => undefined)}
          size="sm"
          type="button"
        />
      ) : null}
      {hasRewind ? (
        <RewindActionControl
          checkpoint={checkpoint}
          disabled={forkPending || rewindPending}
          onRewind={onRewind}
          onRunRewind={(action) => run('rewind', action)}
          rewindPending={rewindPending}
        />
      ) : (
        <IconButton
          disabled
          icon={<RewindIcon aria-hidden="true" />}
          label={t`Rewind to here`}
          size="sm"
          type="button"
        />
      )}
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
