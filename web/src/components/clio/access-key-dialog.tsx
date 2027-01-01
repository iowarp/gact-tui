import { useEffect, useRef, useState, type FormEvent } from 'react';
import { ph, t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { Button } from '@clio/view-kit/react/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@clio/view-kit/react/dialog';
import { Input } from '@clio/view-kit/react/input';
import { redeemSignInCode, signInCode } from '@/lib/access-key';
import { normalizeEndpoint } from '@/lib/connection';
import { vocab } from '@/lib/brand-vocabulary';
import { ACCESS_KEY_NEEDED } from '@/lib/transport/access-key-store';
import { inTauri } from '@/lib/transport/tauri-runtime';
import { useConnectionSettings } from '@/providers/connection-provider';

/**
 * Asks for the service's access key in a browser that has none, such as one opened by hand at
 * the service's address. The desktop app and `clio web` bring the key themselves.
 */
export function AccessKeyDialog() {
  const { connect, getCurrentSettings } = useConnectionSettings();
  const [open, setOpen] = useState(false);
  const [given, setGiven] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  /** The connection the person closed the question for; it is not asked again. */
  const dismissed = useRef<string>(undefined);

  useEffect(() => {
    if (inTauri()) return;
    const ask = (event: Event) => {
      const { endpoint, token } = getCurrentSettings();
      const refused = (event as CustomEvent<string>).detail;
      if (normalizeEndpoint(refused) !== normalizeEndpoint(endpoint)) return;
      if (dismissed.current === `${endpoint}\n${token ?? ''}`) return;
      setOpen(true);
    };
    window.addEventListener(ACCESS_KEY_NEEDED, ask);
    return () => window.removeEventListener(ACCESS_KEY_NEEDED, ask);
  }, [getCurrentSettings]);

  const close = () => {
    const { endpoint, token } = getCurrentSettings();
    dismissed.current = `${endpoint}\n${token ?? ''}`;
    setOpen(false);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const text = given.trim();
    if (!text) return;
    setBusy(true);
    setProblem(undefined);
    try {
      const settings = getCurrentSettings();
      const code = signInCode(text);
      const token = code ? await redeemSignInCode(settings.endpoint, code) : text;
      const answer = token
        ? await fetch(`${normalizeEndpoint(settings.endpoint)}/v1/capabilities`, {
            headers: { Authorization: `Bearer ${token}` },
          })
        : undefined;
      if (!token || answer?.status === 401) {
        setProblem(
          code
            ? t`This link was used already or is too old. Get a new one.`
            : t`This is not the access key of this ${ph({ product: vocab.product })}.`,
        );
        return;
      }
      await connect({ ...settings, token });
      setGiven('');
      setOpen(false);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog onOpenChange={(next) => (next ? setOpen(true) : close())} open={open}>
      <DialogContent>
        <form className="contents" onSubmit={(event) => void submit(event)}>
          <DialogHeader>
            <DialogTitle>{t`This page needs its link`}</DialogTitle>
            <DialogDescription>
              <Trans>
                This page has no access to the service. In a terminal on its computer, run{' '}
                <code>clio-agent web-link</code>, then open the link it prints or paste it here. It
                works once.
              </Trans>
            </DialogDescription>
          </DialogHeader>
          <Input
            aria-invalid={problem ? true : undefined}
            aria-label={t`Link or access key`}
            autoComplete="off"
            autoFocus
            onChange={(event) => setGiven(event.target.value)}
            placeholder={t`Link or access key`}
            type="password"
            value={given}
          />
          {problem ? (
            <p className="text-sm text-destructive" role="alert">
              {problem}
            </p>
          ) : null}
          <DialogFooter>
            <Button disabled={busy || !given.trim()} type="submit">
              {t`Open`}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
