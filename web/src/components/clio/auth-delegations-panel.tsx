import type {
  AuthCatalogProviderRow,
  AuthDelegationPolicy,
  Delegation,
  DelegationItemPlan,
  DelegationPlan,
  DelegationSiteRow,
  ExcludedProviderPlan,
  PendingDelegationPrompt,
  RecallAuthDelegationResponse,
} from '@clio/core/v3';
import { useQuery } from '@tanstack/react-query';
import {
  ChevronDownIcon,
  ChevronRightIcon,
  ExternalLinkIcon,
  KeyRoundIcon,
  ServerIcon,
  ShieldAlertIcon,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@clio/view-kit/react/button';
import { Checkbox } from '@clio/view-kit/react/checkbox';
import { Label } from '@clio/view-kit/react/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@clio/view-kit/react/select';
import { Tooltip, TooltipContent, TooltipTrigger } from '@clio/view-kit/react/tooltip';
import {
  isAuthDelegationsUnsupported,
  useApproveAuthDelegation,
  useAuthCredentials,
  useAuthDelegations,
  useDeclinePendingDelegation,
  useDelegationSites,
  usePendingDelegations,
  usePlanAuthDelegation,
  useRecallAuthDelegation,
  useRevokeSiteApproval,
} from '@/hooks/use-auth-delegations';
import { useEffectivePolicy } from '@/hooks/use-policy-telemetry';
import { useRepository } from '@/hooks/use-repository';
import {
  buildDurationChoices,
  formatDelegationDateTime,
  formatDelegationDuration,
  formatDelegationEndDate,
  formatDelegationMachineName,
  formatDelegationNote,
  formatDelegationProviderName,
  formatDelegationProvidersList,
  formatDelegationStatus,
  formatExcludedProviderReason,
  formatItselfUpkeepNote,
  formatRecallOutcome,
  UNTIL_RECALLED_CHOICE,
} from '@/lib/auth-delegations';
import { vocab } from '@/lib/brand-vocabulary';
import { connectionScope } from '@/lib/connection-scope';
import { swarmPhrase } from '@/lib/credential-location';
import { CloseIcon } from '@clio/view-kit/react/icon-vocabulary';
import { queryKeys } from '@/lib/query-keys';
import { SETTINGS_COLUMN } from '@/lib/settings-fold';
import { cn } from '@clio/view-kit/react/cn';
import { useConnectionSettings } from '@/providers/connection-provider';
import { InfoTip } from '@clio/view-kit/react/info-tip';
import { organizationDisplayName } from './policy-display-labels';
import { PolicyLockBadge } from './policy-lock-badge';
import { DialogFrame } from '@clio/view-kit/react/dialog-frame';
import { ItemList, ItemRow, ItemRowTrigger } from './primitives/item-row';
import { KeyValueGrid, type KeyValueItem } from './primitives/key-value-grid';
import { StateView } from '@clio/view-kit/react/state-view';
import { StatusIndicator } from '@clio/view-kit/react/status-indicator';
import { SettingsGroupLabel, SettingsRow } from './settings-row';
import { ph, plural, t } from '@lingui/core/macro';

const DEFAULT_DURATION_S = 14400;
const { agent } = vocab;

function extractErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim()) return error.message.trim();
  return fallback;
}

function initialDurationChoice(
  plan: DelegationPlan | undefined,
  maxAllowedS: number | null | undefined,
): string {
  const choices = buildDurationChoices(maxAllowedS);
  if (plan?.until_recalled && maxAllowedS == null) {
    return UNTIL_RECALLED_CHOICE;
  }
  if (plan?.lease_until) {
    const parsed = Date.parse(plan.lease_until);
    if (!Number.isNaN(parsed)) {
      const remainingS = Math.max(60, Math.round((parsed - Date.now()) / 1000));
      let best = choices.find((c) => !c.untilRecalled);
      let bestDiff = Number.POSITIVE_INFINITY;
      for (const choice of choices) {
        if (choice.seconds == null) continue;
        const diff = Math.abs(choice.seconds - remainingS);
        if (diff < bestDiff) {
          bestDiff = diff;
          best = choice;
        }
      }
      if (best) return best.value;
    }
  }
  const preferred = choices.find((c) => c.seconds === DEFAULT_DURATION_S);
  if (preferred) return preferred.value;
  return choices[choices.length - 1]?.value ?? String(DEFAULT_DURATION_S);
}

function PlannedProviderRow({
  item,
  machineName,
}: {
  item: DelegationItemPlan;
  machineName?: string;
}) {
  const providerName = formatDelegationProviderName(item.provider, item.provider_title);
  const swarm = swarmPhrase(item.swarm, { providerName });
  return (
    <div
      className="grid gap-1 border-b border-border/50 py-2 last:border-b-0"
      data-provider-id={item.provider}
      data-slot="delegation-plan-item"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <span className="text-sm font-medium text-foreground">{providerName}</span>
        <div className="flex min-w-0 items-center gap-1.5 text-xs">
          <StatusIndicator
            className="whitespace-normal [&>span:last-child]:overflow-visible [&>span:last-child]:whitespace-normal"
            label={swarm.line}
            tone={swarm.tone}
          />
          <InfoTip label={t`About using this on other machines`}>
            <p>{swarm.hover}</p>
          </InfoTip>
        </div>
      </div>
      {item.upkeep === 'itself' ? (
        <p className="text-xs leading-relaxed text-muted-foreground">
          {formatItselfUpkeepNote(machineName)}
        </p>
      ) : null}
    </div>
  );
}

function ExcludedProvidersNote({ excluded }: { excluded: readonly ExcludedProviderPlan[] }) {
  if (!excluded.length) return null;
  return (
    <div
      className="grid gap-1 rounded-md border border-border/60 bg-muted/25 px-3 py-2 text-xs text-muted-foreground"
      data-slot="delegation-excluded-note"
    >
      <p className="font-medium text-foreground">{t`Not included`}</p>
      <ul className="grid gap-1">
        {excluded.map((entry) => {
          const providerName = formatDelegationProviderName(entry.provider, entry.provider_title);
          const reason = formatExcludedProviderReason(entry);
          return (
            <li key={entry.provider} className="leading-relaxed">
              <span className="font-medium text-foreground">{providerName}</span>
              {': '}
              <span>{reason}</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export interface DelegationApprovalDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** When set, drives the live launch-approval flow for this pending prompt. */
  pending?: PendingDelegationPrompt;
  /** Available remote machines for manual "Share with a machine…" mode. */
  sites?: readonly DelegationSiteRow[];
  /** Signed-in provider catalog rows for manual mode. */
  catalogProviders?: readonly AuthCatalogProviderRow[];
  /** Optional display-name lookup map from configured compute sites. */
  siteNames?: ReadonlyMap<string, string>;
  policy?: AuthDelegationPolicy;
  organizationName?: string | null;
  contactEmail?: string | null;
  maxTtlPolicyReason?: string | null;
  onCompleted?: () => void;
}

/**
 * Approval dialog for sharing sign-ins with remote machines.
 * Handles both live launch-time pending prompts and manual "Share with a machine…".
 */
export function DelegationApprovalDialog({
  open,
  onOpenChange,
  pending,
  sites = [],
  catalogProviders = [],
  siteNames,
  policy,
  organizationName,
  contactEmail,
  maxTtlPolicyReason,
  onCompleted,
}: DelegationApprovalDialogProps) {
  const isPendingMode = Boolean(pending);
  const maxTtlS = policy?.max_remote_grant_ttl_s ?? null;
  const durationChoices = useMemo(() => buildDurationChoices(maxTtlS), [maxTtlS]);

  const shareableProviders = useMemo(
    () =>
      catalogProviders.filter(
        (row) => row.signed_in && row.swarm && row.swarm.state !== 'off',
      ),
    [catalogProviders],
  );
  const offSignedInProviders = useMemo(
    () =>
      catalogProviders.filter(
        (row) => row.signed_in && (!row.swarm || row.swarm.state === 'off'),
      ),
    [catalogProviders],
  );

  const [selectedSiteId, setSelectedSiteId] = useState<string>(() => sites[0]?.id ?? '');
  const [selectedProviderIds, setSelectedProviderIds] = useState<string[]>(() =>
    shareableProviders.slice(0, 1).map((row) => row.id),
  );
  const [durationChoice, setDurationChoice] = useState<string>(() =>
    initialDurationChoice(pending?.plan, maxTtlS),
  );
  const [rememberForSite, setRememberForSite] = useState(false);
  const [manualPlan, setManualPlan] = useState<DelegationPlan | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const planMutation = usePlanAuthDelegation();
  const approveMutation = useApproveAuthDelegation();
  const declineMutation = useDeclinePendingDelegation();
  const planSequenceRef = useRef(0);

  const effectiveSiteId =
    sites.some((site) => site.id === selectedSiteId) ? selectedSiteId : (sites[0]?.id ?? '');

  const effectiveSelectedProviders = useMemo(() => {
    const validIds = new Set(shareableProviders.map((row) => row.id));
    const filtered = selectedProviderIds.filter((id) => validIds.has(id));
    if (filtered.length > 0) return filtered;
    return shareableProviders.slice(0, 1).map((row) => row.id);
  }, [selectedProviderIds, shareableProviders]);

  const effectiveDurationChoice = durationChoices.some((c) => c.value === durationChoice)
    ? durationChoice
    : (durationChoices[0]?.value ?? String(DEFAULT_DURATION_S));

  const selectedDurationMeta =
    durationChoices.find((c) => c.value === effectiveDurationChoice) ?? durationChoices[0];

  const runPlan = planMutation.mutate;
  const shouldRunManualPlan =
    open && !isPendingMode && Boolean(effectiveSiteId) && effectiveSelectedProviders.length > 0;

  useEffect(() => {
    if (!shouldRunManualPlan) return;
    const seq = ++planSequenceRef.current;
    const timer = window.setTimeout(() => {
      setPlanError(null);
      runPlan(
        {
          site: effectiveSiteId,
          providers: effectiveSelectedProviders,
          until_recalled: selectedDurationMeta?.untilRecalled ?? false,
          duration_seconds: selectedDurationMeta?.seconds ?? DEFAULT_DURATION_S,
        },
        {
          onSuccess: (plan) => {
            if (seq !== planSequenceRef.current) return;
            setManualPlan(plan);
            setPlanError(null);
          },
          onError: (error) => {
            if (seq !== planSequenceRef.current) return;
            setManualPlan(null);
            setPlanError(extractErrorMessage(error, t`Could not check how these sign-ins will work.`));
          },
        },
      );
    }, 180);

    return () => {
      window.clearTimeout(timer);
    };
  }, [
    shouldRunManualPlan,
    effectiveSiteId,
    effectiveSelectedProviders,
    selectedDurationMeta?.untilRecalled,
    selectedDurationMeta?.seconds,
    runPlan,
  ]);

  const activePlan = isPendingMode ? pending?.plan : shouldRunManualPlan ? manualPlan : null;

  const targetMachines = useMemo(() => {
    if (pending) {
      return pending.plan.sites.map((site) =>
        formatDelegationMachineName(site.site_label, site.site_id, siteNames),
      );
    }
    const matched = sites.find((site) => site.id === effectiveSiteId);
    return matched
      ? [formatDelegationMachineName(matched.label, matched.id, siteNames)]
      : [];
  }, [pending, sites, effectiveSiteId, siteNames]);

  const primaryMachine = targetMachines[0] ?? t`this machine`;
  const machinesLabel = targetMachines.join(', ');

  const dialogTitle = isPendingMode
    ? targetMachines.length > 1
      ? t`Share sign-ins with ${ph({ machines: machinesLabel })}?`
      : t`Share sign-ins with ${ph({ machine: primaryMachine })}?`
    : t`Share sign-ins with a machine`;

  const dialogDescription = isPendingMode
    ? pending?.run_label
      ? t`Requested for ${ph({ run: pending.run_label })}. Choose how long these sign-ins stay available.`
      : t`Choose how long these sign-ins stay available on the other machine.`
    : t`Pick a machine, the sign-ins to share, and when access should end.`;

  const rememberLabel =
    targetMachines.length > 1
      ? t`Don't ask again for these machines`
      : t`Don't ask again for ${ph({ machine: primaryMachine })}`;

  const unsupportedSites = (activePlan?.sites ?? []).filter((site) => !site.supported);
  const allSitesUnsupported =
    Boolean(activePlan?.sites.length) && unsupportedSites.length === activePlan?.sites.length;

  const canConfirm = isPendingMode
    ? Boolean(pending && activePlan && activePlan.items.length > 0 && !allSitesUnsupported) &&
      !approveMutation.isPending &&
      !declineMutation.isPending
    : Boolean(
        effectiveSiteId &&
          effectiveSelectedProviders.length > 0 &&
          activePlan &&
          activePlan.items.length > 0 &&
          !allSitesUnsupported &&
          !planMutation.isPending,
      ) && !approveMutation.isPending;

  const handleConfirm = () => {
    setSubmitError(null);
    const untilRecalled = selectedDurationMeta?.untilRecalled ?? false;
    const durationSeconds = untilRecalled ? undefined : (selectedDurationMeta?.seconds ?? DEFAULT_DURATION_S);
    const askPatch = rememberForSite
      ? {
          remember_for_site: true,
          ask_mode: 'once_per_site' as const,
          ask_scope: 'site' as const,
        }
      : { remember_for_site: false };

    if (pending) {
      approveMutation.mutate(
        {
          request_id: pending.request_id,
          until_recalled: untilRecalled,
          duration_seconds: durationSeconds,
          ...askPatch,
        },
        {
          onSuccess: () => {
            toast.success(
              targetMachines.length > 1
                ? t`Shared sign-ins with ${ph({ machines: machinesLabel })}.`
                : t`Shared sign-ins with ${ph({ machine: primaryMachine })}.`,
            );
            onCompleted?.();
            onOpenChange(false);
          },
          onError: (error) => {
            setSubmitError(extractErrorMessage(error, t`Could not share these sign-ins.`));
          },
        },
      );
      return;
    }

    approveMutation.mutate(
      {
        site: effectiveSiteId,
        providers: effectiveSelectedProviders,
        until_recalled: untilRecalled,
        duration_seconds: durationSeconds,
        ...askPatch,
      },
      {
        onSuccess: () => {
          toast.success(t`Shared sign-ins with ${ph({ machine: primaryMachine })}.`);
          onCompleted?.();
          onOpenChange(false);
        },
        onError: (error) => {
          setSubmitError(extractErrorMessage(error, t`Could not share these sign-ins.`));
        },
      },
    );
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (nextOpen) {
      onOpenChange(true);
      return;
    }
    if (approveMutation.isPending || declineMutation.isPending) return;
    if (pending) {
      declineMutation.mutate(pending.request_id, {
        onSuccess: () => {
          toast.info(t`Did not share sign-ins with ${ph({ machine: primaryMachine })}.`);
          onOpenChange(false);
        },
        onError: () => {
          onOpenChange(false);
        },
      });
      return;
    }
    onOpenChange(false);
  };

  const toggleProvider = (providerId: string, checked: boolean) => {
    setSubmitError(null);
    setSelectedProviderIds((current) => {
      const base =
        current.length > 0 ? current : effectiveSelectedProviders;
      if (checked) {
        return base.includes(providerId) ? base : [...base, providerId];
      }
      return base.filter((id) => id !== providerId);
    });
  };

  return (
    <DialogFrame
      open={open}
      onOpenChange={handleOpenChange}
      icon={<KeyRoundIcon aria-hidden="true" className="size-4 text-muted-foreground" />}
      title={dialogTitle}
      description={dialogDescription}
      bodyInset="title"
      cancelLabel={isPendingMode ? t`Don't share` : t`Cancel`}
      confirm={{
        label: t`Share sign-ins`,
        pendingLabel: t`Sharing…`,
        pending: approveMutation.isPending,
        disabled: !canConfirm,
        onConfirm: handleConfirm,
      }}
      contentProps={{ 'data-delegation-dialog': isPendingMode ? 'pending' : 'manual' }}
      growDown
    >
      <div className="grid gap-4">
        {isPendingMode ? (
          <div className="grid gap-1">
            <span className="text-xs font-medium text-muted-foreground">
              {targetMachines.length > 1 ? t`Machines` : t`Machine`}
            </span>
            <span className="text-sm font-medium text-foreground">{machinesLabel}</span>
          </div>
        ) : (
          <>
            <div className="grid gap-1.5">
              <Label htmlFor="clio-delegation-site">{t`Machine`}</Label>
              <Select
                value={effectiveSiteId}
                onValueChange={(value) => {
                  setSelectedSiteId(value);
                  setSubmitError(null);
                }}
              >
                <SelectTrigger className="w-full" id="clio-delegation-site">
                  <SelectValue placeholder={t`Choose a machine`} />
                </SelectTrigger>
                <SelectContent>
                  {sites.map((site) => (
                    <SelectItem key={site.id} value={site.id}>
                      {formatDelegationMachineName(site.label, site.id, siteNames)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid gap-1.5">
              <span className="text-xs font-medium text-foreground">{t`Sign-ins to share`}</span>
              {shareableProviders.length > 0 ? (
                <div className="grid gap-1.5">
                  {shareableProviders.map((provider) => {
                    const checked = effectiveSelectedProviders.includes(provider.id);
                    const name = formatDelegationProviderName(provider.id, provider.title);
                    const checkboxId = `clio-delegation-provider-${provider.id}`;
                    return (
                      <label
                        key={provider.id}
                        htmlFor={checkboxId}
                        className="flex cursor-pointer items-center gap-2 text-sm text-foreground"
                      >
                        <Checkbox
                          id={checkboxId}
                          checked={checked}
                          onCheckedChange={(value) => toggleProvider(provider.id, value === true)}
                        />
                        <span>{name}</span>
                      </label>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {t`No signed-in providers are turned on for other machines.`}
                </p>
              )}

              {offSignedInProviders.length > 0 ? (
                <div className="mt-1 grid gap-1 rounded-md border border-border/60 bg-muted/25 px-3 py-2 text-xs text-muted-foreground">
                  <span className="font-medium text-foreground">{t`Unavailable on other machines`}</span>
                  {offSignedInProviders.map((provider) => {
                    const name = formatDelegationProviderName(provider.id, provider.title);
                    const info = provider.swarm
                      ? swarmPhrase(provider.swarm, { providerName: name })
                      : null;
                    return (
                      <div key={provider.id} className="flex items-center justify-between gap-2">
                        <span>{name}</span>
                        {info ? (
                          <span className="inline-flex items-center gap-1">
                            <span>{info.line}</span>
                            <InfoTip label={t`About using this on other machines`}>
                              <p>{info.hover}</p>
                            </InfoTip>
                          </span>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              ) : null}
            </div>
          </>
        )}

        <div className="grid gap-1.5">
          <Label htmlFor="clio-delegation-duration">{t`Share until`}</Label>
          <Select
            value={effectiveDurationChoice}
            onValueChange={(value) => {
              setDurationChoice(value);
              setSubmitError(null);
            }}
          >
            <SelectTrigger className="w-full" id="clio-delegation-duration">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {durationChoices.map((choice) => (
                <SelectItem key={choice.value} value={choice.value}>
                  {choice.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {maxTtlS != null ? (
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span>
                {t`Maximum duration allowed by policy: ${ph({ duration: formatDelegationDuration(maxTtlS) })}`}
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
        </div>

        <div className="grid gap-1.5 border-t border-border pt-3" data-slot="delegation-plan-items">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-foreground">{t`How each sign-in behaves`}</span>
            {planMutation.isPending ? (
              <StatusIndicator label={t`Checking…`} tone="running" />
            ) : null}
          </div>
          {activePlan && activePlan.items.length > 0 ? (
            <div className="grid">
              {activePlan.items.map((item) => (
                <PlannedProviderRow
                  key={item.provider}
                  item={item}
                  machineName={targetMachines.length === 1 ? primaryMachine : undefined}
                />
              ))}
            </div>
          ) : !planMutation.isPending ? (
            <p className="text-xs text-muted-foreground">
              {t`Select at least one shareable sign-in to preview how it works on this machine.`}
            </p>
          ) : null}
        </div>

        {activePlan && activePlan.excluded.length > 0 ? (
          <ExcludedProvidersNote excluded={activePlan.excluded} />
        ) : null}

        {allSitesUnsupported && unsupportedSites[0] ? (
          <div
            role="alert"
            className="flex items-start gap-2 border-l-2 border-destructive bg-muted/40 px-3 py-2 text-xs leading-relaxed text-foreground"
          >
            <ShieldAlertIcon
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-destructive"
            />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {unsupportedSites[0].problem ||
                t`This machine cannot accept shared sign-ins right now.`}
            </span>
          </div>
        ) : null}

        {planError ? (
          <p role="alert" className="text-xs leading-relaxed text-destructive">
            {planError}
          </p>
        ) : null}

        {submitError ? (
          <div
            role="alert"
            className="flex items-start gap-2 border-l-2 border-destructive bg-muted/40 px-3 py-2 text-xs leading-relaxed text-foreground"
          >
            <ShieldAlertIcon
              aria-hidden="true"
              className="mt-0.5 size-4 shrink-0 text-destructive"
            />
            <span className="min-w-0 [overflow-wrap:anywhere]">{submitError}</span>
          </div>
        ) : null}

        <label
          className="flex cursor-pointer items-center gap-2 text-sm text-foreground"
          htmlFor="clio-delegation-remember"
        >
          <Checkbox
            id="clio-delegation-remember"
            checked={rememberForSite}
            disabled={approveMutation.isPending || declineMutation.isPending}
            onCheckedChange={(value) => setRememberForSite(value === true)}
          />
          <span>{rememberLabel}</span>
        </label>
      </div>
    </DialogFrame>
  );
}

function ActivePendingDelegationDialog({ prompt }: { prompt: PendingDelegationPrompt }) {
  const credentialsQuery = useAuthCredentials(true);
  const effectivePolicy = useEffectivePolicy();
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const computeSitesQuery = useQuery({
    queryKey: queryKeys.key('compute-sites', settings.endpoint, scope),
    queryFn: ({ signal }) => repository.computeSites(signal),
    staleTime: 10_000,
    retry: false,
  });

  const siteNames = useMemo<ReadonlyMap<string, string>>(() => {
    const map = new Map<string, string>();
    for (const site of computeSitesQuery.data?.sites ?? []) {
      const id = site.id.trim();
      const name = site.name.trim();
      if (id && name) {
        map.set(id, name);
        map.set(id.toLowerCase(), name);
      }
    }
    return map;
  }, [computeSitesQuery.data?.sites]);

  const policyProfile = effectivePolicy.data?.envelope?.profile;
  const maxTtlReason = effectivePolicy.data?.effective?.['secrets.max_remote_grant_ttl_s']?.reason;

  return (
    <DelegationApprovalDialog
      key={prompt.request_id}
      open
      onOpenChange={() => {
        // Pending prompts close once approved or declined via mutation invalidation.
      }}
      pending={prompt}
      siteNames={siteNames}
      policy={credentialsQuery.data?.policy}
      organizationName={organizationDisplayName(policyProfile)}
      contactEmail={policyProfile?.contact_email}
      maxTtlPolicyReason={maxTtlReason}
    />
  );
}

/**
 * App-wide gate mounted inside `AppProviders` that opens `DelegationApprovalDialog`
 * whenever a launch requests credential sharing approval.
 */
export function PendingDelegationGate() {
  const pendingQuery = usePendingDelegations(true);
  const nextPrompt = pendingQuery.data?.pending[0];
  if (!nextPrompt) return null;
  return <ActivePendingDelegationDialog prompt={nextPrompt} />;
}

interface RecallFollowUpNotice {
  machineName: string;
  removedOnSite: boolean;
  manageUrls: Array<{ providerName: string; url: string }>;
}

function DelegationRowEntry({
  delegation,
  siteNames,
  expanded,
  recalling,
  onToggle,
  onRecall,
}: {
  delegation: Delegation;
  siteNames?: ReadonlyMap<string, string>;
  expanded: boolean;
  recalling: boolean;
  onToggle: () => void;
  onRecall: (delegation: Delegation, machineName: string) => void;
}) {
  const machineName = formatDelegationMachineName(
    delegation.site_label,
    delegation.site_id,
    siteNames,
  );
  const providersList = formatDelegationProvidersList(delegation.providers);
  const endDate = formatDelegationEndDate(delegation.lease_until, delegation.until_recalled);
  const status = formatDelegationStatus(delegation, machineName);
  const reasonNote = formatDelegationNote(delegation, machineName);
  const showInlineReason = delegation.state !== 'working' && Boolean(reasonNote);
  const canRecall = delegation.state !== 'ended';

  const detailItems: KeyValueItem[] = [
    {
      label: t`Machine`,
      value: machineName,
      wrap: true,
    },
    {
      label: t`Sign-ins`,
      value: providersList,
      wrap: true,
    },
    {
      label: t`Ends`,
      value:
        delegation.state === 'ended' && delegation.ended_at
          ? formatDelegationDateTime(delegation.ended_at) || t`Ended`
          : endDate,
      wrap: true,
    },
  ];
  if (reasonNote && !showInlineReason) {
    detailItems.push({
      label: t`Note`,
      value: reasonNote,
      wrap: true,
    });
  }

  return (
    <div
      className="border-b border-border/60 last:border-b-0"
      data-delegation-state={delegation.state}
      data-slot="auth-delegation-entry"
    >
      <ItemRow
        actionsWidth={0}
        className="@min-sm:grid-cols-[var(--item-icon)_minmax(0,1fr)_max-content_minmax(var(--item-slot),max-content)]!"
        icon={<ServerIcon aria-hidden="true" className="size-4 text-muted-foreground" />}
        meta={t`${ph({ providers: providersList })}, ${ph({ endDate })}`}
        slot={
          canRecall ? (
            <Button
              type="button"
              size="xs"
              variant="outline"
              disabled={recalling}
              onClick={() => onRecall(delegation, machineName)}
            >
              {recalling ? t`Taking back…` : t`Take back`}
            </Button>
          ) : null
        }
        slotWidth={canRecall ? 112 : 0}
        status={<StatusIndicator label={status.label} tone={status.tone} />}
        statusWidth={228}
        title={
          <ItemRowTrigger aria-expanded={expanded} onClick={onToggle}>
            {machineName}
          </ItemRowTrigger>
        }
        wrapMeta
        wrapTitle
      />
      {showInlineReason ? (
        <p
          className="px-2 pb-2 pl-9 text-xs leading-relaxed text-muted-foreground"
          data-slot="auth-delegation-reason"
        >
          {reasonNote}
        </p>
      ) : null}
      {expanded ? (
        <div className="bg-muted/20 px-4 py-2.5 pl-9" data-slot="auth-delegation-details">
          <KeyValueGrid items={detailItems} variant="facts" />
        </div>
      ) : null}
    </div>
  );
}

/**
 * Settings section ("On other machines") listing sign-ins shared with remote
 * machines, optional policy rows, manual sharing dialog, and one-click recall.
 */
export function AuthDelegationsSection({
  showPolicyRows = true,
  hideWhenUnsupported = false,
  className,
}: {
  showPolicyRows?: boolean;
  hideWhenUnsupported?: boolean;
  className?: string;
}) {
  const delegationsQuery = useAuthDelegations({ include_recalled: true });
  const sitesQuery = useDelegationSites({ probe: false });
  const credentialsQuery = useAuthCredentials(true);
  const recallMutation = useRecallAuthDelegation();
  const revokeApproval = useRevokeSiteApproval();
  const effectivePolicy = useEffectivePolicy();
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const computeSitesQuery = useQuery({
    queryKey: queryKeys.key('compute-sites', settings.endpoint, scope),
    queryFn: ({ signal }) => repository.computeSites(signal),
    staleTime: 10_000,
    retry: false,
  });

  const [shareOpen, setShareOpen] = useState(false);
  const [showEnded, setShowEnded] = useState(false);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [recallingId, setRecallingId] = useState<string | null>(null);
  const [followUpNotice, setFollowUpNotice] = useState<RecallFollowUpNotice | null>(null);

  const siteNames = useMemo<ReadonlyMap<string, string>>(() => {
    const map = new Map<string, string>();
    for (const site of computeSitesQuery.data?.sites ?? []) {
      const id = site.id.trim();
      const name = site.name.trim();
      if (id && name) {
        map.set(id, name);
        map.set(id.toLowerCase(), name);
      }
    }
    for (const site of sitesQuery.data?.sites ?? []) {
      const id = site.id.trim();
      const label = site.label.trim();
      if (id && label && !map.has(id)) {
        map.set(id, label);
        map.set(id.toLowerCase(), label);
      }
    }
    return map;
  }, [computeSitesQuery.data?.sites, sitesQuery.data?.sites]);

  const unsupported =
    isAuthDelegationsUnsupported(delegationsQuery.error) ||
    isAuthDelegationsUnsupported(credentialsQuery.error);

  if (unsupported && hideWhenUnsupported) return null;

  const effective = effectivePolicy.data?.effective ?? {};
  const policyProfile = effectivePolicy.data?.envelope?.profile;
  const orgName = organizationDisplayName(policyProfile);
  const contactEmail = policyProfile?.contact_email;

  const policy = credentialsQuery.data?.policy;
  const forwardingEntry = effective['secrets.allow_remote_grant_forwarding'];
  const maxTtlEntry = effective['secrets.max_remote_grant_ttl_s'];

  const forwardingAllowed =
    policy?.allow_remote_grant_forwarding ??
    (typeof forwardingEntry?.value === 'boolean' ? forwardingEntry.value : true);
  const forwardingLocked = Boolean(
    policy?.policy_locked || forwardingEntry?.locked || !forwardingAllowed,
  );
  const forwardingReason =
    forwardingEntry?.reason ||
    (policy?.policy_locked || !forwardingAllowed
      ? t`Managed by your organization's secret-storage policy.`
      : undefined);

  const maxTtlS =
    policy?.max_remote_grant_ttl_s ??
    (typeof maxTtlEntry?.value === 'number' && maxTtlEntry.value > 0 ? maxTtlEntry.value : null);
  const maxTtlLocked = Boolean(policy?.policy_locked || maxTtlEntry?.locked);
  const maxTtlReason =
    maxTtlEntry?.reason ||
    (policy?.policy_locked ? t`Managed by your organization's secret-storage policy.` : undefined);

  const sites = sitesQuery.data?.sites ?? [];
  const delegations = delegationsQuery.data?.delegations ?? [];
  const activeDelegations = delegations.filter((item) => item.state !== 'ended');
  const endedDelegations = delegations.filter((item) => item.state === 'ended');

  const handleRecall = (delegation: Delegation, machineName: string) => {
    setRecallingId(delegation.id);
    recallMutation.mutate(delegation.id, {
      onSuccess: (result: RecallAuthDelegationResponse) => {
        const feedback = formatRecallOutcome(result, machineName);
        if (feedback.tone === 'success') {
          toast.success(feedback.message);
        } else {
          toast.info(feedback.message);
        }
        const manageEntries = Object.entries(result.recall.manage_urls ?? {})
          .filter(([, url]) => Boolean(url && url.trim()))
          .map(([providerId, url]) => ({
            providerName: formatDelegationProviderName(providerId),
            url,
          }));
        if (manageEntries.length > 0) {
          setFollowUpNotice({
            machineName,
            removedOnSite: result.removed_on_site,
            manageUrls: manageEntries,
          });
        }
      },
      onError: (error) => {
        toast.error(
          extractErrorMessage(
            error,
            t`Could not take back sign-ins from ${ph({ machine: machineName })}.`,
          ),
        );
      },
      onSettled: () => {
        setRecallingId((current) => (current === delegation.id ? null : current));
      },
    });
  };

  const approvedSites = Object.entries(credentialsQuery.data?.approved_sites ?? {});

  const handleAskAgain = (siteId: string, machineName: string) => {
    revokeApproval.mutate(siteId, {
      onSuccess: () => {
        toast.success(t`The next run on ${ph({ machine: machineName })} asks you first.`);
      },
      onError: (error) => {
        toast.error(
          extractErrorMessage(
            error,
            t`Could not change what ${ph({ machine: machineName })} may do without asking.`,
          ),
        );
      },
    });
  };

  const toggleExpanded = (id: string) => {
    setExpandedIds((current) => ({ ...current, [id]: !current[id] }));
  };

  const showShareButton = sites.length > 0;
  const shareButton = !showShareButton ? null : !forwardingAllowed ? (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          className="inline-flex shrink-0"
          data-slot="delegation-share-disabled-trigger"
          tabIndex={0}
        >
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled
            className="pointer-events-none"
          >
            {t`Share with a machine…`}
          </Button>
        </span>
      </TooltipTrigger>
      <TooltipContent>
        {forwardingReason ||
          t`Sharing credentials with other machines is disabled by your organization's policy.`}
      </TooltipContent>
    </Tooltip>
  ) : (
    <Button
      type="button"
      size="sm"
      variant="outline"
      className="shrink-0"
      disabled={delegationsQuery.isPending || unsupported}
      onClick={() => {
        void sitesQuery.refetch();
        void credentialsQuery.refetch();
        setShareOpen(true);
      }}
    >
      {t`Share with a machine…`}
    </Button>
  );

  return (
    <section
      aria-label={t`On other machines`}
      className={cn('grid min-w-0 gap-1', className)}
      data-slot="auth-delegations-section"
    >
      <div className="mt-6 flex flex-wrap items-center justify-between gap-2">
        <SettingsGroupLabel className="mt-0">{t`On other machines`}</SettingsGroupLabel>
        {shareButton}
      </div>

      {delegationsQuery.isPending && !delegationsQuery.data ? (
        <div className={SETTINGS_COLUMN}>
          <StateView kind="loading" size="row" title={t`Checking sign-ins on other machines…`} />
        </div>
      ) : unsupported ? (
        <div className={SETTINGS_COLUMN}>
          <StateView
            kind="unavailable"
            size="row"
            title={t`This service does not support sharing sign-ins with other machines.`}
          />
        </div>
      ) : delegationsQuery.error && !delegationsQuery.data ? (
        <div className={SETTINGS_COLUMN}>
          <StateView
            action={{ label: t`Retry`, onClick: () => void delegationsQuery.refetch() }}
            kind="error"
            size="row"
            title={t`Could not load sign-ins on other machines.`}
          />
        </div>
      ) : (
        <>
          {showPolicyRows && (forwardingLocked || !forwardingAllowed) ? (
            <SettingsRow
              description={t`Controls whether sign-ins on this computer may be shared with other machines.`}
              note={
                <PolicyLockBadge
                  contactEmail={contactEmail}
                  organizationName={orgName}
                  reason={forwardingReason}
                />
              }
              title={t`Sharing with other machines`}
            >
              <span className="text-sm text-foreground">
                {forwardingAllowed ? t`Allowed` : t`Blocked`}
              </span>
            </SettingsRow>
          ) : null}

          {showPolicyRows && (maxTtlLocked || maxTtlS != null) ? (
            <SettingsRow
              description={t`Longest time a shared sign-in may stay active on another machine.`}
              note={
                maxTtlLocked ? (
                  <PolicyLockBadge
                    contactEmail={contactEmail}
                    organizationName={orgName}
                    reason={maxTtlReason}
                  />
                ) : undefined
              }
              title={t`Maximum sharing duration`}
            >
              <span className="text-sm text-foreground">
                {maxTtlS != null ? formatDelegationDuration(maxTtlS) : t`No limit`}
              </span>
            </SettingsRow>
          ) : null}

          {followUpNotice ? (
            <div
              role="status"
              data-slot="delegation-recall-followup"
              className="my-2 flex items-start justify-between gap-2.5 border-l-2 border-primary/70 bg-muted/40 px-3 py-2 text-xs leading-relaxed"
            >
              <div className="grid min-w-0 gap-1">
                <p className="text-foreground">
                  {followUpNotice.removedOnSite
                    ? t`Sign-ins removed from ${ph({ machine: followUpNotice.machineName })}. If you also want to end access at the provider, manage it here:`
                    : t`${agent} stopped renewing sign-ins for ${ph({ machine: followUpNotice.machineName })} and will remove the saved copy when that machine is reachable. If you cannot wait, revoke or rotate access at the provider:`}
                </p>
                <div className="flex flex-wrap gap-3">
                  {followUpNotice.manageUrls.map((item) => (
                    <a
                      key={item.url}
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 font-medium text-primary underline-offset-2 hover:underline"
                    >
                      {item.providerName}
                      <ExternalLinkIcon aria-hidden="true" className="size-3" />
                    </a>
                  ))}
                </div>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t`Dismiss notice`}
                className="size-6 shrink-0 text-muted-foreground"
                onClick={() => setFollowUpNotice(null)}
              >
                <CloseIcon aria-hidden="true" className="size-3.5" />
              </Button>
            </div>
          ) : null}

          {activeDelegations.length > 0 ? (
            <ItemList className="border-t border-border/70" label={t`Sign-ins on other machines`}>
              {activeDelegations.map((delegation) => (
                <DelegationRowEntry
                  key={delegation.id}
                  delegation={delegation}
                  siteNames={siteNames}
                  expanded={Boolean(expandedIds[delegation.id])}
                  recalling={recallingId === delegation.id}
                  onToggle={() => toggleExpanded(delegation.id)}
                  onRecall={handleRecall}
                />
              ))}
            </ItemList>
          ) : (
            <div className={SETTINGS_COLUMN}>
              <StateView
                kind="empty"
                size="row"
                title={t`No sign-ins are currently shared with other machines.`}
              />
            </div>
          )}

          {approvedSites.map(([siteId, providerIds]) => {
            const machineName = formatDelegationMachineName(undefined, siteId, siteNames);
            const providersList = providerIds.map((id) => formatDelegationProviderName(id)).join(', ');
            return (
              <SettingsRow
                description={t`Runs there get ${ph({ providers: providersList })} without asking you. Asking again leaves what is shared now in place.`}
                key={siteId}
                title={t`${ph({ machine: machineName })} does not ask`}
              >
                <Button
                  data-slot="site-approval-revoke"
                  disabled={revokeApproval.isPending}
                  onClick={() => handleAskAgain(siteId, machineName)}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  {t`Ask again`}
                </Button>
              </SettingsRow>
            );
          })}

          {endedDelegations.length > 0 ? (
            <div className="mt-2 grid gap-1">
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="w-fit gap-1 px-1.5 text-xs text-muted-foreground"
                aria-expanded={showEnded}
                onClick={() => setShowEnded((value) => !value)}
              >
                {showEnded ? (
                  <ChevronDownIcon aria-hidden="true" className="size-3.5" />
                ) : (
                  <ChevronRightIcon aria-hidden="true" className="size-3.5" />
                )}
                {plural(endedDelegations.length, {
                  one: '# ended sharing record',
                  other: '# ended sharing records',
                })}
              </Button>
              {showEnded ? (
                <ItemList
                  className="border-t border-border/70"
                  label={t`Ended sign-in sharing records`}
                >
                  {endedDelegations.map((delegation) => (
                    <DelegationRowEntry
                      key={delegation.id}
                      delegation={delegation}
                      siteNames={siteNames}
                      expanded={Boolean(expandedIds[delegation.id])}
                      recalling={false}
                      onToggle={() => toggleExpanded(delegation.id)}
                      onRecall={handleRecall}
                    />
                  ))}
                </ItemList>
              ) : null}
            </div>
          ) : null}
        </>
      )}

      {shareOpen ? (
        <DelegationApprovalDialog
          open={shareOpen}
          onOpenChange={setShareOpen}
          sites={sites}
          catalogProviders={credentialsQuery.data?.providers ?? []}
          siteNames={siteNames}
          policy={policy}
          organizationName={orgName}
          contactEmail={contactEmail}
          maxTtlPolicyReason={maxTtlReason}
        />
      ) : null}
    </section>
  );
}
