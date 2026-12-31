import { useState, type ReactNode } from 'react';
import {
  type AuthSignOutResponse,
  type AuthSubject,
  type AuthSubjectState,
  type SignInMethod,
} from '@clio/core/v3';
import {
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  Loader2Icon,
  LogInIcon,
  LogOutIcon,
} from 'lucide-react';
import { RefreshIcon } from '@clio/view-kit/react/icon-vocabulary';
import { Button } from '@clio/view-kit/react/button';
import { ExternalLink } from '@clio/view-kit/a2ui/external-link';
import { Field, FieldLabel } from '@clio/view-kit/react/field';
import { Input } from '@clio/view-kit/react/input';
import { useAuthSubject } from '@/hooks/use-auth-subject';
import { deviceVerificationUrl } from '@/lib/device-sign-in';
import { prepareLink } from '@/lib/open-link';
import { SecretStorePostureNotice } from './secret-store-posture-notice';
import { SignInErrorAlert } from './sign-in-error-alert';
import { StatusIndicator, type StatusTone } from '@clio/view-kit/react/status-indicator';
import { statusWordClass } from '@clio/view-kit/react/status-word-tone';
import { ph, t } from '@lingui/core/macro';

/** Map the 7 canonical auth states to one uniform status badge everywhere. */
// oxlint-disable-next-line react/only-export-components
export function authStatePresentation(state: AuthSubjectState): {
  tone: StatusTone;
  label: string;
} {
  switch (state) {
    case 'ready':
      return { tone: 'success', label: t`Ready` };
    case 'checking':
      return { tone: 'running', label: t`Checking…` };
    case 'signing_in':
      return { tone: 'running', label: t`Signing in…` };
    case 'failed':
      return { tone: 'error', label: t`Failed` };
    case 'expired':
      return { tone: 'warning', label: t`Expired` };
    case 'revoked':
      return { tone: 'error', label: t`Revoked` };
    case 'signed_out':
    default:
      return { tone: 'idle', label: t`Signed out` };
  }
}

export function UnifiedAuthStatusBadge({
  state,
  className,
}: {
  state: AuthSubjectState;
  className?: string;
}) {
  const { tone, label } = authStatePresentation(state);
  return (
    <span
      className={className ? `inline-flex items-center gap-1.5 ${className}` : 'inline-flex items-center gap-1.5'}
      data-auth-state={state}
      data-slot="unified-auth-status"
    >
      <StatusIndicator label={label} tone={tone} />
    </span>
  );
}

export interface UnifiedAuthControlProps {
  subjectId: string;
  /** Optional fallback label while the subject loads. */
  fallbackLabel?: string;
  /** Compact inline row mode or expanded setup panel mode. */
  variant?: 'panel' | 'row';
  /** Show the OS secret-store posture banner inside the panel. */
  showPostureNotice?: boolean;
  /** Optional extra context rendered above the controls. */
  headerExtra?: ReactNode;
  onReady?: (subject: AuthSubject) => void;
  onSignedOut?: (response: AuthSignOutResponse) => void;
}

/**
 * Single shared sign-in and status control for every CLIO auth subject:
 * model providers (ALCF Sophia, Anthropic, OpenAI, Codex, Claude, Copilot),
 * data-source accounts (Globus, NDP, GitHub, Google Drive, S3), Obsidian, and MCP.
 * Zero per-provider special cases: method and state drive all rendering.
 */
export function UnifiedAuthControl({
  subjectId,
  fallbackLabel,
  variant = 'panel',
  showPostureNotice = true,
  headerExtra,
  onReady,
  onSignedOut,
}: UnifiedAuthControlProps) {
  const { subject, isLoading, activeError, start, complete, cancel, check, signOut } =
    useAuthSubject(subjectId, { onReady, onSignedOut });

  const [pasteValue, setPasteValue] = useState('');
  const [apiKeyValue, setApiKeyValue] = useState('');
  const [fieldValues, setFieldValues] = useState<Record<string, string>>({});
  const [copiedCode, setCopiedCode] = useState(false);
  const [launchError, setLaunchError] = useState('');

  if (isLoading && !subject) {
    return (
      <div className="flex items-center gap-2 text-xs text-muted-foreground" role="status">
        <Loader2Icon aria-hidden="true" className="size-3.5 animate-spin" />
        <span>{t`Loading sign-in status…`}</span>
      </div>
    );
  }

  if (!subject) {
    return null;
  }

  const label = subject.label || fallbackLabel || subject.provider_id;
  const primaryMethod: SignInMethod = subject.methods[0] ?? 'none';
  const flow = subject.pending_flow;
  const isBusy =
    start.isPending ||
    complete.isPending ||
    cancel.isPending ||
    check.isPending ||
    signOut.isPending;

  const beginFlow = (method?: SignInMethod, options?: { external?: boolean; force?: boolean }) => {
    setLaunchError('');
    const chosen = method ?? primaryMethod;
    const shouldOpenBrowser = chosen === 'redirect_oauth' || chosen === 'paste_code';
    const prepared = shouldOpenBrowser ? prepareLink({ external: options?.external }) : undefined;
    start.mutate(
      { method: chosen, force: options?.force ?? true },
      {
        onSuccess: (updated) => {
          const url =
            updated.pending_flow?.authorization_url ||
            (updated.pending_flow?.verification_url && updated.pending_flow?.user_code
              ? deviceVerificationUrl(
                  updated.pending_flow.verification_url,
                  updated.pending_flow.user_code,
                )
              : '');
          if (prepared && url) {
            void prepared.open(url).catch((err: unknown) => {
              setLaunchError(
                err instanceof Error ? err.message : t`Could not open the sign-in page.`,
              );
            });
          } else {
            prepared?.cancel();
          }
        },
        onError: () => {
          prepared?.cancel();
        },
      },
    );
  };

  const submitPaste = () => {
    const trimmed = pasteValue.trim();
    if (!trimmed) return;
    complete.mutate(
      {
        flow_id: flow?.flow_id,
        paste: trimmed,
        code: trimmed,
        callback_url: trimmed,
        await_probe: false,
      },
      {
        onSuccess: () => setPasteValue(''),
      },
    );
  };

  const submitApiKey = () => {
    const trimmed = apiKeyValue.trim();
    if (!trimmed) return;
    complete.mutate(
      { api_key: trimmed, await_probe: false },
      {
        onSuccess: () => setApiKeyValue(''),
      },
    );
  };

  const submitCredentials = () => {
    complete.mutate(
      { fields: fieldValues, await_probe: false },
      {
        onSuccess: () => setFieldValues({}),
      },
    );
  };

  const copyUserCode = (code: string) => {
    void navigator.clipboard.writeText(code).then(() => {
      setCopiedCode(true);
      window.setTimeout(() => setCopiedCode(false), 1800);
    });
  };

  const isActionableSignedOut =
    subject.state === 'signed_out' ||
    subject.state === 'failed' ||
    subject.state === 'expired' ||
    subject.state === 'revoked';

  const errorBanner =
    activeError || (subject.state === 'failed' && subject.error_message)
      ? activeError || new Error(subject.error_message)
      : undefined;

  return (
    <section
      aria-label={t`${ph({ provider: label })} sign-in`}
      className={variant === 'panel' ? 'space-y-3 rounded-lg border p-4' : 'space-y-2'}
      data-auth-state={subject.state}
      data-auth-subject={subject.subject_id}
      data-slot="unified-auth-control"
    >
      {showPostureNotice && variant === 'panel' ? <SecretStorePostureNotice /> : null}
      {headerExtra}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-medium">{label}</span>
          <UnifiedAuthStatusBadge state={subject.state} />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {subject.state === 'ready' ? (
            <>
              <Button
                disabled={isBusy}
                onClick={() => check.mutate({ await_probe: false, force_refresh: true })}
                size="sm"
                type="button"
                variant="outline"
              >
                <RefreshIcon aria-hidden="true" className="size-3.5" />
                {t`Check`}
              </Button>
              {primaryMethod !== 'local' && primaryMethod !== 'none' ? (
                <Button
                  disabled={isBusy}
                  onClick={() => signOut.mutate()}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  <LogOutIcon aria-hidden="true" className="size-3.5" />
                  {signOut.isPending ? t`Signing out…` : t`Sign out`}
                </Button>
              ) : null}
            </>
          ) : null}
          {subject.state === 'checking' ? (
            <span className="text-xs text-muted-foreground" role="status">
              {t`Checking connection…`}
            </span>
          ) : null}
        </div>
      </div>

      {subject.state === 'ready' && subject.account_name ? (
        <p className="text-xs text-muted-foreground">
          {t`Signed in as ${ph({ account: subject.account_name })}`}
        </p>
      ) : null}

      {subject.state === 'expired' ? (
        <p className={`text-xs ${statusWordClass('warning')}`} role="status">
          {subject.error_message || t`Your sign-in expired. Sign in again to continue.`}
        </p>
      ) : null}

      {subject.state === 'revoked' ? (
        <p className="text-xs text-destructive" role="status">
          {subject.error_message || t`Access was revoked. Sign in again to continue.`}
        </p>
      ) : null}

      {!subject.configured && subject.setup_requirement ? (
        <p className="text-xs text-muted-foreground">{subject.setup_requirement}</p>
      ) : null}

      {subject.state === 'signing_in' && flow ? (
        <div className="space-y-2.5 rounded-md border bg-muted/30 p-3">
          {flow.instructions ? (
            <p className="text-xs text-muted-foreground">{flow.instructions}</p>
          ) : null}

          {flow.user_code ? (
            <div className="flex flex-wrap items-center gap-2">
              <code className="rounded bg-muted px-2 py-1 text-base font-semibold tracking-widest">
                {flow.user_code}
              </code>
              <Button
                onClick={() => copyUserCode(flow.user_code)}
                size="sm"
                type="button"
                variant="ghost"
              >
                {copiedCode ? (
                  <CheckIcon aria-hidden="true" className="size-3.5" />
                ) : (
                  <CopyIcon aria-hidden="true" className="size-3.5" />
                )}
                <span>{copiedCode ? t`Copied` : t`Copy`}</span>
              </Button>
              {flow.verification_url ? (
                <Button asChild size="sm" variant="outline">
                  <ExternalLink
                    href={deviceVerificationUrl(flow.verification_url, flow.user_code)}
                    signIn
                  >
                    <ExternalLinkIcon aria-hidden="true" className="size-3.5" />
                    {t`Enter the code`}
                  </ExternalLink>
                </Button>
              ) : null}
            </div>
          ) : null}

          {flow.authorization_url && !flow.user_code ? (
            <div className="flex flex-wrap items-center gap-2">
              <Button asChild size="sm" variant="outline">
                <ExternalLink
                  href={flow.authorization_url}
                  onClick={() => setLaunchError('')}
                  onOpenError={(err) =>
                    setLaunchError(
                      err instanceof Error ? err.message : t`Could not open the sign-in page.`,
                    )
                  }
                  signIn
                >
                  <ExternalLinkIcon aria-hidden="true" className="size-3.5" />
                  {t`Open sign-in page`}
                </ExternalLink>
              </Button>
            </div>
          ) : null}

          {flow.method === 'paste_code' || flow.method === 'redirect_oauth' ? (
            <form
              className="flex items-center gap-1.5"
              onSubmit={(event) => {
                event.preventDefault();
                submitPaste();
              }}
            >
              <Input
                aria-label={t`Authorization code or redirect URL`}
                autoComplete="one-time-code"
                className="h-8 text-xs"
                disabled={complete.isPending}
                onChange={(event) => setPasteValue(event.target.value)}
                placeholder={t`Paste the code or redirect URL here`}
                value={pasteValue}
              />
              <Button disabled={!pasteValue.trim() || complete.isPending} size="sm" type="submit">
                {complete.isPending ? t`Finishing…` : t`Finish`}
              </Button>
            </form>
          ) : null}

          <div className="flex flex-wrap items-center gap-2">
            <Button
              disabled={isBusy}
              onClick={() => beginFlow(flow.method, { force: true })}
              size="sm"
              type="button"
              variant="ghost"
            >
              {t`Start over`}
            </Button>
            <Button
              disabled={isBusy}
              onClick={() => cancel.mutate(flow.flow_id)}
              size="sm"
              type="button"
              variant="ghost"
            >
              {t`Cancel`}
            </Button>
          </div>
        </div>
      ) : null}

      {isActionableSignedOut && primaryMethod === 'api_key' ? (
        <form
          className="flex items-center gap-1.5"
          onSubmit={(event) => {
            event.preventDefault();
            submitApiKey();
          }}
        >
          <Input
            aria-label={t`API key`}
            autoComplete="off"
            className="h-8 text-xs"
            disabled={complete.isPending}
            onChange={(event) => setApiKeyValue(event.target.value)}
            placeholder={t`Paste API key`}
            type="password"
            value={apiKeyValue}
          />
          <Button disabled={!apiKeyValue.trim() || complete.isPending} size="sm" type="submit">
            {complete.isPending ? t`Saving…` : t`Save key`}
          </Button>
        </form>
      ) : null}

      {isActionableSignedOut && primaryMethod === 'credentials' ? (
        <form
          className="grid gap-2.5"
          onSubmit={(event) => {
            event.preventDefault();
            submitCredentials();
          }}
        >
          {subject.fields.map((spec) => (
            <Field key={spec.name}>
              <FieldLabel>{spec.label}</FieldLabel>
              <Input
                disabled={complete.isPending}
                onChange={(event) =>
                  setFieldValues((prev) => ({ ...prev, [spec.name]: event.target.value }))
                }
                placeholder={spec.placeholder}
                required={spec.required}
                type={spec.secret ? 'password' : 'text'}
                value={fieldValues[spec.name] ?? ''}
              />
            </Field>
          ))}
          <Button className="w-fit" disabled={complete.isPending} size="sm" type="submit">
            {complete.isPending ? t`Signing in…` : t`Sign in`}
          </Button>
        </form>
      ) : null}

      {isActionableSignedOut &&
      (primaryMethod === 'redirect_oauth' ||
        primaryMethod === 'paste_code' ||
        primaryMethod === 'device_code') ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            disabled={isBusy || !subject.configured}
            onClick={(event) => beginFlow(primaryMethod, { external: event.shiftKey, force: true })}
            size="sm"
            type="button"
          >
            <LogInIcon aria-hidden="true" className="size-3.5" />
            {start.isPending
              ? t`Starting sign-in…`
              : subject.state === 'expired' || subject.state === 'revoked'
                ? t`Sign in again`
                : t`Sign in`}
          </Button>
        </div>
      ) : null}

      {launchError ? (
        <p className="text-xs text-destructive" role="alert">
          {launchError}
        </p>
      ) : null}

      {errorBanner ? <SignInErrorAlert error={errorBanner} /> : null}
    </section>
  );
}
