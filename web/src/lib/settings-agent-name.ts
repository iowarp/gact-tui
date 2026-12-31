import type { AgentEntry } from '@clio/core/v3';
import { vocab } from '@/lib/brand-vocabulary';
import { isLoopbackAddress } from '@/lib/local-servers';
import { t } from '@lingui/core/macro';

/**
 * The connected default agent's own name when known (e.g. "CLIO"), or
 * `undefined` until the service supplies one.
 */
export function resolvedAgentName({
  defaultAgentRef,
  agents,
}: {
  defaultAgentRef?: string;
  agents?: readonly AgentEntry[];
}): string | undefined {
  const agent = defaultAgentRef ? agents?.find((row) => row.ref === defaultAgentRef) : undefined;
  return agent?.name?.trim() || undefined;
}

/**
 * Format an already-resolved base product/agent name into the Settings
 * Agent-scope label ("CLIO local", "CLIO on gpu-01", or the connection's own
 * label).
 */
export function formatAgentScopeName({
  label,
  endpoint,
  name,
}: {
  label?: string;
  endpoint: string;
  name: string;
}): string {
  if (label) return label;
  if (isLoopbackAddress(endpoint)) return t`${name} local`;
  try {
    return `${name} on ${new URL(endpoint).hostname}`;
  } catch {
    return name;
  }
}

/**
 * The Settings navigation's heading for Agent-scope pages (FP-D4). A connection's own
 * label ("cloud", "lab") names a place, not what the pages configure, so it reads
 * "Agent: cloud"; a name that already says which agent it is stays as it is.
 */
export function agentScopeHeading(name: string, connectionLabel?: string): string {
  const noun = vocab.agent.charAt(0).toUpperCase() + vocab.agent.slice(1);
  if (!connectionLabel || name !== connectionLabel) return name;
  return name.toLowerCase().includes(vocab.agent.toLowerCase()) ? name : `${noun}: ${name}`;
}
