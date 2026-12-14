import type { PolicyProfile, TelemetryRuntimeStatus } from '@clio/core/v3';
import { vocab } from '@/lib/brand-vocabulary';
import { ph, t } from '@lingui/core/macro';

const { agent } = vocab;

/** Human-readable provider options for Step 2 of the Policy Wizard and policy summaries. */
export interface ProviderOption {
  id: string;
  label: string;
  description: string;
  recommended?: boolean;
}

export function getProviderOptions(): ProviderOption[] {
  return [
    {
      id: 'copilot',
      label: t`GitHub Copilot`,
      description: t`Enterprise and academic seat-backed models via GitHub authentication.`,
    },
    {
      id: 'alcf',
      label: t`ALCF Inference Endpoints`,
      description: t`Argonne Leadership Computing Facility hosted scientific models.`,
    },
    {
      id: 'anthropic',
      label: t`Anthropic`,
      description: t`Claude models through an institutional or API key agreement.`,
    },
    {
      id: 'openai',
      label: t`OpenAI`,
      description: t`GPT and reasoning models through an institutional API agreement.`,
    },
    {
      id: 'google',
      label: t`Google Gemini`,
      description: t`Gemini models via Google AI or Vertex institutional credentials.`,
    },
    {
      id: 'local',
      label: t`Local / On-Premises`,
      description: t`Self-hosted OpenAI-compatible or vLLM endpoints inside your network.`,
    },
  ];
}

export function presetName(preset: PolicyProfile): string {
  if (preset.profile_id === 'personal-default' || preset.profile_id === 'personal') {
    return t`Personal workstation`;
  }
  if (preset.profile_id.includes('university')) {
    return t`University`;
  }
  if (
    preset.profile_id === 'national-lab-restricted' ||
    preset.profile_id === 'national-lab'
  ) {
    return t`National laboratory`;
  }
  if (
    preset.profile_id === 'enterprise-regulated' ||
    preset.profile_id === 'enterprise'
  ) {
    return t`Enterprise`;
  }
  return preset.name;
}

export function presetDescription(preset: PolicyProfile): string {
  if (preset.profile_id === 'personal-default' || preset.profile_id === 'personal') {
    return t`Keep all history and files on this computer, with operational telemetry turned off.`;
  }
  if (preset.profile_id.includes('university')) {
    return t`Academic profile with summary-only operational metrics and institution-approved model providers.`;
  }
  if (
    preset.profile_id === 'national-lab-restricted' ||
    preset.profile_id === 'national-lab'
  ) {
    return t`Strict sandbox isolation and local-only data rules for restricted research facilities.`;
  }
  if (
    preset.profile_id === 'enterprise-regulated' ||
    preset.profile_id === 'enterprise'
  ) {
    return t`Central organization Hub with locked privacy redaction, sandbox execution, and approved model providers.`;
  }
  return preset.description || t`Preconfigured organization governance profile.`;
}

export function organizationDisplayName(profile: PolicyProfile | null | undefined): string {
  return profile?.organization?.trim() || profile?.name?.trim() || t`your organization`;
}

export function providerLabel(id: string): string {
  const match = getProviderOptions().find((item) => item.id === id);
  return match ? match.label : id;
}

export function agenticStoreLabel(store: string | undefined): string {
  if (store === 'flowcept') return t`Flowcept`;
  return t`Native ${agent}`;
}

export function artifactsProviderLabel(provider: string | undefined): string {
  if (provider === 'cmf') return t`Common Metadata Framework (CMF)`;
  return t`Native ${agent}`;
}

export function provenanceTierLabel(tier: string | undefined): string {
  if (tier === 'full') return t`Full history`;
  if (tier === 'redacted') return t`Privacy-cleaned history`;
  if (tier === 'off') return t`Off (this computer only)`;
  return t`Summary metrics only`;
}

export function telemetrySignalLabel(signal: string): string {
  if (signal === 'metrics') return t`Metrics`;
  if (signal === 'traces') return t`Traces`;
  if (signal === 'logs') return t`Logs`;
  return signal;
}

export function identityModeLabel(mode: string | undefined): string {
  if (mode === 'attributed') return t`Attributed seat`;
  if (mode === 'pseudonymous_cohort' || mode === 'pseudonymous') return t`Pseudonymous cohort`;
  return t`Anonymous`;
}

export function classificationLabel(level: string | undefined): string {
  if (level === 'public') return t`Public`;
  if (level === 'confidential') return t`Confidential`;
  return t`Restricted research`;
}

export function rolloutRingLabel(ring: string | null | undefined): string {
  if (ring === 'canary') return t`Canary ring`;
  if (ring === 'pilot') return t`Pilot ring`;
  return t`General availability`;
}

export function deploymentModeLabel(mode: string | undefined): string {
  if (mode === 'hub') return t`Organization Hub`;
  if (mode === 'enterprise') return t`Enterprise managed`;
  return t`Personal workstation`;
}

export function collectorSourceLabel(source: string | undefined): string {
  if (source === 'policy') return t`Organization policy`;
  if (source === 'environment') return t`System environment`;
  if (source === 'hub_enrollment') return t`Hub enrollment`;
  return t`Not configured`;
}

export function flowceptConfirmationLabel(status: string | undefined): string {
  if (status === 'confirmed') return t`Confirmed`;
  if (status === 'pending') return t`Pending database check`;
  if (status === 'failed') return t`Unreachable`;
  return t`Not configured`;
}

export function redactionRuleLabel(rule: string): string {
  if (rule.startsWith('org_id:')) {
    const label = rule.slice('org_id:'.length).replace(/_/gu, ' ').trim();
    return label ? t`${ph({ label })} IDs` : t`institutional IDs`;
  }
  const map: Record<string, string> = {
    email: t`email addresses`,
    email_address: t`email addresses`,
    api_key: t`API keys or tokens`,
    token_shape: t`API keys or tokens`,
    jwt: t`sign-in tokens`,
    private_key: t`private keys`,
    ip_address: t`IP addresses`,
    phone: t`phone numbers`,
    ssn: t`government IDs`,
    home_path: t`local folder paths`,
    arbitrary_user_path: t`local folder paths`,
    org_id: t`institutional IDs`,
    custom_org_id: t`institutional IDs`,
    url_credentials: t`web address passwords`,
  };
  if (rule.endsWith('_id') || rule.includes('campus_id')) return t`institutional IDs`;
  return map[rule] ?? rule.replace(/_/gu, ' ');
}

export function formatRemovedItemsSummary(ruleCounts: Array<[string, number]>): string {
  return ruleCounts
    .map(([rule, count]) => t`${ph({ count })} ${ph({ item: redactionRuleLabel(rule) })}`)
    .join(', ');
}

export function policyKeyLabel(key: string): string {
  const map: Record<string, string> = {
    'telemetry.enabled': t`Operational telemetry`,
    'telemetry.tier': t`Telemetry detail level`,
    'telemetry.max_tier': t`Telemetry detail limit`,
    'telemetry.collector_url': t`Telemetry receiver address`,
    'telemetry.signals': t`Telemetry data types`,
    'telemetry.identity_mode': t`Seat identity mode`,
    'telemetry.org_unit': t`Department or unit`,
    'telemetry.allow_external_collectors': t`Allow external telemetry receivers`,
    'telemetry.spool.max_mb': t`Offline buffer limit`,
    'telemetry.spool.max_age_days': t`Offline buffer retention`,
    'provenance.agentic.store': t`Workflow history store`,
    'provenance.agentic.tier': t`Workflow history detail level`,
    'provenance.agentic.max_remote_tier': t`Remote workflow history limit`,
    'provenance.agentic.allow_dev_factory': t`Allow custom history backends`,
    'provenance.artifacts.provider': t`File lineage tracker`,
    'provenance.artifacts.max_remote_tier': t`Remote file lineage limit`,
    'models.allowed_providers': t`Approved model providers`,
    'models.require_approved_providers': t`Require approved providers`,
    'models.local_only_classifications': t`Local-only data classifications`,
    'workspace.default_classification': t`Default workspace classification`,
    'workspace.allow_external_urls': t`Allow external web addresses`,
    'security.sandbox_required': t`Require sandbox execution`,
    'sandbox.enabled': t`Require sandbox execution`,
    'security.allow_shell_execution': t`Allow shell commands`,
    'privacy.redact_home_paths': t`Remove local folder paths`,
    'privacy.redact_org_ids': t`Remove institutional IDs`,
    'privacy.org_id_patterns': t`Institutional ID patterns`,
    'privacy.allow_case_bundle_upload': t`Allow opt-in support bundle uploads`,
    'academic.disclosure_footer': t`Academic disclosure footer`,
    'rollout.ring': t`Rollout ring`,
    'rollout.ring_required': t`Required rollout ring`,
    'agent_tasks.max_concurrent': t`Concurrent subagents`,
    'agent_tasks.max_depth': t`Maximum nesting depth`,
    'execution.max_iterations': t`Maximum iterations per turn`,
    'execution.max_subagents': t`Maximum parallel subagents`,
  };
  return map[key] ?? key.replace(/[._]/gu, ' ');
}

export function policyKeyTechnicalHint(key: string): string {
  return t`Policy setting: ${ph({ key })}`;
}

export function formatPolicyValue(key: string, value: unknown): string {
  if (typeof value === 'boolean') return value ? t`Enabled` : t`Disabled`;
  if (Array.isArray(value)) {
    if (!value.length) return t`None`;
    if (key === 'models.allowed_providers') return value.map((v) => providerLabel(String(v))).join(', ');
    if (key === 'telemetry.signals') return value.map((v) => telemetrySignalLabel(String(v))).join(', ');
    if (key === 'models.local_only_classifications')
      return value.map((v) => classificationLabel(String(v))).join(', ');
    return value.map((v) => String(v)).join(', ');
  }
  if (typeof value === 'string') {
    if (key === 'provenance.agentic.store') return agenticStoreLabel(value);
    if (key === 'provenance.artifacts.provider') return artifactsProviderLabel(value);
    if (
      key === 'provenance.agentic.tier' ||
      key === 'provenance.agentic.max_remote_tier' ||
      key === 'provenance.artifacts.max_remote_tier' ||
      key === 'telemetry.max_tier'
    )
      return provenanceTierLabel(value);
    if (key === 'telemetry.identity_mode') return identityModeLabel(value);
    if (key === 'workspace.default_classification') return classificationLabel(value);
    if (key === 'rollout.ring' || key === 'rollout.ring_required') return rolloutRingLabel(value);
    return value || t`Not set`;
  }
  if (typeof value === 'number') return String(value);
  if (value === null || value === undefined) return t`Not set`;
  return JSON.stringify(value);
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return t`0 B`;
  if (bytes < 1024) return t`${ph({ count: Math.round(bytes) })} B`;
  if (bytes < 1024 * 1024) return t`${ph({ count: (bytes / 1024).toFixed(1) })} KB`;
  if (bytes < 1024 * 1024 * 1024)
    return t`${ph({ count: (bytes / (1024 * 1024)).toFixed(1) })} MB`;
  return t`${ph({ count: (bytes / (1024 * 1024 * 1024)).toFixed(2) })} GB`;
}

/** Generate a ready-to-paste AI & Provenance Disclosure statement for papers and reports. */
export function buildAiProvenanceDisclosure(
  profile: PolicyProfile | null | undefined,
  status: TelemetryRuntimeStatus | null | undefined,
): string {
  const org = profile?.organization || t`Personal workstation`;
  const policyName = profile?.name || t`Personal default`;
  const providers = profile?.models?.allowed_providers?.length
    ? profile.models.allowed_providers.map(providerLabel).join(', ')
    : t`User-selected providers`;
  const agentic = agenticStoreLabel(status?.agentic_store ?? profile?.provenance?.agentic?.store);
  const artifacts = artifactsProviderLabel(
    status?.artifacts_provider ?? profile?.provenance?.artifacts?.provider,
  );
  const telemetryLine = status?.otel_enabled
    ? t`Production telemetry: metadata-only operational metrics (no prompts, outputs, or source code transmitted).`
    : t`Production telemetry: disabled (all operational records remain local).`;
  return [
    t`AI & Provenance Disclosure`,
    t`Governance profile: ${ph({ policy: policyName })} (${ph({ org })})`,
    t`Approved model providers: ${ph({ providers })}`,
    t`Provenance tracking: ${ph({ agentic })} for agentic steps; ${ph({ artifacts })} for scientific artifacts.`,
    telemetryLine,
  ].join('\n');
}
