import { TransportError } from '@clio/core/v3';
import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { useRepository } from '@/hooks/use-repository';
import { useAgentPluginsSupported } from '@/hooks/use-session-agent';
import { vocab } from '@/lib/brand-vocabulary';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { formatAgentScopeName, resolvedAgentName } from '@/lib/settings-agent-name';
import { useConnectionSettings } from '@/providers/connection-provider';

const BASE_STORAGE_KEY = 'clio.settings-brand-name.v1';

function retryUnlessMissing(failures: number, error: Error): boolean {
  return !(error instanceof TransportError && error.status === 404) && failures < 2;
}

function storedBaseNames(): Record<string, string> {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(BASE_STORAGE_KEY) ?? '{}');
    return value && typeof value === 'object' ? (value as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function rememberBaseName(endpoint: string, name: string) {
  const names = storedBaseNames();
  if (names[endpoint] === name) return;
  try {
    window.localStorage.setItem(BASE_STORAGE_KEY, JSON.stringify({ ...names, [endpoint]: name }));
  } catch {
    // Storage can be full or blocked; the name still resolves, only later.
  }
}

/**
 * Read the last resolved product/agent name for non-React callers (such as
 * tutorial step copy), falling back to the brand's agent noun.
 */
export function readStoredSettingsBrandName(endpoint?: string): string {
  const names = storedBaseNames();
  if (endpoint && names[endpoint]) return names[endpoint];
  const values = Object.values(names).filter((value) => Boolean(value?.trim()));
  return values[0] ?? vocab.agent;
}

/**
 * The single source for the bare product/agent name in Settings (e.g. "CLIO"
 * for "CLIO School", "CLIO local", and "CLIO Marketplace").
 *
 * Queries `session-defaults` and `agents` in parallel with `capabilities` so
 * Settings doesn't wait a sequential round-trip, and persists only resolved
 * service names (never the generic fallback noun) so reloads and page switches
 * never flip back to "Agent local".
 */
export function useSettingsBrandName(): string {
  const repository = useRepository();
  const { credentialsReady = true, hasActiveConnection = true, settings } = useConnectionSettings();
  const supported = useAgentPluginsSupported();
  const enabled = credentialsReady && hasActiveConnection && supported !== false;
  const defaults = useQuery({
    queryKey: queryKeys.sessionDefaults(settings.endpoint, connectionScope(settings)),
    queryFn: ({ signal }) => repository.sessionDefaults(signal),
    enabled,
    retry: retryUnlessMissing,
  });
  const agents = useQuery({
    queryKey: queryKeys.key('agents', settings.endpoint, connectionScope(settings)),
    queryFn: ({ signal }) => repository.agents(signal),
    enabled,
    retry: retryUnlessMissing,
  });
  const resolved = resolvedAgentName({
    defaultAgentRef: defaults.data?.agent_ref || defaults.data?.default_agent_ref || undefined,
    agents: agents.data,
  });
  useEffect(() => {
    if (resolved) rememberBaseName(settings.endpoint, resolved);
  }, [resolved, settings.endpoint]);
  return resolved ?? storedBaseNames()[settings.endpoint] ?? vocab.agent;
}

/**
 * The name Settings gives its agent scope: the connection's label, else the
 * service's default agent and where it runs ("CLIO local", "CLIO on gpu-01").
 * Derived from the same resolved bare name as {@link useSettingsBrandName}.
 */
export function useSettingsAgentName(): string {
  const { settings } = useConnectionSettings();
  const name = useSettingsBrandName();
  return formatAgentScopeName({
    label: settings.label,
    endpoint: settings.endpoint,
    name,
  });
}
