import type {
  GrantPermission,
  GrantStatus,
  GrantSummary,
  IssuerLocation,
  ProviderAuthSpec,
  RevokeAuthGrantResponse,
} from '@clio/core/v3';
import type { StatusTone } from '@/components/clio/primitives/status-indicator';
import { ph, plural, t } from '@lingui/core/macro';

export interface GrantServiceOption {
  providerId: string;
  defaultResource: string;
  defaultActions: readonly string[];
  availableActions: readonly string[];
  kind: 'data' | 'model' | 'tool';
}

/**
 * Services a remote agent may request access to, matching clio-agent's
 * declarative provider catalog. Display names come from Lingui/backend specs.
 */
export const GRANT_SERVICE_OPTIONS: readonly GrantServiceOption[] = [
  {
    providerId: 'github',
    defaultResource: 'github:*',
    defaultActions: ['read'],
    availableActions: ['read', 'write'],
    kind: 'data',
  },
  {
    providerId: 'globus',
    defaultResource: 'globus:*',
    defaultActions: ['read'],
    availableActions: ['read', 'transfer', 'write'],
    kind: 'data',
  },
  {
    providerId: 'google_drive',
    defaultResource: 'gdrive:*',
    defaultActions: ['read'],
    availableActions: ['read', 'write'],
    kind: 'data',
  },
  {
    providerId: 's3',
    defaultResource: 's3:*',
    defaultActions: ['read'],
    availableActions: ['read', 'write'],
    kind: 'data',
  },
  {
    providerId: 'ndp',
    defaultResource: 'ndp:*',
    defaultActions: ['read'],
    availableActions: ['read', 'write'],
    kind: 'data',
  },
  {
    providerId: 'box',
    defaultResource: 'box:*',
    defaultActions: ['read'],
    availableActions: ['read', 'write'],
    kind: 'data',
  },
  {
    providerId: 'dropbox',
    defaultResource: 'dropbox:*',
    defaultActions: ['read'],
    availableActions: ['read', 'write'],
    kind: 'data',
  },
  {
    providerId: 'onedrive',
    defaultResource: 'onedrive:*',
    defaultActions: ['read'],
    availableActions: ['read', 'write'],
    kind: 'data',
  },
  {
    providerId: 'openai',
    defaultResource: 'model:openai',
    defaultActions: ['infer'],
    availableActions: ['infer'],
    kind: 'model',
  },
  {
    providerId: 'anthropic',
    defaultResource: 'model:anthropic',
    defaultActions: ['infer'],
    availableActions: ['infer'],
    kind: 'model',
  },
  {
    providerId: 'openrouter',
    defaultResource: 'model:openrouter',
    defaultActions: ['infer'],
    availableActions: ['infer'],
    kind: 'model',
  },
  {
    providerId: 'gemini',
    defaultResource: 'model:gemini',
    defaultActions: ['infer'],
    availableActions: ['infer'],
    kind: 'model',
  },
  {
    providerId: 'argonne',
    defaultResource: 'model:argonne',
    defaultActions: ['infer'],
    availableActions: ['infer'],
    kind: 'model',
  },
  {
    providerId: 'copilot',
    defaultResource: 'model:copilot',
    defaultActions: ['infer'],
    availableActions: ['infer'],
    kind: 'model',
  },
  {
    providerId: 'mcp',
    defaultResource: 'mcp:*',
    defaultActions: ['invoke'],
    availableActions: ['invoke', 'read'],
    kind: 'tool',
  },
];

export const GRANT_DURATION_PRESETS_S: readonly number[] = [
  1800,
  3600,
  14400,
  28800,
  86400,
];

export const ACTIVE_CAP_PRESETS_S: readonly number[] = [1800, 3600, 7200, 14400];

/** Plain-words service name, preferring the backend spec's display_name when available. */
export function grantProviderDisplayName(
  providerId: string,
  specs?: readonly ProviderAuthSpec[],
): string {
  const normalized = providerId.trim().toLowerCase();
  const matchedSpec = specs?.find((spec) => spec.provider_id.toLowerCase() === normalized);
  if (matchedSpec?.display_name.trim()) return matchedSpec.display_name.trim();

  switch (normalized) {
    case 'github':
      return 'GitHub';
    case 'globus':
      return 'Globus';
    case 'google_drive':
      return 'Google Drive';
    case 's3':
      return t`S3 Object Storage`;
    case 'sftp':
      return 'SFTP';
    case 'ndp':
      return t`National Data Platform`;
    case 'box':
      return 'Box';
    case 'dropbox':
      return 'Dropbox';
    case 'onedrive':
      return 'OneDrive';
    case 'obsidian':
      return 'Obsidian Sync';
    case 'argonne':
      return 'Argonne ALCF Inference';
    case 'copilot':
      return 'GitHub Copilot';
    case 'codex':
      return 'OpenAI Codex';
    case 'claude_code':
      return 'Claude Code';
    case 'mcp':
      return t`MCP services`;
    case 'llm_api':
      return t`Model API gateway`;
    case 'openai':
      return 'OpenAI API';
    case 'anthropic':
      return 'Anthropic API';
    case 'openrouter':
      return 'OpenRouter API';
    case 'gemini':
      return 'Google Gemini API';
    case 'deepseek':
      return 'DeepSeek API';
    case 'xai':
      return 'xAI API';
    case 'mistral':
      return 'Mistral API';
    case 'groq':
      return 'Groq API';
    default:
      return providerId;
  }
}

/** Plain-words label for a single permission action. */
export function formatGrantAction(action: string): string {
  switch (action.trim().toLowerCase()) {
    case 'read':
      return t`Read`;
    case 'write':
      return t`Write`;
    case 'transfer':
      return t`Transfer`;
    case 'infer':
    case 'use_model':
      return t`Use model`;
    case 'invoke':
    case 'call':
      return t`Call tools`;
    case 'list':
      return t`List`;
    case 'delete':
      return t`Delete`;
    default:
      return action;
  }
}

/** Plain-words duration in minutes, hours, or days. */
export function formatGrantDuration(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  if (safe < 60) {
    return plural(safe, {
      one: '# second',
      other: '# seconds',
    });
  }
  const totalMinutes = Math.round(safe / 60);
  if (totalMinutes < 60) {
    return plural(totalMinutes, {
      one: '# minute',
      other: '# minutes',
    });
  }
  if (totalMinutes < 24 * 60) {
    const hours = Math.floor(totalMinutes / 60);
    const remMinutes = totalMinutes % 60;
    const hoursText = plural(hours, {
      one: '# hour',
      other: '# hours',
    });
    if (remMinutes === 0) return hoursText;
    const minutesText = plural(remMinutes, {
      one: '# minute',
      other: '# minutes',
    });
    return t`${ph({ hours: hoursText })} ${ph({ minutes: minutesText })}`;
  }
  const totalHours = Math.round(safe / 3600);
  const days = Math.floor(totalHours / 24);
  const remHours = totalHours % 24;
  const daysText = plural(days, {
    one: '# day',
    other: '# days',
  });
  if (remHours === 0) return daysText;
  const hoursText = plural(remHours, {
    one: '# hour',
    other: '# hours',
  });
  return t`${ph({ days: daysText })} ${ph({ hours: hoursText })}`;
}

/** Plain-words statement that long-lived tokens stay on this machine. */
export function formatGrantTokensNote(location?: IssuerLocation | null): string {
  if (location === 'org_hub') {
    return t`Your tokens stay on this machine (issued by organization hub)`;
  }
  return t`Your tokens stay on this machine`;
}

/** Plain-words description of where a grant is issued from. */
export function formatIssuerLocation(location: IssuerLocation): string {
  switch (location) {
    case 'in_process_local':
      return t`This machine (local)`;
    case 'laptop_relay':
      return t`This machine`;
    case 'org_hub':
      return t`Organization hub`;
  }
}

/** Plain-words list of allowed issuer locations. */
export function formatAllowedIssuerLocations(locations: readonly IssuerLocation[]): string {
  if (!locations.length) return t`None`;
  const labels = Array.from(new Set(locations.map((loc) => formatIssuerLocation(loc))));
  return labels.join(', ');
}

/** Status tone and word for a grant row. */
export function formatGrantStatus(status: GrantStatus): { tone: StatusTone; label: string } {
  switch (status) {
    case 'active':
      return { tone: 'success', label: t`Active` };
    case 'pending':
      return { tone: 'waiting', label: t`Pending` };
    case 'revoked':
      return { tone: 'inactive', label: t`Revoked` };
    case 'expired':
      return { tone: 'inactive', label: t`Expired` };
  }
}

const GENERIC_SITE_ACRONYMS = new Set(['hpc', 'gpu', 'cpu', 'vm', 'ssh', 'mpi']);

/** Human-readable fallback for a lowercase hyphen/underscore site id when no relay name is registered. */
function humanizeSiteId(siteId: string): string {
  if (/[\s.]|[A-Z]/.test(siteId)) return siteId;
  if (!/[-_]/.test(siteId)) {
    return siteId.charAt(0).toUpperCase() + siteId.slice(1);
  }
  return siteId
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => {
      const lower = part.toLowerCase();
      if (GENERIC_SITE_ACRONYMS.has(lower)) return lower.toUpperCase();
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

/** Plain-words site label for where the remote agent runs, preferring the relay's human name. */
export function formatGrantSite(
  targetSite: string | null | undefined,
  siteNames?: ReadonlyMap<string, string>,
): string {
  const trimmed = targetSite?.trim();
  if (!trimmed) return t`Local session`;
  const configured = siteNames?.get(trimmed) ?? siteNames?.get(trimmed.toLowerCase());
  if (configured?.trim()) return configured.trim();
  return humanizeSiteId(trimmed);
}

/** Plain-words expiration summary (relative time when active, local timestamp when helpful). */
export function formatGrantExpiry(
  expiresAtIso: string,
  status: GrantStatus,
  nowMs = Date.now(),
): string {
  const parsed = Date.parse(expiresAtIso);
  if (Number.isNaN(parsed)) return expiresAtIso;
  const remainingS = Math.round((parsed - nowMs) / 1000);
  if (status === 'revoked') {
    return t`Revoked`;
  }
  if (status === 'expired' || remainingS <= 0) {
    return t`Expired`;
  }
  const duration = formatGrantDuration(remainingS);
  return t`Expires in ${ph({ duration })}`;
}

/** Readable local date/time for an ISO timestamp. */
export function formatGrantTimestamp(iso: string | null | undefined): string {
  if (!iso) return '';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return iso;
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    }).format(new Date(parsed));
  } catch {
    return iso;
  }
}

/** Plain-words lifetime line combining calendar expiration and active compute cap. */
export function formatGrantLifetimeDetail(grant: GrantSummary, nowMs = Date.now()): string {
  const expiry = formatGrantExpiry(grant.lifetime.calendar_expires_at, grant.status, nowMs);
  const capS = grant.lifetime.active_compute_cap_s;
  if (!capS) return expiry;
  const cap = formatGrantDuration(capS);
  return t`${ph({ expiry })} (up to ${ph({ cap })} active)`;
}

/** Resolve which provider ID a permission's resource prefix belongs to. */
function providerForPermission(
  permission: GrantPermission,
  providers: readonly string[],
): string | undefined {
  const lower = permission.resource.trim().toLowerCase();
  for (const option of GRANT_SERVICE_OPTIONS) {
    const prefix = option.defaultResource.replace(/\*$/, '').toLowerCase();
    if (lower.startsWith(prefix) && providers.some((p) => p.toLowerCase() === option.providerId)) {
      return option.providerId;
    }
  }
  for (const provider of providers) {
    if (lower.startsWith(`${provider.toLowerCase()}:`) || lower.startsWith(`model:${provider.toLowerCase()}`)) {
      return provider;
    }
  }
  return providers.length === 1 ? providers[0] : undefined;
}

export interface FormattedGrantServiceAccess {
  key: string;
  serviceName: string;
  actionsText: string;
  resource?: string;
}

/** Plain-words breakdown of each service in a grant and what the agent may do with it. */
export function describeGrantServiceAccess(
  providers: readonly string[],
  permissions: readonly GrantPermission[],
  specs?: readonly ProviderAuthSpec[],
): FormattedGrantServiceAccess[] {
  const byProvider = new Map<string, GrantPermission[]>();
  for (const provider of providers) {
    byProvider.set(provider.toLowerCase(), []);
  }
  const unmatched: GrantPermission[] = [];
  for (const perm of permissions) {
    const owner = providerForPermission(perm, providers);
    if (owner) {
      const key = owner.toLowerCase();
      const list = byProvider.get(key) ?? [];
      list.push(perm);
      byProvider.set(key, list);
    } else {
      unmatched.push(perm);
    }
  }

  const rows: FormattedGrantServiceAccess[] = [];
  for (const provider of providers) {
    const key = provider.toLowerCase();
    const perms = byProvider.get(key) ?? [];
    const actions = Array.from(
      new Set(perms.flatMap((p) => p.actions.map((action) => formatGrantAction(action)))),
    );
    const resources = Array.from(
      new Set(
        perms
          .map((p) => p.resource.trim())
          .filter((resource) => Boolean(resource) && !resource.endsWith(':*')),
      ),
    );
    rows.push({
      key,
      serviceName: grantProviderDisplayName(provider, specs),
      actionsText: actions.length ? actions.join(', ') : t`Scoped access`,
      resource: resources.length ? resources.join(', ') : undefined,
    });
  }
  for (const [index, perm] of unmatched.entries()) {
    const actions = perm.actions.map((action) => formatGrantAction(action));
    rows.push({
      key: `extra-${index}-${perm.resource}`,
      serviceName: perm.resource,
      actionsText: actions.length ? actions.join(', ') : t`Scoped access`,
    });
  }
  return rows;
}

/** Single concise sentence of services and allowed actions for a list row or summary. */
export function formatGrantServicesSummary(
  providers: readonly string[],
  permissions: readonly GrantPermission[],
  specs?: readonly ProviderAuthSpec[],
): string {
  const entries = describeGrantServiceAccess(providers, permissions, specs);
  if (!entries.length) return t`No services selected`;
  return entries
    .map((entry) => t`${ph({ service: entry.serviceName })}: ${ph({ actions: entry.actionsText })}`)
    .join(', ');
}

/** Plain-words revocation reason label. */
export function formatRevocationReason(reason: string | null | undefined): string {
  if (!reason) return t`Revoked`;
  switch (reason.trim().toLowerCase()) {
    case 'user_revoked':
      return t`Revoked by you`;
    case 'policy_revoked':
      return t`Revoked by organization policy`;
    case 'epoch_rotated':
      return t`Revoked after key rotation`;
    case 'expired':
      return t`Expired`;
    default:
      return reason;
  }
}

/** Plain-words summary of a grant revocation response (notified sites + upstream status). */
export function formatGrantRevokeOutcome(
  result: RevokeAuthGrantResponse,
  siteNames?: ReadonlyMap<string, string>,
): {
  sitesLine: string;
  upstreamLine: string;
} {
  const sites = result.notified_sites
    .map((site) => site.trim())
    .filter((site) => site.length > 0)
    .map((site) => formatGrantSite(site, siteNames));
  const sitesLine = sites.length
    ? t`Notified sites: ${ph({ sites: sites.join(', ') })}`
    : t`No connected remote sites needed notification.`;

  let upstreamLine: string;
  if (
    result.upstream_revoked === true ||
    (typeof result.upstream_revoked === 'number' && result.upstream_revoked > 0)
  ) {
    upstreamLine = t`The upstream token was also revoked with the provider.`;
  } else if (result.upstream_revoked === false || result.upstream_revoked === 0) {
    upstreamLine = t`The upstream token was not revoked with the provider.`;
  } else {
    upstreamLine = t`No upstream token needed provider revocation.`;
  }

  const trimmedDetail = result.detail.trim();
  const isRawCode = /^[a-z0-9_]+$/.test(trimmedDetail);
  if (
    trimmedDetail &&
    !isRawCode &&
    !upstreamLine.toLowerCase().includes(trimmedDetail.toLowerCase())
  ) {
    upstreamLine = t`${ph({ summary: upstreamLine })} ${ph({ detail: trimmedDetail })}`;
  }

  return { sitesLine, upstreamLine };
}
