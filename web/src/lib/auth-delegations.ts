import type {
  Delegation,
  DelegationProviderSummary,
  ExcludedProviderPlan,
  RecallAuthDelegationResponse,
} from '@clio/core/v3';
import type { StatusTone } from '@/components/clio/primitives/status-indicator';
import { vocab } from '@/lib/brand-vocabulary';
import { swarmPhrase } from '@/lib/credential-location';
import { ph, plural, t } from '@lingui/core/macro';

const { agent } = vocab;

export const DELEGATION_DURATION_PRESETS_S: readonly number[] = [
  3600,
  14400,
  28800,
  86400,
  604800,
];

export const UNTIL_RECALLED_CHOICE = 'until_recalled';

const GENERIC_SITE_ACRONYMS = new Set(['hpc', 'gpu', 'cpu', 'vm', 'ssh', 'mpi']);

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

/** Human-readable name for a machine, preferring configured site labels over raw ids. */
export function formatDelegationMachineName(
  siteLabel: string | null | undefined,
  siteId: string,
  siteNames?: ReadonlyMap<string, string>,
): string {
  const trimmedId = siteId.trim();
  const configured =
    (trimmedId && siteNames?.get(trimmedId)) ||
    (trimmedId && siteNames?.get(trimmedId.toLowerCase()));
  if (configured?.trim()) return configured.trim();
  const trimmedLabel = siteLabel?.trim();
  if (trimmedLabel && trimmedLabel !== trimmedId) return trimmedLabel;
  if (trimmedLabel && /[\s.]|[A-Z]/.test(trimmedLabel)) return trimmedLabel;
  if (trimmedId) return humanizeSiteId(trimmedId);
  return t`Remote machine`;
}

/** Plain-words provider name, preferring the backend title when available. */
export function formatDelegationProviderName(
  providerId: string,
  providerTitle?: string | null,
): string {
  const trimmedTitle = providerTitle?.trim();
  if (trimmedTitle && !/^[a-z0-9_]+$/.test(trimmedTitle)) return trimmedTitle;

  switch (providerId.trim().toLowerCase()) {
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
    case 'huggingface':
      return 'Hugging Face';
    default:
      return trimmedTitle || humanizeSiteId(providerId);
  }
}

/** Plain-words duration in minutes, hours, or days. */
export function formatDelegationDuration(seconds: number): string {
  const safe = Math.max(60, Math.round(seconds));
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

/** Readable local date and time for an ISO timestamp. */
export function formatDelegationDateTime(iso: string | null | undefined): string {
  if (!iso) return '';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return '';
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(parsed));
  } catch {
    return new Date(parsed).toLocaleString();
  }
}

/** Readable short time (or date + time if another day) for renewal deadlines. */
export function formatDelegationTime(iso: string | null | undefined, nowMs = Date.now()): string {
  if (!iso) return '';
  const parsed = Date.parse(iso);
  if (Number.isNaN(parsed)) return '';
  const target = new Date(parsed);
  const now = new Date(nowMs);
  const sameDay =
    target.getFullYear() === now.getFullYear() &&
    target.getMonth() === now.getMonth() &&
    target.getDate() === now.getDate();
  try {
    return new Intl.DateTimeFormat(
      undefined,
      sameDay
        ? { timeStyle: 'short' }
        : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' },
    ).format(target);
  } catch {
    return target.toLocaleString();
  }
}

/** Plain-words end-date label for a delegation row. */
export function formatDelegationEndDate(
  leaseUntil: string | null | undefined,
  untilRecalled: boolean,
): string {
  if (untilRecalled || !leaseUntil) {
    return t`Until taken back`;
  }
  const formatted = formatDelegationDateTime(leaseUntil);
  if (!formatted) return t`Until taken back`;
  return t`Until ${ph({ date: formatted })}`;
}

/** Comma-separated display names of providers in a delegation. */
export function formatDelegationProvidersList(
  providers: readonly DelegationProviderSummary[],
): string {
  if (!providers.length) return t`No sign-ins`;
  return providers
    .map((entry) => formatDelegationProviderName(entry.provider, entry.provider_title))
    .join(', ');
}

/** Plain-words status tone and label for one delegation row. */
export function formatDelegationStatus(
  delegation: Delegation,
  machineName: string,
): { tone: StatusTone; label: string } {
  switch (delegation.state) {
    case 'working':
      return { tone: 'success', label: t`Working` };
    case 'needs_home': {
      const time = formatDelegationTime(delegation.needs_home_by);
      return {
        tone: 'warning',
        label: time
          ? t`Needs this computer by ${ph({ time })}`
          : t`Needs this computer`,
      };
    }
    case 'needs_provider_signin': {
      const attentionId = delegation.attention_provider?.trim();
      const matched = attentionId
        ? delegation.providers.find(
            (item) => item.provider.toLowerCase() === attentionId.toLowerCase(),
          )
        : delegation.providers[0];
      const provider = matched
        ? formatDelegationProviderName(matched.provider, matched.provider_title)
        : attentionId
          ? formatDelegationProviderName(attentionId)
          : t`this provider`;
      return {
        tone: 'warning',
        label: t`Sign in to ${ph({ provider })} to continue`,
      };
    }
    case 'needs_site_signin':
      return {
        tone: 'warning',
        label: t`Sign in on ${ph({ machine: machineName })} to continue`,
      };
    case 'taking_back':
      return {
        tone: 'waiting',
        label: t`Waiting to reach ${ph({ machine: machineName })} to finish taking back`,
      };
    case 'ended':
      return { tone: 'inactive', label: t`Ended` };
  }
}

/** Plain-words toast copy after recalling a delegation. */
export function formatRecallOutcome(
  result: RecallAuthDelegationResponse,
  machineName: string,
): { tone: 'success' | 'info'; message: string } {
  if (result.removed_on_site) {
    return {
      tone: 'success',
      message: t`Removed shared sign-ins from ${ph({ machine: machineName })}.`,
    };
  }
  return {
    tone: 'info',
    message: t`${agent} stopped renewing sign-ins for ${ph({ machine: machineName })} and will remove the saved copy next time that machine is reachable.`,
  };
}

/** Plain-words explanation for an excluded provider in a delegation plan. */
export function formatExcludedProviderReason(excluded: ExcludedProviderPlan): string {
  const providerName = formatDelegationProviderName(excluded.provider, excluded.provider_title);
  if (excluded.swarm) {
    return swarmPhrase(excluded.swarm, { providerName }).hover;
  }
  switch (excluded.reason_code) {
    case 'not_signed_in':
      return t`Sign in to ${ph({ provider: providerName })} first to share it.`;
    case 'site_unsupported':
      return t`This machine cannot receive shared sign-ins.`;
    case 'clio_missing':
      return t`${agent} is not installed on that machine yet.`;
    case 'clio_outdated':
      return t`Update ${agent} on that machine to share sign-ins.`;
    case 'policy_blocked':
    case 'policy_disabled':
      return t`Your organization's policy turns off sharing credentials with other machines.`;
    case 'user_disabled':
      return t`Turned off for swarms in your settings.`;
    case 'claude_terms':
      return t`Anthropic's terms do not allow sharing a Claude sign-in across machines. Use an Anthropic API key for swarms.`;
    case 'host_cloud_signin':
      return t`This provider uses each machine's own cloud sign-in instead of copying credentials from here.`;
    case 'github_app_rotation':
      return t`This GitHub App sign-in rotates single-use tokens that would conflict across machines. Sign in with a personal access token or OAuth app for swarms.`;
    case 'local_only':
      return t`This sign-in is only valid on this computer.`;
    default: {
      const trimmed = excluded.reason.trim();
      if (trimmed && /\s/.test(trimmed)) return trimmed;
      return t`Not shared with other machines.`;
    }
  }
}

/** Plain-words note shown when a site holds its own refresh token (`upkeep === 'itself'`). */
export function formatItselfUpkeepNote(machineName?: string): string {
  return machineName
    ? t`${ph({ machine: machineName })} keeps its own refresh token until you sign out at the provider or take it back while the machine is reachable.`
    : t`That machine keeps its own refresh token until you sign out at the provider or take it back while it is reachable.`;
}

/** Build the ordered duration choices bounded by an optional policy cap. */
export function buildDurationChoices(maxAllowedS: number | null | undefined): Array<{
  value: string;
  label: string;
  seconds: number | null;
  untilRecalled: boolean;
}> {
  const choices: Array<{
    value: string;
    label: string;
    seconds: number | null;
    untilRecalled: boolean;
  }> = [];
  const seen = new Set<number>();
  for (const seconds of DELEGATION_DURATION_PRESETS_S) {
    if (maxAllowedS != null && seconds > maxAllowedS) continue;
    seen.add(seconds);
    choices.push({
      value: String(seconds),
      label: formatDelegationDuration(seconds),
      seconds,
      untilRecalled: false,
    });
  }
  if (maxAllowedS != null && maxAllowedS > 0 && !seen.has(maxAllowedS)) {
    choices.push({
      value: String(maxAllowedS),
      label: formatDelegationDuration(maxAllowedS),
      seconds: maxAllowedS,
      untilRecalled: false,
    });
    choices.sort((a, b) => (a.seconds ?? 0) - (b.seconds ?? 0));
  }
  if (maxAllowedS == null) {
    choices.push({
      value: UNTIL_RECALLED_CHOICE,
      label: t`Until I take it back`,
      seconds: null,
      untilRecalled: true,
    });
  }
  return choices;
}
