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
      recommended: true,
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
  if (tier === 'full') return t`Full provenance`;
  if (tier === 'redacted') return t`Redacted provenance`;
  if (tier === 'off') return t`Off (local only)`;
  return t`Metadata only`;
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

export function flowceptConfirmationLabel(status: string | undefined): string {
  if (status === 'confirmed') return t`Confirmed`;
  if (status === 'pending') return t`Pending database check`;
  if (status === 'failed') return t`Unreachable`;
  return t`Not configured`;
}

export function redactionRuleLabel(rule: string): string {
  const map: Record<string, string> = {
    email: t`Email addresses`,
    email_address: t`Email addresses`,
    api_key: t`API keys and tokens`,
    token_shape: t`API keys and tokens`,
    jwt: t`JWT tokens`,
    private_key: t`Private keys`,
    ip_address: t`IP addresses`,
    phone: t`Phone numbers`,
    ssn: t`Government IDs`,
    home_path: t`Local home paths`,
    arbitrary_user_path: t`Local home paths`,
    org_id: t`Institutional identifiers`,
    iit_campus_id: t`Institutional identifiers`,
    url_credentials: t`URL credentials`,
  };
  return map[rule] ?? rule.replace(/_/gu, ' ');
}

export function policyKeyLabel(key: string): string {
  const map: Record<string, string> = {
    'telemetry.enabled': t`Production telemetry`,
    'telemetry.tier': t`Telemetry privacy tier`,
    'telemetry.max_tier': t`Telemetry privacy cap`,
    'telemetry.collector_url': t`Telemetry collector endpoint`,
    'telemetry.signals': t`Telemetry signals`,
    'telemetry.identity_mode': t`Seat identity mode`,
    'telemetry.org_unit': t`Organization unit`,
    'telemetry.allow_external_collectors': t`Allow external collectors`,
    'telemetry.spool.max_mb': t`Telemetry spool cap`,
    'telemetry.spool.max_age_days': t`Telemetry spool retention`,
    'provenance.agentic.store': t`Agentic provenance store`,
    'provenance.agentic.tier': t`Agentic provenance tier`,
    'provenance.agentic.max_remote_tier': t`Agentic provenance remote cap`,
    'provenance.agentic.allow_dev_factory': t`Allow developer provenance factory`,
    'provenance.artifacts.provider': t`Artifact provenance provider`,
    'provenance.artifacts.max_remote_tier': t`Artifact provenance remote cap`,
    'models.allowed_providers': t`Approved model providers`,
    'models.require_approved_providers': t`Require approved providers`,
    'models.local_only_classifications': t`Local-only classifications`,
    'workspace.default_classification': t`Default workspace classification`,
    'workspace.allow_external_urls': t`Allow external URLs`,
    'security.sandbox_required': t`Require sandbox execution`,
    'sandbox.enabled': t`Require sandbox execution`,
    'security.allow_shell_execution': t`Allow shell execution`,
    'privacy.redact_home_paths': t`Redact local home paths`,
    'privacy.redact_org_ids': t`Redact institutional IDs`,
    'privacy.org_id_patterns': t`Institutional ID redaction patterns`,
    'privacy.allow_case_bundle_upload': t`Allow opt-in case bundle uploads`,
    'academic.disclosure_footer': t`Academic disclosure footer`,
    'rollout.ring': t`Rollout ring`,
    'rollout.ring_required': t`Required rollout ring`,
    'execution.max_iterations': t`Maximum iterations per turn`,
    'execution.max_subagents': t`Maximum parallel subagents`,
  };
  return map[key] ?? key.replace(/[._]/gu, ' ');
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
