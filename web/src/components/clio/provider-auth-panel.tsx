import type { ProviderAuthStart, ProviderAuthStatus } from '@clio/core/v3';
import { CheckIcon, CopyIcon, ExternalLinkIcon } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { ExternalLink } from '@clio/view-kit/a2ui/external-link';
import { Input } from '@clio/view-kit/react/input';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@clio/view-kit/react/tooltip';
import { deviceVerificationUrl } from '@/lib/device-sign-in';
import { signInBrowserTooltip } from '@/lib/open-link';
import { InfoTip } from '@clio/view-kit/react/info-tip';
import { UnifiedAuthControl } from './unified-auth-control';
import { t } from '@lingui/core/macro';

interface ProviderAuthPanelProps {
  /** Optional unified auth subject id (`model:<preset_id>`). */
  subjectId?: string;
  providerLabel: string;
  authFlow: ProviderAuthStart;
  authPaste: string;
  onPasteChange: (value: string) => void;
  onComplete: () => void;
  completePending: boolean;
  completeError?: string;
  launchError: string;
  onLaunchError: (message: string) => void;
  onStartOver?: (options?: { external?: boolean }) => void;
  startOverPending?: boolean;
  /** Kept for callers; the running steps already say the flow is waiting. */
  pollingState?: ProviderAuthStatus['state'];
}

/**
 * The hand-off while a log in waits for the person: whichever methods the
 * generic provider sign-in API's `start` response offers (SPEC §6.12:
 * `browser`/`device`, either or both), plus the paste fallback every method
 * races against. Compact by design -- it sits under the running steps, which
 * already say it is waiting. Shared by every subscription / OAuth provider,
 * so a new one needs no new UI, only a backend adapter.
 */
export function ProviderAuthPanel({
  subjectId,
  providerLabel,
  authFlow,
  authPaste,
  onPasteChange,
  onComplete,
  completePending,
  completeError,
  launchError,
  onLaunchError,
  onStartOver,
  startOverPending = false,
}: ProviderAuthPanelProps) {
  const { browser, device } = authFlow;
  const [copied, setCopied] = useState(false);
  if (subjectId && !authFlow.browser && !authFlow.device) {
    return (
      <UnifiedAuthControl
        fallbackLabel={providerLabel}
        showPostureNotice={false}
        subjectId={subjectId}
        variant="row"
      />
    );
  }
  const deviceHref = device
    ? deviceVerificationUrl(device.verification_url, device.user_code)
    : '';
  const copyDeviceCode = () => {
    if (!device) return;
    void navigator.clipboard.writeText(device.user_code).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    });
  };
  return (
    <div
      aria-label={t`Complete ${providerLabel} sign-in`}
      className="flex w-full max-w-md flex-col gap-2"
      data-slot="provider-auth-panel"
      role="group"
    >
      {device ? (
        <div className="flex flex-wrap items-center gap-2">
          <code className="rounded bg-muted px-2 py-1 text-base font-semibold tracking-widest">
            {device.user_code}
          </code>
          <Button
            aria-label={copied ? t`Code copied` : t`Copy code`}
            onClick={copyDeviceCode}
            size="sm"
            variant="ghost"
          >
            {copied ? (
              <CheckIcon aria-hidden="true" className="size-3.5" />
            ) : (
              <CopyIcon aria-hidden="true" className="size-3.5" />
            )}
            <span>{copied ? t`Copied` : t`Copy`}</span>
          </Button>
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button asChild size="sm" variant="outline">
                  <ExternalLink signIn href={deviceHref}>
                    <ExternalLinkIcon data-icon="inline-start" />
                    {t`Enter the code`}
                  </ExternalLink>
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" className="max-w-xs text-xs">
                {signInBrowserTooltip()}
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
        </div>
      ) : null}
      {browser ? (
        <div className="flex items-center gap-1.5">
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <Button asChild size="sm" variant="outline">
                  <ExternalLink
                    signIn
                    href={browser.authorization_url}
                    onClick={() => onLaunchError('')}
                    onOpenError={(error) =>
                      onLaunchError(
                        error instanceof Error ? error.message : t`Could not open the sign-in page.`,
                      )
                    }
                  >
                    <ExternalLinkIcon data-icon="inline-start" />
                    {t`Open sign-in page`}
                  </ExternalLink>
                </Button>
              </TooltipTrigger>
              <TooltipContent side="top" className="max-w-xs text-xs">
                {signInBrowserTooltip()}
              </TooltipContent>
            </Tooltip>
          </TooltipProvider>
          {browser.loopback_unavailable_reason ? (
            <InfoTip label={t`Automatic sign-in unavailable`}>
              {t`Automatic sign-in isn't available right now (the local port is busy). Paste the redirect URL below once you finish in the browser.`}
            </InfoTip>
          ) : null}
        </div>
      ) : null}
      {launchError ? <p className="text-xs text-destructive">{launchError}</p> : null}
      <form
        className="flex items-center gap-1.5"
        onSubmit={(event) => {
          event.preventDefault();
          if (authPaste.trim() && !completePending) onComplete();
        }}
      >
        <Input
          aria-label={t`Redirect URL or code`}
          autoComplete="one-time-code"
          className="h-7 text-xs"
          id="provider-auth-paste"
          onChange={(event) => onPasteChange(event.target.value)}
          placeholder={t`Didn't finish? Paste the address or code here`}
          value={authPaste}
        />
        <Button disabled={!authPaste.trim() || completePending} size="sm" type="submit">
          {completePending ? t`Finishing…` : t`Finish`}
        </Button>
      </form>
      {completeError ? (
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-xs text-destructive" role="alert">
            {completeError}
          </p>
          {onStartOver ? (
            <Button
              disabled={completePending || startOverPending}
              onClick={(event) => onStartOver({ external: event.shiftKey })}
              size="sm"
              type="button"
              variant="outline"
            >
              {startOverPending ? t`Opening sign-in…` : t`Start over`}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
