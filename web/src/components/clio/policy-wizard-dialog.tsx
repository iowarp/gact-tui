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
import { RefreshIcon } from '@/lib/icon-vocabulary';
import { useId, useMemo, useState } from 'react';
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
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import {
  useCompilePolicy,
  usePolicyPresets,
  usePreviewPolicyWire,
  useProbeCollectorUrl,
} from '@/hooks/use-policy-telemetry';
import { vocab } from '@/lib/brand-vocabulary';
import { copyText } from '@/lib/clipboard';
import { cn } from '@/lib/utils';
import { ph, t } from '@lingui/core/macro';

const { agent } = vocab;
import { InfoTip } from './info-tip';
import {
  classificationLabel,
  getProviderOptions,
  identityModeLabel,
  redactionRuleLabel,
  rolloutRingLabel,
  telemetrySignalLabel,
} from './policy-display-labels';
import { StatusIndicator } from './primitives/status-indicator';
import { Tag } from './primitives/tag';
import { downloadText } from './surface-export';

interface PolicyWizardDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialProfile?: PolicyProfile | null;
}

const DEFAULT_PROFILE: PolicyProfile = {
  profile_id: 'iit-university-pilot',
  version: '1.0.0',
  name: 'Illinois Tech Pilot',
  organization: 'Illinois Institute of Technology',
  description: 'Academic pilot profile with metadata-only telemetry and explicit provider approval.',
  contact_email: '',
  models: {
    allowed_providers: [],
    require_approved_providers: true,
  },
  workspace: {
    default_classification: 'restricted_research',
    require_data_classification: true,
  },
  security: {
    sandbox_required: true,
    hooks_managed_only: false,
  },
  provenance: {
    agentic: {
      store: 'native',
      max_remote_tier: 'metadata',
      native: {
        max_total_mb: 1024,
        retention_days: 30,
      },
      flowcept: {
        spool_max_mb: 256,
      },
    },
    artifacts: {
      provider: 'native',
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
    spool: {
      max_mb: 128,
      max_age_days: 7,
    },
  },
  privacy: {
    org_id_patterns: [],
  },
  academic: {
    disclosure_footer: true,
  },
  rollout: {
    ring_required: 'pilot',
  },
};

function cloneProfile(profile: PolicyProfile): PolicyProfile {
  return JSON.parse(JSON.stringify(profile)) as PolicyProfile;
}

/**
 * Normalize a preset when selected in Step 1.
 * The Illinois Tech pilot preset must never pre-fill an approved model list:
 * Step 2 always asks the institution to choose its approved providers.
 */
function preparePresetProfile(preset: PolicyProfile): PolicyProfile {
  const next = cloneProfile(preset);
  if (next.profile_id === 'iit-university-pilot') {
    next.models = {
      ...next.models,
      allowed_providers: [],
      require_approved_providers: true,
    };
  }
  return next;
}

function presetDescription(preset: PolicyProfile): string {
  if (preset.description) return preset.description;
  if (preset.profile_id === 'personal-default') {
    return t`Local provenance with production telemetry disabled for an individual workstation.`;
  }
  if (preset.profile_id === 'iit-university-pilot') {
    return t`University pilot governance with metadata-only telemetry and institution-selected model providers.`;
  }
  if (preset.profile_id === 'national-lab-restricted') {
    return t`Strict sandbox and local-only classification guardrails for national laboratory environments.`;
  }
  if (preset.profile_id === 'enterprise-regulated') {
    return t`Organization Hub management with locked redaction, sandbox, and approved provider rules.`;
  }
  return t`Preconfigured institutional governance profile.`;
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
 * Five-step Organization Policy & Telemetry Wizard.
 * Strictly separates Provenance (agentic store + artifact provider, exclusive single-choice)
 * from Production Telemetry (metadata-only operational metrics).
 */
export function PolicyWizardDialog({
  open,
  onOpenChange,
  initialProfile,
}: PolicyWizardDialogProps) {
  const presetsQuery = usePolicyPresets();
  const compileMutation = useCompilePolicy();
  const previewMutation = usePreviewPolicyWire();
  const probeMutation = useProbeCollectorUrl();

  const [step, setStep] = useState(1);
  const [profile, setProfile] = useState<PolicyProfile>(() =>
    initialProfile ? cloneProfile(initialProfile) : cloneProfile(DEFAULT_PROFILE),
  );
  const [orgPatternsText, setOrgPatternsText] = useState(
    (initialProfile?.privacy?.org_id_patterns ?? []).join(', '),
  );
  const [compiled, setCompiled] = useState<CompiledPolicyBundle | null>(null);
  const [wirePreview, setWirePreview] = useState<WirePreviewComparison | null>(null);

  const orgNameId = useId();
  const policyNameId = useId();
  const contactId = useId();
  const collectorUrlId = useId();
  const orgUnitId = useId();
  const spoolMbId = useId();
  const spoolDaysId = useId();
  const nativeMbId = useId();
  const nativeDaysId = useId();
  const patternsId = useId();

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setStep(1);
      setCompiled(null);
      setWirePreview(null);
      compileMutation.reset();
      probeMutation.reset();
      if (initialProfile) {
        setProfile(cloneProfile(initialProfile));
        setOrgPatternsText((initialProfile.privacy?.org_id_patterns ?? []).join(', '));
      }
    }
    onOpenChange(nextOpen);
  };

  const providers = useMemo(() => getProviderOptions(), []);
  const presets = presetsQuery.data?.presets ?? [];

  const allowedProviders = profile.models?.allowed_providers ?? [];
  const requireApproved = profile.models?.require_approved_providers ?? false;
  const missingProviders = requireApproved && allowedProviders.length === 0;

  const agenticStore = profile.provenance?.agentic?.store ?? 'native';
  const artifactsProvider = profile.provenance?.artifacts?.provider ?? 'native';
  const provenanceTier = profile.provenance?.agentic?.max_remote_tier ?? 'metadata';
  const telemetryEnabled = profile.telemetry?.enabled ?? false;
  const telemetrySignals: ('metrics' | 'traces' | 'logs')[] = profile.telemetry?.signals ?? [
    'metrics',
    'traces',
    'logs',
  ];
  const identityMode = profile.telemetry?.identity_mode ?? 'anonymous';

  const selectPreset = (preset: PolicyProfile) => {
    const prepared = preparePresetProfile(preset);
    setProfile(prepared);
    setOrgPatternsText((prepared.privacy?.org_id_patterns ?? []).join(', '));
    setCompiled(null);
  };

  const toggleProvider = (providerId: string, checked: boolean) => {
    setProfile((prev) => {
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
    setCompiled(null);
  };

  const setAgenticStore = (store: 'native' | 'flowcept') => {
    setProfile((prev) => {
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
    setCompiled(null);
  };

  const setArtifactsProvider = (provider: 'native' | 'cmf') => {
    setProfile((prev) => ({
      ...prev,
      provenance: {
        ...prev.provenance,
        artifacts: {
          ...prev.provenance?.artifacts,
          provider,
        },
      },
    }));
    setCompiled(null);
  };

  const toggleSignal = (signal: 'metrics' | 'traces' | 'logs', checked: boolean) => {
    setProfile((prev) => {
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
    setCompiled(null);
  };

  const parsePatterns = (raw: string): string[] =>
    raw
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);

  const runWirePreview = async () => {
    const patterns = parsePatterns(orgPatternsText);
    try {
      const result = await previewMutation.mutateAsync({
        event_type: 'turn_completed',
        status: 'ok',
        summary: 'Analyzed beamline dataset for researcher@iit.edu using /Users/alex/project',
        payload: {
          prompt_excerpt: 'Run analysis with key sk-proj-1234567890abcdef1234567890abcdef',
          contact: 'researcher@iit.edu',
          workspace_path: '/Users/alex/research/beamline',
          model_provider: allowedProviders[0] ?? 'copilot',
          tokens_in: 1840,
          tokens_out: 620,
          latency_ms: 1420,
        },
        org_id_patterns: patterns.length ? patterns : undefined,
      });
      setWirePreview(result);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t`Could not load live wire preview.`);
    }
  };

  const runCompile = async () => {
    const patterns = parsePatterns(orgPatternsText);
    const payload: PolicyProfile = {
      ...profile,
      privacy: {
        ...profile.privacy,
        org_id_patterns: patterns,
      },
      telemetry: {
        ...profile.telemetry,
        max_tier: profile.telemetry?.enabled ? 'metadata' : 'off',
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
    const clamped = Math.max(1, Math.min(5, next));
    setStep(clamped);
    if (clamped === 5 && !wirePreview && !previewMutation.isPending) {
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
    { step: 1, title: t`Organization` },
    { step: 2, title: t`Models` },
    { step: 3, title: t`Provenance & Telemetry` },
    { step: 4, title: t`Collector & Privacy` },
    { step: 5, title: t`Preview & Export` },
  ];

  const redactionCounts = Object.entries(wirePreview?.redaction_rule_counts ?? {}).filter(
    (entry): entry is [string, number] => typeof entry[1] === 'number' && entry[1] > 0,
  );

  return (
    <Dialog onOpenChange={handleOpenChange} open={open}>
      <DialogContent className="flex max-h-[90vh] flex-col gap-4 overflow-hidden sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{t`Configure organization policy`}</DialogTitle>
          <DialogDescription>
            {t`Build a managed governance policy, verify what crosses the wire, and export platform deployment files.`}
          </DialogDescription>
        </DialogHeader>

        <Stepper
          className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden"
          indicators={{ completed: <CheckIcon aria-hidden="true" className="size-3.5" /> }}
          onValueChange={(next) => goToStep(next)}
          value={step}
        >
          <StepperNav className="shrink-0 overflow-x-auto pb-1">
            {steps.map((item, idx) => (
              <StepperItem
                className="min-w-0 flex-1"
                completed={step > item.step}
                key={item.step}
                step={item.step}
              >
                <StepperTrigger className="cursor-pointer gap-2 text-left">
                  <StepperIndicator>{item.step}</StepperIndicator>
                  <StepperTitle className="hidden text-xs sm:inline">{item.title}</StepperTitle>
                </StepperTrigger>
                {idx < steps.length - 1 ? <StepperSeparator /> : null}
              </StepperItem>
            ))}
          </StepperNav>

          <StepperPanel className="min-h-0 flex-1 overflow-y-auto pr-1">
            {/* STEP 1: Organization & Preset */}
            <StepperContent className="grid gap-5" value={1}>
              <div className="grid gap-2">
                <h4 className="text-sm font-medium text-foreground">
                  {t`Which governance preset should you start from?`}
                </h4>
                <div className="grid gap-2.5 sm:grid-cols-2">
                  {presets.map((preset) => {
                    const selected = profile.profile_id === preset.profile_id;
                    const recommended = preset.profile_id === 'iit-university-pilot';
                    return (
                      <button
                        className={cn(
                          'flex cursor-pointer flex-col items-start gap-1.5 rounded-lg border p-3 text-left transition-colors',
                          selected
                            ? 'border-primary bg-accent/50'
                            : 'border-border bg-background hover:bg-hover',
                        )}
                        key={preset.profile_id}
                        onClick={() => selectPreset(preset)}
                        type="button"
                      >
                        <div className="flex w-full items-center justify-between gap-2">
                          <span className="text-sm font-medium text-foreground">{preset.name}</span>
                          {recommended ? <Tag tone="chip" width="auto">{t`Recommended`}</Tag> : null}
                        </div>
                        <p className="text-xs leading-relaxed text-muted-foreground">
                          {presetDescription(preset)}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid gap-3 border-t border-border/70 pt-4 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <Label htmlFor={orgNameId}>{t`Organization name`}</Label>
                  <Input
                    id={orgNameId}
                    onChange={(event) =>
                      setProfile((prev) => ({ ...prev, organization: event.target.value }))
                    }
                    placeholder={t`Illinois Institute of Technology`}
                    value={profile.organization ?? ''}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor={policyNameId}>{t`Policy name`}</Label>
                  <Input
                    id={policyNameId}
                    onChange={(event) =>
                      setProfile((prev) => ({ ...prev, name: event.target.value }))
                    }
                    placeholder={t`Illinois Tech Research Pilot`}
                    value={profile.name}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor={contactId}>{t`Administrator contact email`}</Label>
                  <Input
                    id={contactId}
                    onChange={(event) =>
                      setProfile((prev) => ({ ...prev, contact_email: event.target.value }))
                    }
                    placeholder={t`research-it@example.edu`}
                    type="email"
                    value={profile.contact_email ?? ''}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label>{t`Rollout ring`}</Label>
                  <Select
                    onValueChange={(value) =>
                      setProfile((prev) => ({
                        ...prev,
                        rollout: {
                          ...prev.rollout,
                          ring_required: value as 'canary' | 'pilot' | 'general',
                        },
                      }))
                    }
                    value={profile.rollout?.ring_required ?? 'pilot'}
                  >
                    <SelectTrigger className="cursor-pointer">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(['canary', 'pilot', 'general'] as const).map((ring) => (
                        <SelectItem key={ring} value={ring}>
                          {rolloutRingLabel(ring)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </StepperContent>

            {/* STEP 2: Approved Models & Workspace Security */}
            <StepperContent className="grid gap-5" value={2}>
              <div className="grid gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h4 className="text-sm font-medium text-foreground">
                    {t`Which model providers are approved for your institution?`}
                  </h4>
                  <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                    <Switch
                      checked={requireApproved}
                      onCheckedChange={(checked) => {
                        setProfile((prev) => ({
                          ...prev,
                          models: {
                            ...prev.models,
                            require_approved_providers: checked,
                          },
                        }));
                        setCompiled(null);
                      }}
                    />
                    {t`Require approved providers`}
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
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-sm font-medium text-foreground">
                              {item.label}
                            </span>
                            {item.recommended ? <Tag tone="chip" width="auto">{t`Recommended`}</Tag> : null}
                          </div>
                          <p className="text-xs leading-relaxed text-muted-foreground">
                            {item.description}
                          </p>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="grid gap-3 border-t border-border/70 pt-4 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <Label>{t`Default workspace data classification`}</Label>
                  <Select
                    onValueChange={(value) =>
                      setProfile((prev) => ({
                        ...prev,
                        workspace: {
                          ...prev.workspace,
                          default_classification: value as
                            | 'public'
                            | 'restricted_research'
                            | 'confidential',
                        },
                      }))
                    }
                    value={profile.workspace?.default_classification ?? 'restricted_research'}
                  >
                    <SelectTrigger className="cursor-pointer">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {(['public', 'restricted_research', 'confidential'] as const).map(
                        (level) => (
                          <SelectItem key={level} value={level}>
                            {classificationLabel(level)}
                          </SelectItem>
                        ),
                      )}
                    </SelectContent>
                  </Select>
                </div>

                <div className="grid gap-2.5 pt-1">
                  <label className="flex cursor-pointer items-center justify-between gap-3 text-sm">
                    <span>{t`Require sandbox execution`}</span>
                    <Switch
                      checked={Boolean(profile.security?.sandbox_required)}
                      onCheckedChange={(checked) =>
                        setProfile((prev) => ({
                          ...prev,
                          security: { ...prev.security, sandbox_required: checked },
                        }))
                      }
                    />
                  </label>
                  <label className="flex cursor-pointer items-center justify-between gap-3 text-sm">
                    <span>{t`Require workspace data classification`}</span>
                    <Switch
                      checked={Boolean(profile.workspace?.require_data_classification)}
                      onCheckedChange={(checked) =>
                        setProfile((prev) => ({
                          ...prev,
                          workspace: { ...prev.workspace, require_data_classification: checked },
                        }))
                      }
                    />
                  </label>
                  <label className="flex cursor-pointer items-center justify-between gap-3 text-sm">
                    <span>{t`Include academic AI disclosure footer`}</span>
                    <Switch
                      checked={Boolean(profile.academic?.disclosure_footer)}
                      onCheckedChange={(checked) =>
                        setProfile((prev) => ({
                          ...prev,
                          academic: { ...prev.academic, disclosure_footer: checked },
                        }))
                      }
                    />
                  </label>
                </div>
              </div>
            </StepperContent>

            {/* STEP 3: Provenance (two exclusive single-choice selectors) & Telemetry (separate section) */}
            <StepperContent className="grid gap-5" value={3}>
              {/* Provenance: Agentic store (exclusive single choice) */}
              <div className="grid gap-2.5">
                <div className="flex items-center gap-1.5">
                  <h4 className="text-sm font-medium text-foreground">
                    {t`Which store should record agentic provenance?`}
                  </h4>
                  <InfoTip label={t`About agentic provenance`}>
                    {t`Provenance tracks semantic workflow steps, tool calls, and reasoning lineage. Choose one store exclusively.`}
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
                        <span className="text-sm font-medium">{t`Native ${agent}`}</span>
                        <Tag tone="chip" width="auto">{t`Recommended`}</Tag>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {t`Local rotating journals on the workstation with built-in retention and pruning.`}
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
                      <span className="text-sm font-medium">{t`Flowcept`}</span>
                      <p className="text-xs text-muted-foreground">
                        {t`Institutional Flowcept provenance database with local write-ahead spooling until confirmed.`}
                      </p>
                    </div>
                  </label>
                </RadioGroup>

                {agenticStore === 'flowcept' ? (
                  <p className="rounded-md border border-border bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
                    {t`Telemetry signals defaulted to Metrics and Logs to avoid step-span overlap with Flowcept. Local spool segments are kept until Flowcept confirms database persistence.`}
                  </p>
                ) : null}
              </div>

              {/* Provenance: Artifact provider (exclusive single choice) */}
              <div className="grid gap-2.5 border-t border-border/70 pt-4">
                <div className="flex items-center gap-1.5">
                  <h4 className="text-sm font-medium text-foreground">
                    {t`Which provider should track scientific artifacts?`}
                  </h4>
                  <InfoTip label={t`About artifact provenance`}>
                    {t`Tracks dataset lineage, generated files, and model outputs. Choose one provider exclusively.`}
                  </InfoTip>
                </div>
                <RadioGroup
                  className="grid gap-2.5 sm:grid-cols-2"
                  onValueChange={(value) => setArtifactsProvider(value as 'native' | 'cmf')}
                  value={artifactsProvider}
                >
                  <label
                    className={cn(
                      'flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors',
                      artifactsProvider === 'native'
                        ? 'border-primary bg-accent/50'
                        : 'border-border bg-background hover:bg-hover',
                    )}
                  >
                    <RadioGroupItem className="mt-0.5 cursor-pointer" value="native" />
                    <div className="grid gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-medium">{t`Native ${agent}`}</span>
                        <Tag tone="chip" width="auto">{t`Recommended`}</Tag>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {t`Built-in artifact registry stored alongside each workspace session.`}
                      </p>
                    </div>
                  </label>

                  <label
                    className={cn(
                      'flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors',
                      artifactsProvider === 'cmf'
                        ? 'border-primary bg-accent/50'
                        : 'border-border bg-background hover:bg-hover',
                    )}
                  >
                    <RadioGroupItem className="mt-0.5 cursor-pointer" value="cmf" />
                    <div className="grid gap-1">
                      <span className="text-sm font-medium">
                        {t`Common Metadata Framework (CMF)`}
                      </span>
                      <p className="text-xs text-muted-foreground">
                        {t`Export artifact lineage to an institutional CMF metadata repository.`}
                      </p>
                    </div>
                  </label>
                </RadioGroup>
              </div>

              {/* Separate Production Telemetry section (capped at metadata) */}
              <div className="grid gap-3 border-t border-border/70 pt-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <h4 className="text-sm font-medium text-foreground">
                      {t`Production telemetry (metadata only)`}
                    </h4>
                    <InfoTip label={t`About production telemetry`}>
                      {t`Separate from provenance: tracks operational cost, tokens, cache hits, latency, and error counts. Always capped at metadata; prompts and code are never sent.`}
                    </InfoTip>
                  </div>
                  <Switch
                    checked={telemetryEnabled}
                    onCheckedChange={(checked) => {
                      setProfile((prev) => ({
                        ...prev,
                        telemetry: {
                          ...prev.telemetry,
                          enabled: checked,
                          max_tier: checked ? 'metadata' : 'off',
                        },
                      }));
                      setCompiled(null);
                    }}
                  />
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="grid gap-1.5">
                    <Label>{t`Remote provenance ceiling`}</Label>
                    <Select
                      onValueChange={(value) =>
                        setProfile((prev) => ({
                          ...prev,
                          provenance: {
                            ...prev.provenance,
                            agentic: {
                              ...prev.provenance?.agentic,
                              max_remote_tier: value as 'off' | 'metadata' | 'redacted' | 'full',
                            },
                          },
                        }))
                      }
                      value={provenanceTier}
                    >
                      <SelectTrigger className="cursor-pointer">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="off">{t`Off (local only)`}</SelectItem>
                        <SelectItem value="metadata">{t`Metadata only`}</SelectItem>
                        <SelectItem value="redacted">{t`Redacted provenance`}</SelectItem>
                        <SelectItem value="full">{t`Full provenance`}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="grid gap-1.5">
                    <Label>{t`Seat identity mode`}</Label>
                    <Select
                      disabled={!telemetryEnabled}
                      onValueChange={(value) =>
                        setProfile((prev) => ({
                          ...prev,
                          telemetry: {
                            ...prev.telemetry,
                            identity_mode: value as
                              | 'anonymous'
                              | 'pseudonymous_cohort'
                              | 'attributed',
                          },
                        }))
                      }
                      value={identityMode}
                    >
                      <SelectTrigger className="cursor-pointer">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {(['anonymous', 'pseudonymous_cohort', 'attributed'] as const).map(
                          (mode) => (
                            <SelectItem key={mode} value={mode}>
                              {identityModeLabel(mode)}
                            </SelectItem>
                          ),
                        )}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                {telemetryEnabled ? (
                  <div className="grid gap-2">
                    <Label>{t`Operational signals`}</Label>
                    <div className="flex flex-wrap gap-4">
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
                ) : null}
              </div>
            </StepperContent>

            {/* STEP 4: Collector, Spool & Privacy Redaction */}
            <StepperContent className="grid gap-5" value={4}>
              <div className="grid gap-3">
                <h4 className="text-sm font-medium text-foreground">
                  {t`Where should production telemetry and spool limits point?`}
                </h4>

                <div className="grid gap-1.5">
                  <Label htmlFor={collectorUrlId}>{t`OTLP collector or Hub endpoint`}</Label>
                  <div className="flex flex-wrap gap-2">
                    <Input
                      className="min-w-0 flex-1"
                      id={collectorUrlId}
                      onChange={(event) =>
                        setProfile((prev) => ({
                          ...prev,
                          telemetry: { ...prev.telemetry, collector_url: event.target.value },
                        }))
                      }
                      placeholder={t`https://clio-hub.example.edu/v1/otel`}
                      spellCheck={false}
                      type="url"
                      value={profile.telemetry?.collector_url ?? ''}
                    />
                    <Button
                      className="cursor-pointer"
                      disabled={probeMutation.isPending}
                      onClick={() => void probeMutation.mutate(profile.telemetry?.collector_url ?? '')}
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
                          : t`Collector reachable (Hub mode disabled)`
                      }
                      tone="success"
                    />
                  ) : null}
                  {probeMutation.isError ? (
                    <StatusIndicator
                      label={
                        probeMutation.error instanceof Error
                          ? probeMutation.error.message
                          : t`Could not reach collector endpoint`
                      }
                      tone="error"
                    />
                  ) : null}
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="grid gap-1.5">
                    <Label htmlFor={orgUnitId}>{t`Department or organization unit`}</Label>
                    <Input
                      id={orgUnitId}
                      onChange={(event) =>
                        setProfile((prev) => ({
                          ...prev,
                          telemetry: { ...prev.telemetry, org_unit: event.target.value },
                        }))
                      }
                      placeholder={t`Computer Science`}
                      value={profile.telemetry?.org_unit ?? ''}
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor={patternsId}>
                      {t`Institutional ID patterns to redact (comma-separated regex)`}
                    </Label>
                    <Input
                      id={patternsId}
                      onChange={(event) => setOrgPatternsText(event.target.value)}
                      placeholder={t`A[0-9]{8}, IIT-[0-9]+`}
                      spellCheck={false}
                      value={orgPatternsText}
                    />
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-4">
                  <div className="grid gap-1.5">
                    <Label htmlFor={spoolMbId}>{t`OTLP spool cap (MB)`}</Label>
                    <Input
                      id={spoolMbId}
                      min={1}
                      onChange={(event) =>
                        setProfile((prev) => ({
                          ...prev,
                          telemetry: {
                            ...prev.telemetry,
                            spool: {
                              ...prev.telemetry?.spool,
                              max_mb: Math.max(1, Number(event.target.value) || 128),
                            },
                          },
                        }))
                      }
                      type="number"
                      value={profile.telemetry?.spool?.max_mb ?? 128}
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor={spoolDaysId}>{t`Spool retention (days)`}</Label>
                    <Input
                      id={spoolDaysId}
                      min={1}
                      onChange={(event) =>
                        setProfile((prev) => ({
                          ...prev,
                          telemetry: {
                            ...prev.telemetry,
                            spool: {
                              ...prev.telemetry?.spool,
                              max_age_days: Math.max(1, Number(event.target.value) || 7),
                            },
                          },
                        }))
                      }
                      type="number"
                      value={profile.telemetry?.spool?.max_age_days ?? 7}
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor={nativeMbId}>{t`Journal cap (MB)`}</Label>
                    <Input
                      id={nativeMbId}
                      min={16}
                      onChange={(event) =>
                        setProfile((prev) => ({
                          ...prev,
                          provenance: {
                            ...prev.provenance,
                            agentic: {
                              ...prev.provenance?.agentic,
                              native: {
                                ...prev.provenance?.agentic?.native,
                                max_total_mb: Math.max(16, Number(event.target.value) || 1024),
                              },
                            },
                          },
                        }))
                      }
                      type="number"
                      value={profile.provenance?.agentic?.native?.max_total_mb ?? 1024}
                    />
                  </div>
                  <div className="grid gap-1.5">
                    <Label htmlFor={nativeDaysId}>{t`Journal retention (days)`}</Label>
                    <Input
                      id={nativeDaysId}
                      min={1}
                      onChange={(event) =>
                        setProfile((prev) => ({
                          ...prev,
                          provenance: {
                            ...prev.provenance,
                            agentic: {
                              ...prev.provenance?.agentic,
                              native: {
                                ...prev.provenance?.agentic?.native,
                                retention_days: Math.max(1, Number(event.target.value) || 30),
                              },
                            },
                          },
                        }))
                      }
                      type="number"
                      value={profile.provenance?.agentic?.native?.retention_days ?? 30}
                    />
                  </div>
                </div>
              </div>

              <div className="grid gap-2.5 border-t border-border/70 pt-4">
                <h4 className="text-sm font-medium text-foreground">
                  {t`Collector and governance guardrails`}
                </h4>
                <label className="flex cursor-pointer items-center justify-between gap-3 text-sm">
                  <span>{t`Allow external OTLP collectors`}</span>
                  <Switch
                    checked={Boolean(profile.telemetry?.allow_external_collectors)}
                    onCheckedChange={(checked) =>
                      setProfile((prev) => ({
                        ...prev,
                        telemetry: { ...prev.telemetry, allow_external_collectors: checked },
                      }))
                    }
                  />
                </label>
                <label className="flex cursor-pointer items-center justify-between gap-3 text-sm">
                  <span>{t`Collect product performance metrics`}</span>
                  <Switch
                    checked={profile.telemetry?.product_metrics !== false}
                    onCheckedChange={(checked) =>
                      setProfile((prev) => ({
                        ...prev,
                        telemetry: { ...prev.telemetry, product_metrics: checked },
                      }))
                    }
                  />
                </label>
                <label className="flex cursor-pointer items-center justify-between gap-3 text-sm">
                  <span>{t`Restrict hooks to organization-managed hooks only`}</span>
                  <Switch
                    checked={Boolean(profile.security?.hooks_managed_only)}
                    onCheckedChange={(checked) =>
                      setProfile((prev) => ({
                        ...prev,
                        security: { ...prev.security, hooks_managed_only: checked },
                      }))
                    }
                  />
                </label>
              </div>
            </StepperContent>

            {/* STEP 5: Live Wire Preview & Deployment Pack Export */}
            <StepperContent className="grid gap-5" value={5}>
              <div className="grid gap-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <h4 className="text-sm font-medium text-foreground">
                      {t`Live wire preview`}
                    </h4>
                    <InfoTip label={t`About live wire preview`}>
                      {t`Compares the allow-listed metadata telemetry payload against a Redactor v2 sanitized case bundle using a real backend pass.`}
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
                    {previewMutation.isPending ? t`Refreshing…` : t`Refresh wire preview`}
                  </Button>
                </div>

                {wirePreview ? (
                  <div className="grid gap-3">
                    {redactionCounts.length ? (
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusIndicator
                          icon={
                            <ShieldCheckIcon aria-hidden="true" className="size-3.5 text-primary" />
                          }
                          label={t`Redactor v2 stripped sensitive patterns`}
                          tone="success"
                        />
                        {redactionCounts.map(([rule, count]) => (
                          <span
                            className="rounded-md border border-border bg-muted/40 px-2 py-0.5 text-xs"
                            key={rule}
                          >
                            {t`${ph({ rule: redactionRuleLabel(rule) })}: ${ph({ count })}`}
                          </span>
                        ))}
                      </div>
                    ) : null}

                    <div className="grid gap-3 lg:grid-cols-2">
                      <div className="grid gap-1.5 rounded-lg border border-border p-3">
                        <span className="text-xs font-medium text-foreground">
                          {t`Production telemetry (metadata only)`}
                        </span>
                        <pre className="max-h-48 overflow-auto rounded-md bg-muted/40 p-2 font-mono text-xs leading-relaxed">
                          {JSON.stringify(wirePreview.metadata_payload ?? {}, null, 2)}
                        </pre>
                      </div>
                      <div className="grid gap-1.5 rounded-lg border border-border p-3">
                        <span className="text-xs font-medium text-foreground">
                          {t`Opt-in sanitized case bundle (Redactor v2)`}
                        </span>
                        <pre className="max-h-48 overflow-auto rounded-md bg-muted/40 p-2 font-mono text-xs leading-relaxed">
                          {JSON.stringify(wirePreview.redacted_payload ?? {}, null, 2)}
                        </pre>
                      </div>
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
                    {compiled.human_summary.length ? (
                      <ul className="grid gap-1 rounded-lg border border-border bg-muted/30 p-3 text-xs text-muted-foreground">
                        {compiled.human_summary.map((line, index) => (
                          <li key={index}>{line}</li>
                        ))}
                      </ul>
                    ) : null}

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

        <DialogFooter className="flex flex-wrap items-center justify-between gap-2 border-t border-border/70 pt-3 sm:justify-between">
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
            {step < 5 ? (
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
