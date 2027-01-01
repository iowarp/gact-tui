import { TransportError } from '@clio/core/v3';
import { LockIcon, TriangleAlertIcon } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { Input } from '@clio/view-kit/react/input';
import { Label } from '@clio/view-kit/react/label';
import {
  useResetAuthVault,
  useSetupAuthVault,
  useTurnOffAuthVault,
  useUnlockAuthVault,
} from '@/hooks/use-auth-posture';
import { vocab } from '@/lib/brand-vocabulary';
import { DialogFrame } from '@clio/view-kit/react/dialog-frame';
import { ph, t } from '@lingui/core/macro';

export type EncryptedVaultDialogMode = 'setup' | 'unlock' | 'turn-off';

export interface EncryptedVaultDialogProps {
  mode: EncryptedVaultDialogMode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onComplete?: () => void;
}

function httpStatus(error: unknown): number | undefined {
  if (error instanceof TransportError) return error.status;
  if (error && typeof error === 'object' && 'status' in error && typeof error.status === 'number') {
    return error.status;
  }
  return undefined;
}

function readableErrorMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message.trim() : '';
  // Guard against surfacing opaque machine tokens without spaces.
  return raw && /\s/.test(raw) ? raw : '';
}

function unlockErrorMessage(error: unknown): string {
  const status = httpStatus(error);
  const raw = error instanceof Error ? error.message : String(error ?? '');
  const lower = raw.toLowerCase();
  if (
    status === 401 ||
    lower.includes('401') ||
    lower.includes('invalid') ||
    lower.includes('passphrase')
  ) {
    return t`That passphrase did not unlock the vault. Check it and try again.`;
  }
  if (status === 409 || lower.includes('409') || lower.includes('policy')) {
    return t`Your organization's policy blocks unlocking the encrypted vault on this device.`;
  }
  return readableErrorMessage(error) || t`Could not unlock the credential vault.`;
}

function setupErrorMessage(error: unknown): string {
  const status = httpStatus(error);
  const raw = error instanceof Error ? error.message : String(error ?? '');
  const lower = raw.toLowerCase();
  if (
    status === 409 ||
    lower.includes('409') ||
    lower.includes('policy') ||
    lower.includes('not allowed')
  ) {
    return t`An encrypted vault cannot be set up with the current storage settings.`;
  }
  return readableErrorMessage(error) || t`Could not set up the encrypted vault.`;
}

function resetErrorMessage(error: unknown): string {
  const status = httpStatus(error);
  const raw = error instanceof Error ? error.message : String(error ?? '');
  const lower = raw.toLowerCase();
  if (status === 409 || lower.includes('409') || lower.includes('policy')) {
    return t`Your organization's policy blocks resetting the encrypted vault on this device.`;
  }
  return readableErrorMessage(error) || t`Could not reset the encrypted vault.`;
}

/**
 * Shared dialog (centered on desktop, bottom sheet below 600 px) for setting
 * up, unlocking, turning off, or resetting CLIO's passphrase-protected encrypted vault.
 * Mounted only while open so closed rows and notices carry zero dialog overhead.
 */
export function EncryptedVaultDialog({
  mode,
  open,
  onOpenChange,
  onComplete,
}: EncryptedVaultDialogProps) {
  const [passphrase, setPassphrase] = useState('');
  const [confirmPassphrase, setConfirmPassphrase] = useState('');
  const [errorText, setErrorText] = useState<string | null>(null);
  const [resetConfirming, setResetConfirming] = useState(false);

  const setup = useSetupAuthVault();
  const unlock = useUnlockAuthVault();
  const reset = useResetAuthVault();
  const turnOff = useTurnOffAuthVault();

  const handleClose = (nextOpen: boolean) => {
    if (!nextOpen) {
      setPassphrase('');
      setConfirmPassphrase('');
      setErrorText(null);
      setResetConfirming(false);
      setup.reset();
      unlock.reset();
      reset.reset();
      turnOff.reset();
    }
    onOpenChange(nextOpen);
  };

  if (mode === 'setup') {
    const mismatch = confirmPassphrase.length > 0 && passphrase !== confirmPassphrase;
    const canSubmit =
      passphrase.length > 0 &&
      confirmPassphrase.length > 0 &&
      passphrase === confirmPassphrase &&
      !setup.isPending;

    const submitSetup = () => {
      if (!passphrase) {
        setErrorText(t`Enter a passphrase.`);
        return;
      }
      if (passphrase !== confirmPassphrase) {
        setErrorText(t`Passphrases do not match.`);
        return;
      }
      setErrorText(null);
      setup.mutate(passphrase, {
        onSuccess: () => {
          handleClose(false);
          onComplete?.();
        },
        onError: (error) => {
          setErrorText(setupErrorMessage(error));
        },
      });
    };

    const handleSetupSubmit = (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (!setup.isPending) submitSetup();
    };

    const visibleError = mismatch ? t`Passphrases do not match.` : errorText;

    return (
      <DialogFrame
        bodyInset="title"
        cancelLabel={t`Cancel`}
        confirm={{
          label: t`Set up vault`,
          pendingLabel: t`Setting up…`,
          pending: setup.isPending,
          disabled: !canSubmit,
          onConfirm: submitSetup,
        }}
        contentProps={{ 'data-vault-dialog-mode': 'setup' }}
        description={t`Protect saved sign-ins on this computer with a passphrase. Any sign-ins in the plain file will be moved into the vault.`}
        icon={<LockIcon aria-hidden="true" className="size-4 text-muted-foreground" />}
        onOpenChange={handleClose}
        open={open}
        title={t`Use an encrypted vault`}
      >
        <form className="grid gap-3" onSubmit={handleSetupSubmit}>
          <div className="grid gap-1.5">
            <Label htmlFor="clio-vault-setup-passphrase">{t`Passphrase`}</Label>
            <Input
              autoComplete="new-password"
              data-initial-focus=""
              disabled={setup.isPending}
              id="clio-vault-setup-passphrase"
              onChange={(event) => {
                setPassphrase(event.target.value);
                if (errorText) setErrorText(null);
              }}
              placeholder={t`Create passphrase`}
              type="password"
              value={passphrase}
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="clio-vault-setup-confirm">{t`Confirm passphrase`}</Label>
            <Input
              autoComplete="new-password"
              disabled={setup.isPending}
              id="clio-vault-setup-confirm"
              onChange={(event) => {
                setConfirmPassphrase(event.target.value);
                if (errorText) setErrorText(null);
              }}
              placeholder={t`Re-enter passphrase`}
              type="password"
              value={confirmPassphrase}
            />
          </div>
          <p
            className="text-xs leading-relaxed text-muted-foreground"
            data-slot="vault-setup-recovery-note"
          >
            {t`You will need this passphrase after each restart. ${ph({ product: vocab.product })} cannot recover it if you forget it.`}
          </p>
          {visibleError ? (
            <p className="text-xs leading-relaxed text-destructive" role="alert">
              {visibleError}
            </p>
          ) : null}
          <button aria-hidden="true" className="sr-only" tabIndex={-1} type="submit" />
        </form>
      </DialogFrame>
    );
  }

  if (mode === 'turn-off') {
    const submitTurnOff = () => {
      setErrorText(null);
      turnOff.mutate(undefined, {
        onSuccess: () => {
          handleClose(false);
          onComplete?.();
        },
        onError: (error) => {
          setErrorText(readableErrorMessage(error) || t`Could not turn off the encrypted vault.`);
        },
      });
    };

    return (
      <DialogFrame
        alert
        bodyInset="title"
        cancelLabel={t`Cancel`}
        confirm={{
          label: t`Turn off vault`,
          pendingLabel: t`Turning off…`,
          pending: turnOff.isPending,
          onConfirm: submitTurnOff,
        }}
        contentProps={{ 'data-vault-dialog-mode': 'turn-off' }}
        description={t`Saved sign-ins and API keys move out of the vault and stay on this computer. The passphrase is no longer needed.`}
        icon={<LockIcon aria-hidden="true" className="size-4 text-muted-foreground" />}
        onOpenChange={handleClose}
        open={open}
        title={t`Turn off the encrypted vault?`}
      >
        <div className="grid gap-3">
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t`They go to the system credential store. Where there is none, they go to an unencrypted file that other programs on your account could read.`}
          </p>
          {errorText ? (
            <p className="text-xs leading-relaxed text-destructive" role="alert">
              {errorText}
            </p>
          ) : null}
        </div>
      </DialogFrame>
    );
  }

  if (resetConfirming) {
    const submitReset = () => {
      setErrorText(null);
      reset.mutate(undefined, {
        onSuccess: () => {
          handleClose(false);
          onComplete?.();
        },
        onError: (error) => {
          setErrorText(resetErrorMessage(error));
        },
      });
    };

    return (
      <DialogFrame
        alert
        bodyInset="title"
        cancelLabel={t`Cancel`}
        confirm={{
          label: t`Reset vault`,
          pendingLabel: t`Resetting…`,
          pending: reset.isPending,
          tone: 'destructive',
          onConfirm: submitReset,
        }}
        contentProps={{ 'data-vault-dialog-mode': 'reset' }}
        description={t`Resetting the vault deletes it and removes all saved sign-ins and API keys on this computer.`}
        footerStart={
          <Button
            className="h-auto px-1.5 py-1 text-xs text-muted-foreground hover:text-foreground"
            data-footer-action=""
            data-slot="vault-reset-back"
            disabled={reset.isPending}
            onClick={() => {
              setErrorText(null);
              setResetConfirming(false);
            }}
            size="sm"
            type="button"
            variant="ghost"
          >
            {t`Back`}
          </Button>
        }
        icon={<TriangleAlertIcon aria-hidden="true" className="size-4 text-destructive" />}
        onOpenChange={handleClose}
        open={open}
        title={t`Reset encrypted vault?`}
      >
        <div className="grid gap-3">
          <p className="text-xs leading-relaxed text-muted-foreground">
            {t`You will need to sign in again to your accounts, providers, and tools. This cannot be undone.`}
          </p>
          {errorText ? (
            <p className="text-xs leading-relaxed text-destructive" role="alert">
              {errorText}
            </p>
          ) : null}
        </div>
      </DialogFrame>
    );
  }

  const submitUnlock = () => {
    if (!passphrase) {
      setErrorText(t`Enter your vault passphrase.`);
      return;
    }
    setErrorText(null);
    unlock.mutate(passphrase, {
      onSuccess: () => {
        handleClose(false);
        onComplete?.();
      },
      onError: (error) => {
        setErrorText(unlockErrorMessage(error));
      },
    });
  };

  const handleUnlockSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!unlock.isPending) submitUnlock();
  };

  return (
    <DialogFrame
      bodyInset="title"
      cancelLabel={t`Cancel`}
      confirm={{
        label: t`Unlock vault`,
        pendingLabel: t`Unlocking…`,
        pending: unlock.isPending,
        disabled: !passphrase,
        onConfirm: submitUnlock,
      }}
      contentProps={{ 'data-vault-dialog-mode': 'unlock' }}
      description={t`Enter your vault passphrase to read and save sign-ins for this session.`}
      footerStart={
        <Button
          className="h-auto px-1.5 py-1 text-xs text-muted-foreground hover:text-foreground"
          data-footer-action=""
          data-slot="vault-forgot-passphrase"
          disabled={unlock.isPending}
          onClick={() => {
            setErrorText(null);
            setResetConfirming(true);
          }}
          size="sm"
          type="button"
          variant="ghost"
        >
          {t`Forgot passphrase?`}
        </Button>
      }
      icon={<LockIcon aria-hidden="true" className="size-4 text-muted-foreground" />}
      onOpenChange={handleClose}
      open={open}
      title={t`Unlock credential vault`}
    >
      <form className="grid gap-3" onSubmit={handleUnlockSubmit}>
        <div className="grid gap-1.5">
          <Label htmlFor="clio-vault-passphrase">{t`Vault passphrase`}</Label>
          <Input
            autoComplete="current-password"
            data-initial-focus=""
            disabled={unlock.isPending}
            id="clio-vault-passphrase"
            onChange={(event) => {
              setPassphrase(event.target.value);
              if (errorText) setErrorText(null);
            }}
            placeholder={t`Enter passphrase`}
            type="password"
            value={passphrase}
          />
        </div>
        {errorText ? (
          <p className="text-xs leading-relaxed text-destructive" role="alert">
            {errorText}
          </p>
        ) : null}
        <button aria-hidden="true" className="sr-only" tabIndex={-1} type="submit" />
      </form>
    </DialogFrame>
  );
}
