import { DeleteIcon, EditIcon, MoreIcon } from '@clio/view-kit/react/icon-vocabulary';
import { useState, type FormEvent } from 'react';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@clio/view-kit/react/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@clio/view-kit/react/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@clio/view-kit/react/dropdown-menu';
import { Field, FieldError, FieldLabel } from '@clio/view-kit/react/field';
import { Input } from '@clio/view-kit/react/input';
import { safeConnectionRemovalError } from '@/lib/connection';
import type { RenameConnectionResult } from '@/providers/connection-provider';
import { deployNameError, isSameKnownService, type KnownServiceName } from './deploy-name';
import { ph, t } from '@lingui/core/macro';

/** One known service's row actions: rename it, or forget it on this device. */
export function KnownServiceActions({
  canForget,
  known,
  name,
  onActionOpen,
  onForget,
  onRename,
  service,
}: {
  /** Only saved rows on this device can be forgotten; managed and discovered rows cannot. */
  canForget: boolean;
  known: readonly KnownServiceName[];
  name: string;
  onActionOpen?: () => void;
  onForget: () => Promise<void>;
  onRename: (name: string) => RenameConnectionResult | void;
  service: KnownServiceName;
}) {
  const [renaming, setRenaming] = useState(false);
  const [forgetting, setForgetting] = useState(false);
  const [forgettingPending, setForgettingPending] = useState(false);
  const [forgetError, setForgetError] = useState<string>();
  const [draft, setDraft] = useState(name);
  const [error, setError] = useState<string>();

  const save = (event: FormEvent) => {
    event.preventDefault();
    // The dialog is portalled, but React still bubbles its submit to the
    // connect page's own form around this row; it must not connect.
    event.stopPropagation();
    const invalid = deployNameError(draft, known, (other) => isSameKnownService(other, service));
    setError(invalid);
    if (invalid) return;
    const result = onRename(draft.trim());
    if (result && !result.ok) {
      setError(result.error);
      return;
    }
    setRenaming(false);
  };

  const confirmForget = async () => {
    if (forgettingPending) return;
    setForgettingPending(true);
    setForgetError(undefined);
    try {
      await onForget();
      setForgetting(false);
    } catch (failure) {
      setForgetError(
        safeConnectionRemovalError(failure, t`Could not remove ${ph({ target: name })}`),
      );
    } finally {
      setForgettingPending(false);
    }
  };

  return (
    <>
      <DropdownMenu
        onOpenChange={(open) => {
          if (open) onActionOpen?.();
        }}
      >
        <DropdownMenuTrigger asChild>
          <Button
            aria-label={t`Service actions for ${name}`}
            className="mr-1"
            size="icon-sm"
            type="button"
            variant="ghost"
          >
            <MoreIcon aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-52">
          <DropdownMenuItem
            onSelect={() => {
              onActionOpen?.();
              setDraft(name);
              setError(undefined);
              setRenaming(true);
            }}
          >
            <EditIcon aria-hidden="true" /> {t`Rename`}
          </DropdownMenuItem>
          {canForget ? (
            <DropdownMenuItem
              onSelect={() => {
                onActionOpen?.();
                setForgetError(undefined);
                setForgetting(true);
              }}
              variant="destructive"
            >
              <DeleteIcon aria-hidden="true" /> {t`Forget on this device`}
            </DropdownMenuItem>
          ) : null}
        </DropdownMenuContent>
      </DropdownMenu>

      <Dialog onOpenChange={setRenaming} open={renaming}>
        <DialogContent className="sm:max-w-sm">
          <form className="grid gap-4" onSubmit={save}>
            <DialogHeader>
              <DialogTitle>{t`Rename ${name}`}</DialogTitle>
              <DialogDescription className="sr-only">
                {t`The name shown for this service on this device.`}
              </DialogDescription>
            </DialogHeader>
            <Field data-invalid={Boolean(error) || undefined}>
              <FieldLabel htmlFor="known-service-name">{t`Name`}</FieldLabel>
              <Input
                aria-invalid={Boolean(error)}
                autoComplete="off"
                autoFocus
                id="known-service-name"
                onChange={(event) => {
                  setDraft(event.target.value);
                  setError(undefined);
                }}
                value={draft}
              />
              {error ? <FieldError>{error}</FieldError> : null}
            </Field>
            <DialogFooter>
              <Button onClick={() => setRenaming(false)} type="button" variant="outline">
                {t`Cancel`}
              </Button>
              <Button type="submit">{t`Save`}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <AlertDialog
        onOpenChange={(open) => {
          if (!open && forgettingPending) return;
          setForgetting(open);
          if (!open) setForgetError(undefined);
        }}
        open={forgetting}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t`Forget ${name}?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {t`It is removed from this device’s list. The service itself keeps running.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {forgetError ? (
            <p className="text-sm text-destructive" role="alert">
              {forgetError}
            </p>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={forgettingPending}>{t`Cancel`}</AlertDialogCancel>
            <Button
              disabled={forgettingPending}
              onClick={() => void confirmForget()}
              type="button"
              variant="destructive"
            >
              {forgettingPending ? t`Removing…` : t`Forget`}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
