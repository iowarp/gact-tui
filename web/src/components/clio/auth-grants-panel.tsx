import type {
  AuthGrantsPolicy,
  GrantPermission,
  GrantRevokedEvent,
  GrantSummary,
  PlanAuthGrantResponse,
  RevokeAuthGrantResponse,
} from '@clio/core/v3';
import {
  ChevronDownIcon,
  ChevronRightIcon,
  ClockIcon,
  KeyRoundIcon,
  ServerIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
} from 'lucide-react';
import { CloseIcon } from '@/lib/icon-vocabulary';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import {
  isAuthGrantsUnsupported,
  useApproveAuthGrant,
  useAuthGrantEvents,
  useAuthGrants,
  usePlanAuthGrant,
  useRevokeAuthGrant,
} from '@/hooks/use-auth-grants';
import { useEffectivePolicy } from '@/hooks/use-policy-telemetry';
import {
  ACTIVE_CAP_PRESETS_S,
  describeGrantServiceAccess,
  formatAllowedIssuerLocations,
  formatGrantAction,
  formatGrantDuration,
  formatGrantLifetimeDetail,
  formatGrantRevokeOutcome,
  formatGrantServicesSummary,
  formatGrantSite,
  formatGrantStatus,
  formatGrantTimestamp,
  formatIssuerLocation,
  formatRevocationReason,
  GRANT_DURATION_PRESETS_S,
  GRANT_SERVICE_OPTIONS,
  grantProviderDisplayName,
} from '@/lib/auth-grants';
import { SETTINGS_COLUMN } from '@/lib/settings-fold';
import { cn } from '@/lib/utils';
import { organizationDisplayName } from './policy-display-labels';
import { PolicyLockBadge } from './policy-lock-badge';
import { DialogFrame } from './primitives/dialog-frame';
import { ItemList, ItemRow, ItemRowTrigger } from './primitives/item-row';
import { KeyValueGrid, type KeyValueItem } from './primitives/key-value-grid';
import { StateView } from './primitives/state-view';
import { StatusIndicator } from './primitives/status-indicator';
import { SettingsGroupLabel, SettingsRow } from './settings-row';
import { ph, plural, t } from '@lingui/core/macro';

interface SelectedServiceDraft {
  resource: string;
  actions: string[];
}

interface RevokeReceipt {
  grantId: string;
  site: string;
  sitesLine: string;
  upstreamLine: string;
  confirmedLive: boolean;
}

const DEFAULT_CALENDAR_TTL_S = 14400;
const DEFAULT_ACTIVE_CAP_S = 3600;
const CUSTOM_SITE_VALUE = '__custom__';

function durationOptions(maxAllowedS: number | null | undefined): number[] {
  const set = new Set<number>();
  for (const preset of GRANT_DURATION_PRESETS_S) {
    if (maxAllowedS == null || preset <= maxAllowedS) set.add(preset);
  }
  if (maxAllowedS != null && maxAllowedS > 0) set.add(maxAllowedS);
  return Array.from(set).sort((a, b) => a - b);
}

function defaultDuration(maxAllowedS: number | null | undefined): number {
  if (maxAllowedS != null && maxAllowedS > 0 && DEFAULT_CALENDAR_TTL_S > maxAllowedS) {
    return maxAllowedS;
  }
  return DEFAULT_CALENDAR_TTL_S;
}

function errorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  return fallback;
}

/**
 * Compact approval sheet for issuing a scoped, short-lived remote access grant.
 * The card title is the question itself, with no type label.
 */
export function GrantApprovalSheet({
  open,
  onOpenChange,
  connectedSites,
  policy,
  organizationName,
  contactEmail,
  maxTtlPolicyReason,
  onApproved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  connectedSites: readonly string[];
  policy?: AuthGrantsPolicy;
  organizationName?: string | null;
  contactEmail?: string | null;
  maxTtlPolicyReason?: string | null;
  onApproved?: (summary: GrantSummary) => void;
}) {
  const maxTtlS = policy?.max_remote_grant_ttl_s ?? null;
  const ttlChoices = useMemo(() => durationOptions(maxTtlS), [maxTtlS]);

  const [siteMode, setSiteMode] = useState<string>(() =>
    connectedSites.length > 0 ? connectedSites[0]! : CUSTOM_SITE_VALUE,
  );
  const [customSite, setCustomSite] = useState('');
  const [selectedServices, setSelectedServices] = useState<Record<string, SelectedServiceDraft>>({
    github: { resource: 'github:*', actions: ['read'] },
  });
  const [calendarTtlS, setCalendarTtlS] = useState<number>(() => defaultDuration(maxTtlS));
  const [activeCapS, setActiveCapS] = useState<number>(() =>
    Math.min(DEFAULT_ACTIVE_CAP_S, defaultDuration(maxTtlS)),
  );
  const [planResult, setPlanResult] = useState<PlanAuthGrantResponse | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [approveError, setApproveError] = useState<string | null>(null);

  const planMutation = usePlanAuthGrant();
  const approveMutation = useApproveAuthGrant();
  const planSequenceRef = useRef(0);

  const targetSite =
    siteMode === CUSTOM_SITE_VALUE ? customSite.trim() : siteMode.trim();

  const selectedProviderIds = useMemo(
    () => Object.keys(selectedServices),
    [selectedServices],
  );

  const permissions = useMemo<GrantPermission[]>(
    () =>
      selectedProviderIds.map((providerId) => {
        const draft = selectedServices[providerId]!;
        const fallbackOption = GRANT_SERVICE_OPTIONS.find((item) => item.providerId === providerId);
        return {
          resource: draft.resource.trim() || fallbackOption?.defaultResource || `${providerId}:*`,
          actions:
            draft.actions.length > 0
              ? draft.actions
              : [...(fallbackOption?.defaultActions ?? ['read'])],
        };
      }),
    [selectedProviderIds, selectedServices],
  );

  const effectiveActiveCapS = Math.min(activeCapS, calendarTtlS);
  const canPlan = open && Boolean(targetSite) && selectedProviderIds.length > 0;
  const activePlanResult = canPlan ? planResult : null;
  const activePlanError = canPlan ? planError : null;

  const runPlan = planMutation.mutate;
  useEffect(() => {
    if (!canPlan) return;

    const seq = ++planSequenceRef.current;
    const timer = window.setTimeout(() => {
      setPlanError(null);
      runPlan(
        {
          target_site: targetSite,
          providers: selectedProviderIds,
          holders: 1,
          calendar_horizon_s: calendarTtlS,
          active_compute_cap_s: effectiveActiveCapS,
        },
        {
          onSuccess: (response) => {
            if (seq !== planSequenceRef.current) return;
            setPlanResult(response);
            setPlanError(null);
          },
          onError: (error) => {
            if (seq !== planSequenceRef.current) return;
            setPlanResult(null);
            setPlanError(errorMessage(error, t`Could not check the access plan.`));
          },
        },
      );
    }, 180);

    return () => {
      window.clearTimeout(timer);
    };
  }, [canPlan, targetSite, selectedProviderIds, calendarTtlS, effectiveActiveCapS, runPlan]);

  const toggleService = (providerId: string, checked: boolean) => {
    setApproveError(null);
    setSelectedServices((current) => {
      if (!checked) {
        const next = { ...current };
        delete next[providerId];
        return next;
      }
      const option = GRANT_SERVICE_OPTIONS.find((item) => item.providerId === providerId);
      return {
        ...current,
        [providerId]: {
          resource: option?.defaultResource ?? `${providerId}:*`,
          actions: [...(option?.defaultActions ?? ['read'])],
        },
      };
    });
  };

  const toggleAction = (providerId: string, action: string, checked: boolean) => {
    setApproveError(null);
    setSelectedServices((current) => {
      const existing = current[providerId];
      if (!existing) return current;
      const nextActions = checked
        ? Array.from(new Set([...existing.actions, action]))
        : existing.actions.filter((item) => item !== action);
      if (nextActions.length === 0) return current;
      return {
        ...current,
        [providerId]: { ...existing, actions: nextActions },
      };
    });
  };

  const updateResource = (providerId: string, resource: string) => {
    setApproveError(null);
    setSelectedServices((current) => {
      const existing = current[providerId];
      if (!existing) return current;
      return {
        ...current,
        [providerId]: { ...existing, resource },
      };
    });
  };

  const planDeniedMessage =
    activePlanResult && !activePlanResult.allowed
      ? activePlanResult.error?.message || t`This remote access request is not allowed.`
      : null;

  const canApprove =
    Boolean(targetSite) &&
    selectedProviderIds.length > 0 &&
    !planMutation.isPending &&
    !planDeniedMessage &&
    !approveMutation.isPending;

  const handleConfirm = () => {
    if (!canApprove) return;
    setApproveError(null);
    approveMutation.mutate(
      {
        target_site: targetSite,
        providers: selectedProviderIds,
        permissions,
        holder_slots: { start: 0, end: 1 },
        budget: {},
        calendar_ttl_s: calendarTtlS,
        active_compute_cap_s: effectiveActiveCapS,
        max_delegation_depth: 0,
      },
      {
        onSuccess: (response) => {
          setApproveError(null);
          onOpenChange(false);
          onApproved?.(response.summary);
        },
        onError: (error) => {
          setApproveError(errorMessage(error, t`Could not approve remote access.`));
        },
      },
    );
  };

  const title = targetSite
    ? t`Allow agent on ${ph({ site: targetSite })} to use your services?`
    : t`Allow a remote agent to use your services?`;

  const durationText = formatGrantDuration(calendarTtlS);
  const activeCapText = formatGrantDuration(effectiveActiveCapS);

  const reviewFacts = useMemo<KeyValueItem[]>(() => {
    const issuerText = activePlanResult?.issuer_location
      ? formatIssuerLocation(activePlanResult.issuer_location)
      : t`This machine`;
    return [
      {
        label: t`Runs on`,
        icon: <ServerIcon aria-hidden="true" />,
        value: targetSite || t`Choose a remote site`,
        wrap: true,
      },
      {
        label: t`Services`,
        icon: <KeyRoundIcon aria-hidden="true" />,
        value: formatGrantServicesSummary(
          selectedProviderIds,
          permissions,
          activePlanResult?.providers,
        ),
        wrap: true,
      },
      {
        label: t`Duration`,
        icon: <ClockIcon aria-hidden="true" />,
        value: t`${ph({ duration: durationText })} (up to ${ph({ cap: activeCapText })} active)`,
        wrap: true,
      },
      {
        label: t`Tokens`,
        icon: <ShieldCheckIcon aria-hidden="true" />,
        value: t`Stay on this machine (issued from ${ph({ location: issuerText })})`,
        wrap: true,
      },
    ];
  }, [
    targetSite,
    selectedProviderIds,
    permissions,
    activePlanResult?.providers,
    activePlanResult?.issuer_location,
    durationText,
    activeCapText,
  ]);

  const activeCapChoices = useMemo(() => {
    const filtered = ACTIVE_CAP_PRESETS_S.filter((value) => value <= calendarTtlS);
    if (!filtered.includes(calendarTtlS) && calendarTtlS <= 14400) {
      filtered.push(calendarTtlS);
    }
    return filtered.length ? filtered : [calendarTtlS];
  }, [calendarTtlS]);

  return (
    <DialogFrame
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && approveMutation.isPending) return;
        onOpenChange(nextOpen);
      }}
      icon={<ShieldCheckIcon aria-hidden="true" className="size-4 text-muted-foreground" />}
      title={title}
      description={t`Short-lived, scoped access is issued from this machine. Your tokens stay on this machine.`}
      bodyInset="edge"
      growDown
      cancelLabel={t`Cancel`}
      confirm={{
        label: t`Allow access`,
        pendingLabel: t`Allowing…`,
        pending: approveMutation.isPending,
        disabled: !canApprove,
        onConfirm: handleConfirm,
      }}
      contentProps={{ 'data-slot': 'grant-approval-sheet' }}
    >
      <div className="grid max-h-[60dvh] gap-4 overflow-y-auto pr-0.5">
        <div className="grid gap-1.5">
          <Label htmlFor="clio-grant-site-input">{t`Where the agent runs`}</Label>
          {connectedSites.length > 0 ? (
            <div className="grid gap-2">
              <Select
                value={siteMode}
                onValueChange={(value) => {
                  setSiteMode(value);
                  setApproveError(null);
                }}
              >
                <SelectTrigger className="w-full" id="clio-grant-site-select">
                  <SelectValue placeholder={t`Choose a connected site`} />
                </SelectTrigger>
                <SelectContent>
                  {connectedSites.map((site) => (
                    <SelectItem key={site} value={site}>
                      {site}
                    </SelectItem>
                  ))}
                  <SelectItem value={CUSTOM_SITE_VALUE}>{t`Another remote site…`}</SelectItem>
                </SelectContent>
              </Select>
              {siteMode === CUSTOM_SITE_VALUE ? (
                <Input
                  id="clio-grant-site-input"
                  data-initial-focus=""
                  value={customSite}
                  placeholder={t`cluster.example.org`}
                  onChange={(event) => {
                    setCustomSite(event.target.value);
                    setApproveError(null);
                  }}
                />
              ) : null}
            </div>
          ) : (
            <Input
              id="clio-grant-site-input"
              data-initial-focus=""
              value={customSite}
              placeholder={t`cluster.example.org`}
              onChange={(event) => {
                setCustomSite(event.target.value);
                setApproveError(null);
              }}
            />
          )}
        </div>

        <div className="grid gap-1.5">
          <div className="flex items-baseline justify-between gap-2">
            <Label>{t`Services and allowed actions`}</Label>
            <span className="text-xs text-muted-foreground">
              {plural(selectedProviderIds.length, {
                one: '# selected',
                other: '# selected',
              })}
            </span>
          </div>
          <div
            className="grid max-h-44 divide-y divide-border/70 overflow-y-auto rounded-md border border-border"
            data-slot="grant-service-picker"
          >
            {GRANT_SERVICE_OPTIONS.map((option) => {
              const draft = selectedServices[option.providerId];
              const checked = Boolean(draft);
              const label = grantProviderDisplayName(option.providerId, activePlanResult?.providers);
              const checkboxId = `clio-grant-svc-${option.providerId}`;
              return (
                <div className="grid gap-2 px-3 py-2" key={option.providerId}>
                  <div className="flex items-center justify-between gap-2">
                    <label
                      className="flex min-w-0 cursor-pointer items-center gap-2 text-sm text-foreground"
                      htmlFor={checkboxId}
                    >
                      <Checkbox
                        id={checkboxId}
                        checked={checked}
                        onCheckedChange={(value) =>
                          toggleService(option.providerId, value === true)
                        }
                      />
                      <span className="truncate">{label}</span>
                    </label>
                    {option.availableActions.length === 1 ? (
                      <span className="shrink-0 text-xs text-muted-foreground">
                        {formatGrantAction(option.availableActions[0]!)}
                      </span>
                    ) : null}
                  </div>
                  {checked && draft ? (
                    <div className="grid gap-2 pl-6">
                      {option.availableActions.length > 1 ? (
                        <div className="flex flex-wrap items-center gap-3">
                          {option.availableActions.map((action) => {
                            const actionId = `${checkboxId}-${action}`;
                            const actionChecked = draft.actions.includes(action);
                            return (
                              <label
                                className="flex cursor-pointer items-center gap-1.5 text-xs text-foreground"
                                htmlFor={actionId}
                                key={action}
                              >
                                <Checkbox
                                  id={actionId}
                                  checked={actionChecked}
                                  onCheckedChange={(value) =>
                                    toggleAction(option.providerId, action, value === true)
                                  }
                                />
                                <span>{formatGrantAction(action)}</span>
                              </label>
                            );
                          })}
                        </div>
                      ) : null}
                      <div className="flex items-center gap-2">
                        <Label
                          className="shrink-0 text-xs font-normal text-muted-foreground"
                          htmlFor={`${checkboxId}-scope`}
                        >
                          {t`Scope`}
                        </Label>
                        <Input
                          id={`${checkboxId}-scope`}
                          className="h-7 font-mono text-xs"
                          value={draft.resource}
                          onChange={(event) =>
                            updateResource(option.providerId, event.target.value)
                          }
                        />
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="grid gap-1.5">
            <Label htmlFor="clio-grant-duration">{t`How long access lasts`}</Label>
            <Select
              value={String(calendarTtlS)}
              onValueChange={(value) => {
                const parsed = Number(value);
                if (!Number.isNaN(parsed) && parsed > 0) {
                  setCalendarTtlS(parsed);
                  setActiveCapS((current) => Math.min(current, parsed));
                  setApproveError(null);
                }
              }}
            >
              <SelectTrigger className="w-full" id="clio-grant-duration">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {ttlChoices.map((seconds) => (
                  <SelectItem key={seconds} value={String(seconds)}>
                    {formatGrantDuration(seconds)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="clio-grant-active-cap">{t`Active compute limit`}</Label>
            <Select
              value={String(effectiveActiveCapS)}
              onValueChange={(value) => {
                const parsed = Number(value);
                if (!Number.isNaN(parsed) && parsed > 0) {
                  setActiveCapS(parsed);
                  setApproveError(null);
                }
              }}
            >
              <SelectTrigger className="w-full" id="clio-grant-active-cap">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {activeCapChoices.map((seconds) => (
                  <SelectItem key={seconds} value={String(seconds)}>
                    {formatGrantDuration(seconds)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>

        {maxTtlS != null ? (
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>
              {t`Maximum duration allowed by policy: ${ph({ duration: formatGrantDuration(maxTtlS) })}`}
            </span>
            {policy?.policy_locked ? (
              <PolicyLockBadge
                contactEmail={contactEmail}
                organizationName={organizationName}
                reason={maxTtlPolicyReason}
              />
            ) : null}
          </div>
        ) : null}

        <div
          className="grid gap-2 border-t border-border pt-3"
          data-slot="grant-approval-summary"
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-foreground">{t`Access summary`}</span>
            {planMutation.isPending ? (
              <StatusIndicator tone="running" label={t`Checking plan…`} />
            ) : activePlanResult?.allowed ? (
              <StatusIndicator tone="success" label={t`Ready to issue`} />
            ) : null}
          </div>
          <KeyValueGrid items={reviewFacts} variant="facts" />
        </div>

        {planDeniedMessage ? (
          <div
            role="alert"
            data-slot="grant-plan-error"
            className="flex items-start gap-2 border-l-2 border-destructive bg-muted/40 px-3 py-2 text-xs leading-relaxed text-foreground"
          >
            <ShieldAlertIcon
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-destructive"
            />
            <span className="min-w-0 [overflow-wrap:anywhere]">{planDeniedMessage}</span>
          </div>
        ) : null}

        {activePlanError ? (
          <p role="alert" className="text-xs leading-relaxed text-destructive">
            {activePlanError}
          </p>
        ) : null}

        {approveError ? (
          <div
            role="alert"
            data-slot="grant-approve-error"
            className="flex items-start gap-2 border-l-2 border-destructive bg-muted/40 px-3 py-2 text-xs leading-relaxed text-foreground"
          >
            <ShieldAlertIcon
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-destructive"
            />
            <span className="min-w-0 [overflow-wrap:anywhere]">{approveError}</span>
          </div>
        ) : null}
      </div>
    </DialogFrame>
  );
}

/**
 * Confirmation dialog for revoking a remote access grant.
 * The card title is the question itself, with no type label.
 */
function GrantRevokeDialog({
  grant,
  onClose,
  onRevoked,
}: {
  grant: GrantSummary | null;
  onClose: () => void;
  onRevoked: (grant: GrantSummary, response: RevokeAuthGrantResponse) => void;
}) {
  const [revokeUpstream, setRevokeUpstream] = useState(true);
  const [errorText, setErrorText] = useState<string | null>(null);
  const revokeMutation = useRevokeAuthGrant();

  if (!grant) return null;

  const site = formatGrantSite(grant.target_site);
  const facts: KeyValueItem[] = [
    {
      label: t`Runs on`,
      value: site,
      wrap: true,
    },
    {
      label: t`Services`,
      value: formatGrantServicesSummary(grant.providers, grant.permissions),
      wrap: true,
    },
    {
      label: t`Duration`,
      value: formatGrantLifetimeDetail(grant),
      wrap: true,
    },
  ];

  const submit = () => {
    setErrorText(null);
    revokeMutation.mutate(
      {
        grantId: grant.grant_id,
        input: {
          reason: 'user_revoked',
          revoke_upstream: revokeUpstream,
        },
      },
      {
        onSuccess: (response) => {
          setErrorText(null);
          onRevoked(grant, response);
          onClose();
        },
        onError: (error) => {
          setErrorText(errorMessage(error, t`Could not revoke this grant.`));
        },
      },
    );
  };

  return (
    <DialogFrame
      open
      onOpenChange={(open) => {
        if (!open && !revokeMutation.isPending) onClose();
      }}
      alert
      icon={<ShieldAlertIcon aria-hidden="true" className="size-4 text-destructive" />}
      title={t`Revoke access for ${ph({ site })}?`}
      description={t`The remote agent loses access immediately. Your tokens stay on this machine.`}
      bodyInset="title"
      cancelLabel={t`Keep access`}
      confirm={{
        label: t`Revoke access`,
        pendingLabel: t`Revoking…`,
        pending: revokeMutation.isPending,
        tone: 'destructive',
        onConfirm: submit,
      }}
      contentProps={{ 'data-slot': 'grant-revoke-dialog' }}
    >
      <div className="grid gap-3">
        <KeyValueGrid items={facts} variant="facts" />
        <label
          className="flex cursor-pointer items-center gap-2 text-sm text-foreground"
          htmlFor="clio-grant-revoke-upstream"
        >
          <Checkbox
            id="clio-grant-revoke-upstream"
            checked={revokeUpstream}
            disabled={revokeMutation.isPending}
            onCheckedChange={(value) => setRevokeUpstream(value === true)}
          />
          <span>{t`Also revoke the upstream token with the provider`}</span>
        </label>
        {errorText ? (
          <p role="alert" className="text-xs leading-relaxed text-destructive">
            {errorText}
          </p>
        ) : null}
      </div>
    </DialogFrame>
  );
}

/** Flat border-accent notice showing which sites were notified and upstream revocation outcome. */
function GrantRevokeReceiptNotice({
  receipt,
  onDismiss,
}: {
  receipt: RevokeReceipt;
  onDismiss: () => void;
}) {
  return (
    <div
      role="status"
      data-slot="grant-revoke-outcome"
      className="my-2 flex items-start justify-between gap-2.5 border-l-2 border-primary/70 bg-muted/40 px-3 py-2.5 text-xs leading-relaxed"
    >
      <div className="grid min-w-0 gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <StatusIndicator
            tone="info"
            label={t`Access revoked for ${ph({ site: receipt.site })}`}
          />
          {receipt.confirmedLive ? (
            <span className="text-muted-foreground">{t`Updated live`}</span>
          ) : null}
        </div>
        <p className="text-foreground">{receipt.sitesLine}</p>
        <p className="text-muted-foreground">{receipt.upstreamLine}</p>
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={t`Dismiss notice`}
        className="size-6 shrink-0 text-muted-foreground"
        onClick={onDismiss}
      >
        <CloseIcon aria-hidden="true" className="size-3.5" />
      </Button>
    </div>
  );
}

function GrantListEntry({
  grant,
  expanded,
  onToggle,
  onRequestRevoke,
}: {
  grant: GrantSummary;
  expanded: boolean;
  onToggle: () => void;
  onRequestRevoke?: (grant: GrantSummary) => void;
}) {
  const site = formatGrantSite(grant.target_site);
  const status = formatGrantStatus(grant.status);
  const servicesSummary = formatGrantServicesSummary(grant.providers, grant.permissions);
  const serviceRows = describeGrantServiceAccess(grant.providers, grant.permissions);
  const lifetime = formatGrantLifetimeDetail(grant);
  const canRevoke = grant.status === 'active' || grant.status === 'pending';

  const facts: KeyValueItem[] = [
    {
      label: t`Runs on`,
      value: site,
      wrap: true,
    },
    {
      label: t`Services`,
      value: (
        <div className="grid min-w-0 gap-0.5">
          {serviceRows.map((entry) => (
            <span className="min-w-0 [overflow-wrap:anywhere]" key={entry.key}>
              {entry.resource
                ? t`${ph({ service: entry.serviceName })}: ${ph({ actions: entry.actionsText })} (${ph({ scope: entry.resource })})`
                : t`${ph({ service: entry.serviceName })}: ${ph({ actions: entry.actionsText })}`}
            </span>
          ))}
        </div>
      ),
      wrap: true,
    },
    {
      label: t`Duration`,
      value:
        grant.status === 'revoked' && grant.revoked_at
          ? t`${ph({ reason: formatRevocationReason(grant.revocation_reason) })} (${ph({ time: formatGrantTimestamp(grant.revoked_at) })})`
          : lifetime,
      wrap: true,
    },
    {
      label: t`Tokens`,
      value: t`Stay on this machine (issued from ${ph({ location: formatIssuerLocation(grant.issuer_location) })})`,
      wrap: true,
    },
  ];

  return (
    <div
      className="border-b border-border/60 last:border-b-0"
      data-grant-id={grant.grant_id}
      data-grant-status={grant.status}
      data-slot="auth-grant-entry"
    >
      <ItemRow
        actionsWidth={0}
        icon={<ServerIcon aria-hidden="true" className="size-4 text-muted-foreground" />}
        meta={
          canRevoke
            ? t`${ph({ services: servicesSummary })}. ${ph({ lifetime })}`
            : grant.revoked_at
              ? t`${ph({ services: servicesSummary })}. ${ph({ reason: formatRevocationReason(grant.revocation_reason) })}`
              : servicesSummary
        }
        slot={
          canRevoke && onRequestRevoke ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              onClick={() => onRequestRevoke(grant)}
            >
              {t`Revoke`}
            </Button>
          ) : null
        }
        slotWidth={canRevoke ? 104 : 0}
        status={<StatusIndicator label={status.label} tone={status.tone} />}
        statusWidth={120}
        title={
          <ItemRowTrigger aria-expanded={expanded} onClick={onToggle}>
            {site}
          </ItemRowTrigger>
        }
        wrapMeta
        wrapTitle
      />
      {expanded ? (
        <div
          className="bg-muted/20 px-4 py-2.5 pl-9"
          data-slot="auth-grant-details"
        >
          <KeyValueGrid items={facts} variant="facts" />
        </div>
      ) : null}
    </div>
  );
}

/**
 * Remote access grants management: policy posture rows (with PolicyLockBadge),
 * compact approval sheet trigger, live-updating active grants list via SSE,
 * and Revoke dialog + outcome notice.
 */
export function AuthGrantsSection({
  showPolicyRows = true,
  hideWhenUnsupported = false,
  className,
}: {
  showPolicyRows?: boolean;
  hideWhenUnsupported?: boolean;
  className?: string;
}) {
  const grantsQuery = useAuthGrants({ includeImplicit: false });
  const effectivePolicy = useEffectivePolicy();
  const [approvalOpen, setApprovalOpen] = useState(false);
  const [revokingGrant, setRevokingGrant] = useState<GrantSummary | null>(null);
  const [receipt, setReceipt] = useState<RevokeReceipt | null>(null);
  const [showInactive, setShowInactive] = useState(false);
  const [collapsedIds, setCollapsedIds] = useState<Record<string, boolean>>({});
  const [expandedInactiveIds, setExpandedInactiveIds] = useState<Record<string, boolean>>({});

  const unsupported = isAuthGrantsUnsupported(grantsQuery.error);

  const handleLiveRevoked = useCallback((event: GrantRevokedEvent) => {
    setShowInactive(true);
    setReceipt((current) => {
      if (current && current.grantId === event.grant_id) {
        return { ...current, confirmedLive: true };
      }
      const site = formatGrantSite(event.target_site);
      return {
        grantId: event.grant_id,
        site,
        sitesLine: event.target_site
          ? t`Notified sites: ${ph({ sites: event.target_site })}`
          : t`Updated from live revocation event.`,
        upstreamLine: formatRevocationReason(event.reason),
        confirmedLive: true,
      };
    });
  }, []);

  const { streamState } = useAuthGrantEvents({
    enabled: !unsupported,
    onGrantRevoked: handleLiveRevoked,
  });

  if (unsupported && hideWhenUnsupported) return null;

  const data = grantsQuery.data;
  const policy = data?.policy;
  const effective = effectivePolicy.data?.effective ?? {};
  const policyProfile = effectivePolicy.data?.envelope?.profile;
  const orgName = organizationDisplayName(policyProfile);
  const contactEmail = policyProfile?.contact_email;

  const forwardingEntry = effective['secrets.allow_remote_grant_forwarding'];
  const maxTtlEntry = effective['secrets.max_remote_grant_ttl_s'];
  const issuerLocationsEntry = effective['secrets.allowed_issuer_locations'];

  const forwardingAllowed = policy?.allow_remote_grant_forwarding ?? true;
  const forwardingLocked = Boolean(policy?.policy_locked || forwardingEntry?.locked);
  const forwardingReason =
    forwardingEntry?.reason ||
    (policy?.policy_locked
      ? t`Managed by your organization's secret-storage policy.`
      : undefined);

  const maxTtlLocked = Boolean(policy?.policy_locked || maxTtlEntry?.locked);
  const maxTtlReason =
    maxTtlEntry?.reason ||
    (policy?.policy_locked
      ? t`Managed by your organization's secret-storage policy.`
      : undefined);

  const issuerLocLocked = Boolean(policy?.policy_locked || issuerLocationsEntry?.locked);
  const issuerLocReason =
    issuerLocationsEntry?.reason ||
    (policy?.policy_locked
      ? t`Managed by your organization's secret-storage policy.`
      : undefined);

  const grants = data?.grants ?? [];
  const activeGrants = grants.filter(
    (grant) => grant.status === 'active' || grant.status === 'pending',
  );
  const inactiveGrants = grants.filter(
    (grant) => grant.status === 'revoked' || grant.status === 'expired',
  );

  const grantDisabledReason = !forwardingAllowed
    ? forwardingReason ||
      t`Remote access grants are disabled by your organization's policy.`
    : null;

  const handleApproved = (summary: GrantSummary) => {
    const site = formatGrantSite(summary.target_site);
    toast.success(t`Remote access allowed for ${ph({ site })}`);
  };

  const handleRevoked = (grant: GrantSummary, response: RevokeAuthGrantResponse) => {
    const site = formatGrantSite(grant.target_site);
    const { sitesLine, upstreamLine } = formatGrantRevokeOutcome(response);
    setShowInactive(true);
    setReceipt({
      grantId: response.grant_id,
      site,
      sitesLine,
      upstreamLine,
      confirmedLive: false,
    });
  };

  const allowButton = grantDisabledReason ? (
    <Tooltip>
      <TooltipTrigger asChild>
        <span className="inline-flex" data-slot="grant-allow-disabled-trigger" tabIndex={0}>
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled
            className="pointer-events-none"
          >
            {t`Allow remote access`}
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent>{grantDisabledReason}</TooltipContent>
    </Tooltip>
  ) : (
    <Button
      type="button"
      size="sm"
      variant="outline"
      disabled={grantsQuery.isPending || unsupported}
      onClick={() => setApprovalOpen(true)}
    >
      {t`Allow remote access`}
    </Button>
  );

  return (
    <section
      aria-label={t`Remote access grants`}
      className={cn('grid min-w-0 gap-1', className)}
      data-slot="auth-grants-section"
    >
      <SettingsGroupLabel className="mt-6">{t`Remote access`}</SettingsGroupLabel>

      {grantsQuery.isPending && !data ? (
        <div className={SETTINGS_COLUMN}>
          <StateView kind="loading" size="row" title={t`Loading remote access grants…`} />
        </div>
      ) : unsupported ? (
        <div className={SETTINGS_COLUMN}>
          <StateView
            kind="unavailable"
            size="row"
            title={t`This service does not support remote access grants.`}
          />
        </div>
      ) : grantsQuery.error && !data ? (
        <div className={SETTINGS_COLUMN}>
          <StateView
            action={{ label: t`Retry`, onClick: () => void grantsQuery.refetch() }}
            kind="error"
            size="row"
            title={t`Remote access grants could not be loaded.`}
          />
        </div>
      ) : (
        <>
          {showPolicyRows && policy ? (
            <>
              <SettingsRow
                description={t`Controls whether agents running on remote machines can request short-lived access from this machine. Your tokens stay on this machine.`}
                note={
                  forwardingLocked ? (
                    <PolicyLockBadge
                      contactEmail={contactEmail}
                      organizationName={orgName}
                      reason={forwardingReason}
                    />
                  ) : undefined
                }
                title={t`Remote access forwarding`}
              >
                <span className="text-sm text-foreground">
                  {forwardingAllowed ? t`Allowed` : t`Blocked`}
                </span>
              </SettingsRow>

              {policy.max_remote_grant_ttl_s != null || maxTtlEntry?.locked ? (
                <SettingsRow
                  description={t`Longest time a remote access grant may remain valid.`}
                  note={
                    maxTtlLocked ? (
                      <PolicyLockBadge
                        contactEmail={contactEmail}
                        organizationName={orgName}
                        reason={maxTtlReason}
                      />
                    ) : undefined
                  }
                  title={t`Maximum grant duration`}
                >
                  <span className="text-sm text-foreground">
                    {policy.max_remote_grant_ttl_s != null
                      ? formatGrantDuration(policy.max_remote_grant_ttl_s)
                      : t`No limit`}
                  </span>
                </SettingsRow>
              ) : null}

              {issuerLocLocked ? (
                <SettingsRow
                  description={t`Where short-lived credentials may be issued for remote agents.`}
                  note={
                    <PolicyLockBadge
                      contactEmail={contactEmail}
                      organizationName={orgName}
                      reason={issuerLocReason}
                    />
                  }
                  title={t`Allowed issuing locations`}
                >
                  <span className="text-sm text-foreground">
                    {formatAllowedIssuerLocations(policy.allowed_issuer_locations)}
                  </span>
                </SettingsRow>
              ) : null}

              {!forwardingAllowed ? (
                <div className={SETTINGS_COLUMN}>
                  <div
                    role="status"
                    data-slot="grants-policy-blocked-notice"
                    className="my-2 flex items-start gap-2.5 border-l-2 border-warning bg-muted/40 px-3 py-2.5 text-xs leading-relaxed"
                  >
                    <ShieldAlertIcon
                      aria-hidden="true"
                      className="mt-0.5 size-4 shrink-0 text-warning"
                    />
                    <div className="grid min-w-0 gap-1">
                      <p className="font-medium text-foreground">
                        {t`Remote access grants are blocked by your organization's policy`}
                      </p>
                      <p className="text-muted-foreground">
                        {forwardingReason ||
                          t`Your organization does not allow forwarding scoped access to remote machines.`}
                      </p>
                      <p className="text-muted-foreground">
                        {contactEmail?.trim()
                          ? t`Contact ${ph({ email: contactEmail.trim() })} to request a change to this policy.`
                          : t`Ask your IT team if you need remote access grants enabled.`}
                      </p>
                    </div>
                  </div>
                </div>
              ) : null}
            </>
          ) : null}

          <div className={cn(SETTINGS_COLUMN, 'mt-2 grid min-w-0 gap-2')}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="grid min-w-0 gap-0.5">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-sm font-medium text-foreground">
                    {t`Active grants`}
                  </span>
                  {streamState === 'live' ? (
                    <StatusIndicator tone="success" label={t`Live updates`} />
                  ) : streamState === 'connecting' ? (
                    <StatusIndicator tone="running" label={t`Connecting…`} />
                  ) : null}
                </div>
                <p className="text-xs text-muted-foreground">
                  {t`Scoped, temporary access for agents on remote sites. Your tokens stay on this machine.`}
                </p>
              </div>
              {allowButton}
            </div>

            {receipt ? (
              <GrantRevokeReceiptNotice
                receipt={receipt}
                onDismiss={() => setReceipt(null)}
              />
            ) : null}

            <ItemList label={t`Active remote access grants`}>
              {activeGrants.length > 0 ? (
                activeGrants.map((grant) => (
                  <GrantListEntry
                    key={grant.grant_id}
                    grant={grant}
                    expanded={!collapsedIds[grant.grant_id]}
                    onToggle={() =>
                      setCollapsedIds((current) => ({
                        ...current,
                        [grant.grant_id]: !current[grant.grant_id],
                      }))
                    }
                    onRequestRevoke={setRevokingGrant}
                  />
                ))
              ) : (
                <StateView
                  kind="empty"
                  size="row"
                  title={t`No active remote access grants.`}
                />
              )}
            </ItemList>

            {inactiveGrants.length > 0 ? (
              <div className="mt-1 grid min-w-0 gap-1" data-slot="inactive-grants-group">
                <button
                  type="button"
                  aria-expanded={showInactive}
                  className="inline-flex w-fit cursor-pointer items-center gap-1.5 py-1 text-xs text-muted-foreground hover:text-foreground"
                  onClick={() => setShowInactive((current) => !current)}
                >
                  {showInactive ? (
                    <ChevronDownIcon aria-hidden="true" className="size-3.5" />
                  ) : (
                    <ChevronRightIcon aria-hidden="true" className="size-3.5" />
                  )}
                  <span>
                    {plural(inactiveGrants.length, {
                      one: 'Revoked and expired (#)',
                      other: 'Revoked and expired (#)',
                    })}
                  </span>
                </button>
                {showInactive ? (
                  <ItemList label={t`Revoked and expired grants`}>
                    {inactiveGrants.map((grant) => (
                      <GrantListEntry
                        key={grant.grant_id}
                        grant={grant}
                        expanded={Boolean(expandedInactiveIds[grant.grant_id])}
                        onToggle={() =>
                          setExpandedInactiveIds((current) => ({
                            ...current,
                            [grant.grant_id]: !current[grant.grant_id],
                          }))
                        }
                      />
                    ))}
                  </ItemList>
                ) : null}
              </div>
            ) : null}
          </div>
        </>
      )}

      {approvalOpen ? (
        <GrantApprovalSheet
          open={approvalOpen}
          onOpenChange={setApprovalOpen}
          connectedSites={data?.connected_sites ?? []}
          policy={policy}
          organizationName={orgName}
          contactEmail={contactEmail}
          maxTtlPolicyReason={maxTtlReason}
          onApproved={handleApproved}
        />
      ) : null}

      {revokingGrant ? (
        <GrantRevokeDialog
          key={revokingGrant.grant_id}
          grant={revokingGrant}
          onClose={() => setRevokingGrant(null)}
          onRevoked={handleRevoked}
        />
      ) : null}
    </section>
  );
}
