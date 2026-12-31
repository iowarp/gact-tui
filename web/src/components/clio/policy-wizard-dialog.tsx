import {
  TransportError,
  type CompiledPolicyBundle,
  type PolicyProfile,
  type WirePreviewComparison,
} from '@clio/core/v3';
import {
  CheckIcon,
  CopyIcon,
  DownloadIcon,
  EyeIcon,
  ShieldCheckIcon,
  WifiIcon,
} from 'lucide-react';
import { RefreshIcon } from '@clio/view-kit/react/icon-vocabulary';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import {
  Stepper,
  StepperContent,
  StepperIndicator,
  StepperItem,
  StepperNav,
  StepperPanel,
  StepperSeparator,
  StepperTitle,
  StepperTrigger,
} from '@/components/reui/stepper';
import { Button } from '@clio/view-kit/react/button';
import { Checkbox } from '@clio/view-kit/react/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@clio/view-kit/react/dialog';
import { Input } from '@clio/view-kit/react/input';
import { Label } from '@clio/view-kit/react/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Switch } from '@/components/ui/switch';
import {
  useCompilePolicy,
  usePolicyTemplate,
  usePreviewPolicyWire,
  useProbeCollectorUrl,
} from '@/hooks/use-policy-telemetry';
import { vocab } from '@/lib/brand-vocabulary';
import { copyText } from '@clio/view-kit/react/clipboard';
import { cn } from '@clio/view-kit/react/cn';
import { ph, t } from '@lingui/core/macro';

const { agent } = vocab;
import { InfoTip } from '@clio/view-kit/react/info-tip';
import {
  formatRemovedItemsSummary,
  getProviderOptions,
  policyKeyLabel,
  providerLabel,
  telemetrySignalLabel,
} from './policy-display-labels';
import { PolicyPayloadPreview } from './policy-payload-preview';
import { StatusIndicator } from '@clio/view-kit/react/status-indicator';
import { Tag } from './primitives/tag';
import { downloadText } from '@clio/view-kit/a2ui/surface-export';

interface PolicyWizardDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialProfile?: PolicyProfile | null;
}

const DEFAULT_TEMPLATE: PolicyProfile = {
  profile_id: 'organization',
  version: '1.0.0',
  name: 'Organization',
  organization: '',
  description: '',
  contact_email: '',
  reason: 'Managed by organization policy',
  models: {
    allowed_providers: ['copilot', 'openai', 'anthropic'],
    require_approved_providers: true,
  },
  workspace: {
    default_classification: 'public',
    require_data_classification: false,
  },
  security: {
    sandbox_required: true,
    hooks_managed_only: false,
  },
  provenance: {
    agentic: {
      store: 'native',
      max_remote_tier: 'metadata',
      allow_dev_factory: false,
    },
    artifacts: {
      provider: 'native',
      max_remote_tier: 'redacted',
    },
  },
  telemetry: {
    enabled: true,
    max_tier: 'metadata',
    collector_url: '',
    signals: ['metrics', 'traces', 'logs'],
    identity_mode: 'pseudonymous_cohort',
    org_unit: '',
    allow_external_collectors: false,
    product_metrics: true,
    domain_metrics: true,
  },
};

function cloneWithoutLegacyFields(profile: PolicyProfile): PolicyProfile {
  const copy = JSON.parse(JSON.stringify(profile)) as Record<string, unknown>;
  delete copy.privacy;
  return copy as unknown as PolicyProfile;
}

/**
 * Hydrate the form from the backend Organization template while keeping
 * organization name and contact email blank so IT fills in their own values.
 */
function prepareTemplateProfile(template: PolicyProfile): PolicyProfile {
  const next = cloneWithoutLegacyFields(template);
  const placeholderOrg = next.organization?.trim().toLowerCase();
  if (!placeholderOrg || placeholderOrg === 'organization') {
    next.organization = '';
  }
  const placeholderEmail = next.contact_email?.trim().toLowerCase();
  if (!placeholderEmail || placeholderEmail.endsWith('@organization.example')) {
    next.contact_email = '';
  }
  return next;
}

function compileErrorMessage(error: unknown): string {
  if (error instanceof TransportError && error.status === 422) {
    const raw = error.message.toLowerCase();
    if (raw.includes('empty_allowed_providers') || raw.includes('allowed_providers')) {
      return t`Select at least one approved model provider in Step 2 before compiling this policy.`;
    }
  }
  return error instanceof Error ? error.message : t`Could not compile policy deployment pack.`;
}

/**
 * Four-step Organization Policy & Telemetry Wizard (Hub admin tool).
 * Starts from the single Organization template (`GET /v1/policy/template`) and
 * presents plain-word switches with recommended defaults marked.
 */
export function PolicyWizardDialog({
  open,
  onOpenChange,
  initialProfile,
}: PolicyWizardDialogProps) {
  const templateQuery = usePolicyTemplate();
  const compileMutation = useCompilePolicy();
  const previewMutation = usePreviewPolicyWire();
  const probeMutation = useProbeCollectorUrl();

  const [step, setStep] = useState(1);
  const [profile, setProfile] = useState<PolicyProfile>(() =>
    initialProfile
      ? cloneWithoutLegacyFields(initialProfile)
      : cloneWithoutLegacyFields(DEFAULT_TEMPLATE),
  );
  const [compiled, setCompiled] = useState<CompiledPolicyBundle | null>(null);
  const [showLockedKeys, setShowLockedKeys] = useState(false);
  const [wirePreview, setWirePreview] = useState<WirePreviewComparison | null>(null);
  const dirtyRef = useRef(false);

  useEffect(() => {
    if (!initialProfile && !dirtyRef.current && templateQuery.data?.template) {
      setProfile(prepareTemplateProfile(templateQuery.data.template));
    }
  }, [initialProfile, templateQuery.data]);

  const orgNameId = useId();
  const contactId = useId();
  const collectorUrlId = useId();
  const orgUnitId = useId();

  const updateProfile = (updater: (prev: PolicyProfile) => PolicyProfile) => {
    dirtyRef.current = true;
    setProfile(updater);
    setCompiled(null);
  };

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setStep(1);
      setCompiled(null);
      setWirePreview(null);
      compileMutation.reset();
      probeMutation.reset();
      dirtyRef.current = false;
      if (initialProfile) {
        setProfile(cloneWithoutLegacyFields(initialProfile));
      } else if (templateQuery.data?.template) {
        setProfile(prepareTemplateProfile(templateQuery.data.template));
      } else {
        setProfile(cloneWithoutLegacyFields(DEFAULT_TEMPLATE));
      }
    }
    onOpenChange(nextOpen);
  };

  const providers = useMemo(() => getProviderOptions(), []);

  const allowedProviders = profile.models?.allowed_providers ?? [];
  const requireApproved = profile.models?.require_approved_providers ?? true;
  const missingProviders = requireApproved && allowedProviders.length === 0;

  const agenticStore = profile.provenance?.agentic?.store ?? 'native';
  const telemetryEnabled = profile.telemetry?.enabled ?? true;
  const telemetrySignals: ('metrics' | 'traces' | 'logs')[] = profile.telemetry?.signals ?? [
    'metrics',
    'traces',
    'logs',
  ];
  const identityMode =
    profile.telemetry?.identity_mode === 'attributed' ? 'attributed' : 'pseudonymous_cohort';

  const toggleProvider = (providerId: string, checked: boolean) => {
    updateProfile((prev) => {
      const current = prev.models?.allowed_providers ?? [];
      const next = checked
        ? Array.from(new Set([...current, providerId]))
        : current.filter((item) => item !== providerId);
      return {
        ...prev,
        models: {
          ...prev.models,
          allowed_providers: next,
        },
      };
    });
  };

  const setAgenticStore = (store: 'native' | 'flowcept') => {
    updateProfile((prev) => {
      const currentSignals: ('metrics' | 'traces' | 'logs')[] = prev.telemetry?.signals ?? [
        'metrics',
        'traces',
        'logs',
      ];
      // Selecting Flowcept defaults telemetry signals to metrics + logs to avoid step-span overlap.
      const filtered =
        store === 'flowcept'
          ? currentSignals.filter((s) => s !== 'traces')
          : currentSignals.length
            ? currentSignals
            : (['metrics', 'traces', 'logs'] as ('metrics' | 'traces' | 'logs')[]);
      const nextSignals: ('metrics' | 'traces' | 'logs')[] = filtered.length
        ? filtered
        : ['metrics', 'logs'];
      return {
        ...prev,
        provenance: {
          ...prev.provenance,
          agentic: {
            ...prev.provenance?.agentic,
            store,
          },
        },
        telemetry: {
          ...prev.telemetry,
          signals: nextSignals,
        },
      };
    });
  };

  const toggleSignal = (signal: 'metrics' | 'traces' | 'logs', checked: boolean) => {
    updateProfile((prev) => {
      const current = prev.telemetry?.signals ?? [];
      const next = checked
        ? Array.from(new Set([...current, signal]))
        : current.filter((item) => item !== signal);
      return {
        ...prev,
        telemetry: {
          ...prev.telemetry,
          signals: next,
        },
      };
    });
  };

  const runWirePreview = async () => {
    try {
      const result = await previewMutation.mutateAsync({
        event_type: 'turn_completed',
        status: 'ok',
        summary: 'Analyzed beamline dataset for researcher@example.org using /Users/alex/project',
        payload: {
          prompt_excerpt: 'Run analysis with key sk-proj-1234567890abcdef1234567890abcdef',
          contact: 'researcher@example.org',
          workspace_path: '/Users/alex/research/beamline',
          model_provider: allowedProviders[0] ?? 'copilot',
          tokens_in: 1840,
          tokens_out: 620,
          latency_ms: 1420,
        },
      });
      setWirePreview(result);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t`Could not load preview.`);
    }
  };

  const runCompile = async () => {
    const clean = cloneWithoutLegacyFields(profile);
    const orgName = clean.organization?.trim() ?? '';
    const payload: PolicyProfile = {
      ...clean,
      profile_id: clean.profile_id?.trim() || 'organization',
      name: orgName || clean.name?.trim() || 'Organization',
      organization: orgName,
      reason: orgName
        ? t`Managed by ${ph({ org: orgName })}`
        : clean.reason?.trim() || 'Managed by organization policy',
      telemetry: {
        ...clean.telemetry,
        max_tier: clean.telemetry?.enabled ? 'metadata' : 'off',
      },
    };
    try {
      const bundle = await compileMutation.mutateAsync(payload);
      setCompiled(bundle);
      toast.success(t`Policy deployment pack compiled.`);
    } catch (error) {
      toast.error(compileErrorMessage(error));
    }
  };

  const goToStep = (next: number) => {
    const clamped = Math.max(1, Math.min(4, next));
    setStep(clamped);
    if (clamped === 4 && !wirePreview && !previewMutation.isPending) {
      void runWirePreview();
    }
  };

  const artifactFiles = compiled
    ? [
        {
          filename: 'policy-hub.json',
          label: t`Organization Hub policy`,
          description: t`Signed JSON envelope served by ${agent} Hub to enrolled seats.`,
          content: compiled.artifacts.hub_json,
          mime: 'application/json;charset=utf-8',
        },
        {
          filename: 'clio-policy.yaml',
          label: t`Linux system policy`,
          description: t`Place at /etc/clio/policy.yaml on managed Linux workstations.`,
          content: compiled.artifacts.linux_yaml,
          mime: 'text/yaml;charset=utf-8',
        },
        {
          filename: 'clio-policy.reg',
          label: t`Windows Group Policy registry`,
          description: t`Deploy under HKLM\\SOFTWARE\\Policies via Group Policy or Intune.`,
          content: compiled.artifacts.windows_reg,
          mime: 'text/plain;charset=utf-8',
        },
        {
          filename: 'clio-policy.mobileconfig',
          label: t`macOS MDM configuration profile`,
          description: t`Deploy through Jamf, Kandji, or Apple Business Manager.`,
          content: compiled.artifacts.macos_mobileconfig,
          mime: 'application/x-apple-aspen-config;charset=utf-8',
        },
      ]
    : [];

  const downloadAllArtifacts = () => {
    for (const file of artifactFiles) {
      downloadText(file.content, file.mime, file.filename);
    }
    toast.success(t`Downloaded all four deployment pack files.`);
  };

  const steps = [
    { step: 1, title: t`Organization & Telemetry` },
    { step: 2, title: t`Models & Safety` },
    { step: 3, title: t`Run tracking` },
    { step: 4, title: t`Preview & Export` },
  ];

  const redactionCounts = Object.entries(wirePreview?.redaction_rule_counts ?? {}).filter(
    (entry): entry is [string, number] => typeof entry[1] === 'number' && entry[1] > 0,
  );

  return (
    <Dialog onOpenChange={handleOpenChange} open={open}>
      <DialogContent className="flex max-h-[min(90vh,calc(100dvh-var(--app-banner-offset,0px)-2rem))] flex-col gap-4 overflow-hidden sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{t`Configure organization policy`}</DialogTitle>
          <DialogDescription>
            {t`Set your organization's rules, preview what gets sent, and export setup files for each platform.`}
          </DialogDescription>
        </DialogHeader>

        <Stepper
          className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden"
          indicators={{ completed: <CheckIcon aria-hidden="true" className="size-3.5" /> }}
          onValueChange={(next) => goToStep(next)}
          value={step}
        >
          <div className="grid shrink-0 gap-1.5">
            <StepperNav>
              {steps.map((item, idx) => (
                <StepperItem
                  className={idx < steps.length - 1 ? 'min-w-0 flex-1' : 'min-w-0 shrink-0'}
                  completed={step > item.step}
                  key={item.step}
                  step={item.step}
                >
                  <StepperTrigger className="cursor-pointer gap-2 text-left">
                    <StepperIndicator>{item.step}</StepperIndicator>
                    <StepperTitle className="hidden text-xs whitespace-nowrap sm:inline">
                      {item.title}
                    </StepperTitle>
                  </StepperTrigger>
                  {idx < steps.length - 1 ? <StepperSeparator /> : null}
                </StepperItem>
              ))}
            </StepperNav>
            <p className="text-xs font-medium text-foreground sm:hidden">
              {steps.find((item) => item.step === step)?.title}
            </p>
          </div>

          <StepperPanel className="min-h-0 flex-1 overflow-y-auto pr-1">
            {/* STEP 1: Organization & Telemetry */}
            <StepperContent className="grid gap-5" value={1}>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <Label htmlFor={orgNameId}>{t`Organization name`}</Label>
                  <Input
                    id={orgNameId}
                    onChange={(event) =>
                      updateProfile((prev) => ({ ...prev, organization: event.target.value }))
                    }
                    placeholder={t`Example University`}
                    value={profile.organization ?? ''}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor={contactId}>{t`Administrator contact email`}</Label>
                  <Input
                    id={contactId}
                    onChange={(event) =>
                      updateProfile((prev) => ({ ...prev, contact_email: event.target.value }))
                    }
                    placeholder={t`it-security@example.org`}
                    type="email"
                    value={profile.contact_email ?? ''}
                  />
                </div>
              </div>

              <div className="grid gap-3 border-t border-border/70 pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <h4 className="text-sm font-medium text-foreground">
                      {t`Operational telemetry (summary data only)`}
                    </h4>
                    <InfoTip label={t`About operational telemetry`}>
                      {t`Separate from run tracking (OpenTelemetry / OTLP, capped at metadata): tracks cost, tokens, cache hits, latency, and error counts. Prompts and code are never sent.`}
                    </InfoTip>
                  </div>
                  <Switch
                    checked={telemetryEnabled}
                    onCheckedChange={(checked) =>
                      updateProfile((prev) => ({
                        ...prev,
                        telemetry: {
                          ...prev.telemetry,
                          enabled: checked,
                          max_tier: checked ? 'metadata' : 'off',
                        },
                      }))
                    }
                  />
                </div>

                {telemetryEnabled ? (
                  <div className="grid gap-4">
                    <div className="grid gap-1.5">
                      <div className="flex items-center gap-1.5">
                        <Label htmlFor={collectorUrlId}>{t`Telemetry receiver address`}</Label>
                        <InfoTip label={t`About telemetry receiver`}>
                          {t`Your organization's OpenTelemetry (OTLP) collector or Hub URL (technical key: telemetry.collector_url).`}
                        </InfoTip>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Input
                          className="min-w-0 flex-1"
                          id={collectorUrlId}
                          onChange={(event) =>
                            updateProfile((prev) => ({
                              ...prev,
                              telemetry: { ...prev.telemetry, collector_url: event.target.value },
                            }))
                          }
                          placeholder={t`https://clio-hub.example.org/v1/otel`}
                          spellCheck={false}
                          type="url"
                          value={profile.telemetry?.collector_url ?? ''}
                        />
                        <Button
                          className="cursor-pointer"
                          disabled={probeMutation.isPending}
                          onClick={() =>
                            void probeMutation.mutate(profile.telemetry?.collector_url ?? '')
                          }
                          type="button"
                          variant="outline"
                        >
                          <WifiIcon aria-hidden="true" className="size-3.5" />
                          {probeMutation.isPending ? t`Testing…` : t`Test connection`}
                        </Button>
                      </div>
                      {probeMutation.isSuccess ? (
                        <StatusIndicator
                          label={
                            probeMutation.data.hub_enabled
                              ? t`Connected to organization Hub`
                              : t`Receiver reachable (Hub mode disabled)`
                          }
                          tone="success"
                        />
                      ) : null}
                      {probeMutation.isError ? (
                        <StatusIndicator
                          label={
                            probeMutation.error instanceof Error
                              ? probeMutation.error.message
                              : t`Could not reach receiver address`
                          }
                          tone="error"
                        />
                      ) : null}
                    </div>

                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="grid gap-1.5">
                        <Label htmlFor={orgUnitId}>{t`Department or team`}</Label>
                        <Input
                          id={orgUnitId}
                          onChange={(event) =>
                            updateProfile((prev) => ({
                              ...prev,
                              telemetry: { ...prev.telemetry, org_unit: event.target.value },
                            }))
                          }
                          placeholder={t`Research Computing`}
                          value={profile.telemetry?.org_unit ?? ''}
                        />
                      </div>

                      <div className="grid gap-1.5">
                        <Label>{t`Data types to send`}</Label>
                        <div className="flex flex-wrap items-center gap-4 pt-1.5">
                          {(['metrics', 'traces', 'logs'] as const).map((sig) => (
                            <label
                              className="flex cursor-pointer items-center gap-2 text-sm text-foreground"
                              key={sig}
                            >
                              <Checkbox
                                checked={telemetrySignals.includes(sig)}
                                className="cursor-pointer"
                                onCheckedChange={(checked) => toggleSignal(sig, Boolean(checked))}
                              />
                              {telemetrySignalLabel(sig)}
                            </label>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="grid gap-2">
                      <div className="flex items-center gap-1.5">
                        <Label>{t`Who is identified in telemetry?`}</Label>
                        <InfoTip label={t`About telemetry identity`}>
                          {t`Technical key: telemetry.identity_mode. Controls whether usage batches are grouped by team or linked to a named person.`}
                        </InfoTip>
                      </div>
                      <RadioGroup
                        className="grid gap-2.5 sm:grid-cols-2"
                        onValueChange={(value) =>
                          updateProfile((prev) => ({
                            ...prev,
                            telemetry: {
                              ...prev.telemetry,
                              identity_mode: value as 'pseudonymous_cohort' | 'attributed',
                            },
                          }))
                        }
                        value={identityMode}
                      >
                        <label
                          className={cn(
                            'flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors',
                            identityMode === 'pseudonymous_cohort'
                              ? 'border-primary bg-accent/50'
                              : 'border-border bg-background hover:bg-hover',
                          )}
                        >
                          <RadioGroupItem
                            className="mt-0.5 cursor-pointer"
                            value="pseudonymous_cohort"
                          />
                          <div className="grid gap-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="text-sm font-medium">{t`Team only`}</span>
                              <Tag tone="chip" width="auto">{t`Recommended`}</Tag>
                            </div>
                            <p className="text-xs text-muted-foreground">
                              {t`People are counted under their team, not by name.`}
                            </p>
                          </div>
                        </label>

                        <label
                          className={cn(
                            'flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors',
                            identityMode === 'attributed'
                              ? 'border-primary bg-accent/50'
                              : 'border-border bg-background hover:bg-hover',
                          )}
                        >
                          <RadioGroupItem className="mt-0.5 cursor-pointer" value="attributed" />
                          <div className="grid gap-1">
                            <span className="text-sm font-medium">{t`Named person`}</span>
                            <p className="text-xs text-muted-foreground">
                              {t`Your organization can see which person sent each batch.`}
                            </p>
                          </div>
                        </label>
                      </RadioGroup>
                    </div>
                  </div>
                ) : null}
              </div>
            </StepperContent>

            {/* STEP 2: Approved Models & Safety */}
            <StepperContent className="grid gap-5" value={2}>
              <div className="grid gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-sm font-medium text-foreground">
                    {t`Which model providers are approved for your organization?`}
                  </h4>
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                    <Switch
                      checked={requireApproved}
                      onCheckedChange={(checked) =>
                        updateProfile((prev) => ({
                          ...prev,
                          models: {
                            ...prev.models,
                            require_approved_providers: checked,
                          },
                        }))
                      }
                    />
                    {t`Require approved providers`}
                    <Tag tone="chip" width="auto">{t`Recommended`}</Tag>
                  </label>
                </div>

                {missingProviders ? (
                  <div className="rounded-md border border-border bg-muted/40 p-2.5">
                    <StatusIndicator
                      label={t`Choose at least one approved provider to continue.`}
                      tone="warning"
                    />
                  </div>
                ) : null}

                <div className="grid gap-2 sm:grid-cols-2">
                  {providers.map((item) => {
                    const checked = allowedProviders.includes(item.id);
                    return (
                      <label
                        className={cn(
                          'flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors',
                          checked
                            ? 'border-primary bg-accent/50'
                            : 'border-border bg-background hover:bg-hover',
                        )}
                        key={item.id}
                      >
                        <Checkbox
                          checked={checked}
                          className="mt-0.5 cursor-pointer"
                          onCheckedChange={(value) => toggleProvider(item.id, Boolean(value))}
                        />
                        <div className="grid min-w-0 flex-1 gap-1">
                          <span className="text-sm font-medium text-foreground">{item.label}</span>
                          <p className="text-xs leading-relaxed text-muted-foreground">
                            {item.description}
                          </p>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="grid gap-3 border-t border-border/70 pt-4">
                <h4 className="text-sm font-medium text-foreground">
                  {t`Safety and workspace rules`}
                </h4>

                <label className="flex cursor-pointer items-start justify-between gap-4 rounded-lg border border-border p-3 transition-colors hover:bg-hover">
                  <div className="grid gap-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-foreground">
                        {t`Require sandbox`}
                      </span>
                      <Tag tone="chip" width="auto">{t`Recommended`}</Tag>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {t`Run commands inside the operating-system sandbox so files outside the workspace stay protected.`}
                    </p>
                  </div>
                  <Switch
                    checked={Boolean(profile.security?.sandbox_required)}
                    className="mt-0.5 shrink-0"
                    onCheckedChange={(checked) =>
                      updateProfile((prev) => ({
                        ...prev,
                        security: { ...prev.security, sandbox_required: checked },
                      }))
                    }
                  />
                </label>

                <label className="flex cursor-pointer items-start justify-between gap-4 rounded-lg border border-border p-3 transition-colors hover:bg-hover">
                  <div className="grid gap-0.5">
                    <span className="text-sm font-medium text-foreground">
                      {t`Require data classification`}
                    </span>
                    <p className="text-xs text-muted-foreground">
                      {t`Ask people to label each workspace's sensitivity before using a model.`}
                    </p>
                  </div>
                  <Switch
                    checked={Boolean(profile.workspace?.require_data_classification)}
                    className="mt-0.5 shrink-0"
                    onCheckedChange={(checked) =>
                      updateProfile((prev) => ({
                        ...prev,
                        workspace: { ...prev.workspace, require_data_classification: checked },
                      }))
                    }
                  />
                </label>

                <label className="flex cursor-pointer items-start justify-between gap-4 rounded-lg border border-border p-3 transition-colors hover:bg-hover">
                  <div className="grid gap-0.5">
                    <span className="text-sm font-medium text-foreground">
                      {t`Allow only organization-managed hooks`}
                    </span>
                    <p className="text-xs text-muted-foreground">
                      {t`Block personal or workspace hook scripts and run only hooks deployed by IT.`}
                    </p>
                  </div>
                  <Switch
                    checked={Boolean(profile.security?.hooks_managed_only)}
                    className="mt-0.5 shrink-0"
                    onCheckedChange={(checked) =>
                      updateProfile((prev) => ({
                        ...prev,
                        security: { ...prev.security, hooks_managed_only: checked },
                      }))
                    }
                  />
                </label>
              </div>
            </StepperContent>

            {/* STEP 3: Run tracking */}
            <StepperContent className="grid gap-5" value={3}>
              <div className="grid gap-2.5">
                <div className="flex items-center gap-1.5">
                  <h4 className="text-sm font-medium text-foreground">
                    {t`Where should run tracking be stored?`}
                  </h4>
                  <InfoTip label={t`About run tracking`}>
                    {t`Technical key: provenance.agentic.store. Records step-by-step agent runs and tool calls. Choose one destination exclusively.`}
                  </InfoTip>
                </div>
                <RadioGroup
                  className="grid gap-2.5 sm:grid-cols-2"
                  onValueChange={(value) => setAgenticStore(value as 'native' | 'flowcept')}
                  value={agenticStore}
                >
                  <label
                    className={cn(
                      'flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors',
                      agenticStore === 'native'
                        ? 'border-primary bg-accent/50'
                        : 'border-border bg-background hover:bg-hover',
                    )}
                  >
                    <RadioGroupItem className="mt-0.5 cursor-pointer" value="native" />
                    <div className="grid gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium">{t`On this computer`}</span>
                        <Tag tone="chip" width="auto">{t`Recommended`}</Tag>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {t`Keep step-by-step run history on each computer with automatic cleanup; no central server required.`}
                      </p>
                    </div>
                  </label>

                  <label
                    className={cn(
                      'flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors',
                      agenticStore === 'flowcept'
                        ? 'border-primary bg-accent/50'
                        : 'border-border bg-background hover:bg-hover',
                    )}
                  >
                    <RadioGroupItem className="mt-0.5 cursor-pointer" value="flowcept" />
                    <div className="grid gap-1">
                      <div className="flex items-center gap-1.5">
                        <span className="text-sm font-medium">{t`Central server`}</span>
                        <InfoTip label={t`About central server run tracking`}>
                          {t`Uses Flowcept to store run records on a central server with local buffering until storage is confirmed.`}
                        </InfoTip>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {t`Send run history to a shared organization server, with local buffering until storage is confirmed.`}
                      </p>
                    </div>
                  </label>
                </RadioGroup>

                {agenticStore === 'flowcept' ? (
                  <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                    {t`Traces were turned off automatically because the central server already records run steps. Unsent local batches stay on disk until storage is confirmed.`}
                  </p>
                ) : null}
              </div>
            </StepperContent>

            {/* STEP 4: Preview What Gets Sent & Deployment Pack Export */}
            <StepperContent className="grid gap-5" value={4}>
              <div className="grid gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <h4 className="text-sm font-medium text-foreground">
                      {t`Preview what gets sent`}
                    </h4>
                    <InfoTip label={t`About outgoing data preview`}>
                      {t`Runs a live backend pass comparing summary-only operational telemetry against an opt-in support bundle cleaned by Redactor v2.`}
                    </InfoTip>
                  </div>
                  <Button
                    className="cursor-pointer"
                    disabled={previewMutation.isPending}
                    onClick={() => void runWirePreview()}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    <EyeIcon aria-hidden="true" className="size-3.5" />
                    {previewMutation.isPending ? t`Refreshing…` : t`Refresh preview`}
                  </Button>
                </div>

                {wirePreview ? (
                  <div className="grid gap-3">
                    {redactionCounts.length ? (
                      <StatusIndicator
                        icon={
                          <ShieldCheckIcon aria-hidden="true" className="size-3.5 text-primary" />
                        }
                        label={t`Removed ${ph({ items: formatRemovedItemsSummary(redactionCounts) })}`}
                        tone="success"
                      />
                    ) : null}

                    <div className="grid gap-3 lg:grid-cols-2">
                      <PolicyPayloadPreview
                        payload={wirePreview.metadata_payload ?? {}}
                        title={t`Operational telemetry (summary metrics only)`}
                      />
                      <PolicyPayloadPreview
                        payload={wirePreview.redacted_payload ?? {}}
                        title={t`Opt-in privacy-cleaned support bundle`}
                      />
                    </div>
                  </div>
                ) : null}
              </div>

              <div className="grid gap-3 border-t border-border/70 pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-sm font-medium text-foreground">
                    {t`Compile and download deployment pack`}
                  </h4>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      className="cursor-pointer"
                      disabled={compileMutation.isPending}
                      onClick={() => void runCompile()}
                      size="sm"
                      type="button"
                    >
                      <RefreshIcon aria-hidden="true" className="size-3.5" />
                      {compileMutation.isPending
                        ? t`Compiling…`
                        : compiled
                          ? t`Recompile pack`
                          : t`Compile deployment pack`}
                    </Button>
                    {compiled ? (
                      <Button
                        className="cursor-pointer"
                        onClick={downloadAllArtifacts}
                        size="sm"
                        type="button"
                        variant="outline"
                      >
                        <DownloadIcon aria-hidden="true" className="size-3.5" />
                        {t`Download all 4 files`}
                      </Button>
                    ) : null}
                  </div>
                </div>

                {compileMutation.isError ? (
                  <div className="rounded-md border border-border bg-muted/40 p-3">
                    <StatusIndicator
                      label={compileErrorMessage(compileMutation.error)}
                      tone="error"
                    />
                  </div>
                ) : null}

                {compiled ? (
                  <div className="grid gap-3">
                    {(() => {
                      const compiledProfile = compiled.envelope?.profile ?? profile;
                      const compiledOrg = compiledProfile.organization?.trim() || t`Organization`;
                      const compiledStore =
                        compiledProfile.provenance?.agentic?.store ?? 'native';
                      const compiledTelemetryOn = compiledProfile.telemetry?.enabled !== false;
                      const compiledProviders = compiledProfile.models?.allowed_providers ?? [];
                      const compiledRequireProviders = Boolean(
                        compiledProfile.models?.require_approved_providers,
                      );
                      const compiledSandbox = Boolean(compiledProfile.security?.sandbox_required);
                      const lockedKeys = Object.keys(compiled.envelope?.locked ?? {});

                      return (
                        <div className="grid gap-2 rounded-lg border border-border bg-muted/30 p-3 text-xs text-muted-foreground">
                          <ul className="grid gap-1">
                            <li>{t`Organization: ${ph({ org: compiledOrg })}`}</li>
                            <li>
                              {compiledStore === 'flowcept'
                                ? t`Run records: sent to your central server.`
                                : t`Run records: kept on each computer; only summaries can leave.`}
                            </li>
                            <li>
                              {compiledTelemetryOn
                                ? t`Operational telemetry: on (summary data only; prompts and code never leave).`
                                : t`Operational telemetry: off.`}
                            </li>
                            <li>
                              {compiledRequireProviders
                                ? t`Approved model providers: ${ph({ providers: compiledProviders.map(providerLabel).join(', ') })}.`
                                : t`Model providers: any provider allowed.`}
                            </li>
                            <li>
                              {compiledSandbox
                                ? t`Sandbox: required, people cannot turn it off.`
                                : t`Sandbox: optional.`}
                            </li>
                          </ul>

                          {lockedKeys.length > 0 ? (
                            <div className="grid gap-1.5 border-t border-border/60 pt-2">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-medium text-foreground">
                                  {t`${ph({ count: lockedKeys.length })} settings locked for people`}
                                </span>
                                <Button
                                  className="h-7 cursor-pointer px-2 text-xs"
                                  onClick={() => setShowLockedKeys((prev) => !prev)}
                                  size="sm"
                                  type="button"
                                  variant="ghost"
                                >
                                  {showLockedKeys
                                    ? t`Hide locked settings`
                                    : t`Show locked settings`}
                                </Button>
                              </div>
                              {showLockedKeys ? (
                                <ul className="grid gap-1 pl-4 text-xs text-muted-foreground sm:grid-cols-2">
                                  {lockedKeys.map((key) => (
                                    <li className="list-disc" key={key}>
                                      {policyKeyLabel(key)}
                                    </li>
                                  ))}
                                </ul>
                              ) : null}
                            </div>
                          ) : null}
                        </div>
                      );
                    })()}

                    <div className="grid gap-2.5 sm:grid-cols-2">
                      {artifactFiles.map((file) => (
                        <div
                          className="flex flex-col justify-between gap-2.5 rounded-lg border border-border p-3"
                          key={file.filename}
                        >
                          <div className="grid gap-1">
                            <span className="text-sm font-medium text-foreground">
                              {file.label}
                            </span>
                            <p className="text-xs text-muted-foreground">{file.description}</p>
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <Button
                              className="cursor-pointer"
                              onClick={() => downloadText(file.content, file.mime, file.filename)}
                              size="sm"
                              type="button"
                              variant="outline"
                            >
                              <DownloadIcon aria-hidden="true" className="size-3.5" />
                              {t`Download`}
                            </Button>
                            <Button
                              className="cursor-pointer"
                              onClick={() => {
                                void copyText(file.content);
                                toast.success(t`Copied ${ph({ name: file.label })}`);
                              }}
                              size="sm"
                              type="button"
                              variant="ghost"
                            >
                              <CopyIcon aria-hidden="true" className="size-3.5" />
                              {t`Copy`}
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}
              </div>
            </StepperContent>
          </StepperPanel>
        </Stepper>

        <DialogFooter className="flex flex-row items-center justify-between gap-2 border-t border-border/70 pt-3">
          <Button
            className="cursor-pointer"
            disabled={step <= 1}
            onClick={() => goToStep(step - 1)}
            type="button"
            variant="outline"
          >
            {t`Back`}
          </Button>
          <div className="flex items-center gap-2">
            <Button
              className="cursor-pointer"
              onClick={() => handleOpenChange(false)}
              type="button"
              variant="ghost"
            >
              {t`Close`}
            </Button>
            {step < 4 ? (
              <Button
                className="cursor-pointer"
                disabled={step === 2 && missingProviders}
                onClick={() => goToStep(step + 1)}
                type="button"
              >
                {t`Next`}
              </Button>
            ) : null}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
