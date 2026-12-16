import { useMemo } from 'react';
import type { ClioTransport } from '@clio/core/v3';
import { createTransport, type ConnectionSettings } from '@/lib/connection';
import { useConnectionSettings } from '@/providers/connection-provider';

const MAX_CACHED_TRANSPORTS = 8;
const transports = new Map<string, ClioTransport>();

/** One shared transport per `(endpoint, token)` so hooks and prefetchers never churn instances. */
export function getCodeTransport(
  settings: Pick<ConnectionSettings, 'endpoint' | 'token'>,
): ClioTransport {
  const key = `${settings.endpoint}\n${settings.token ?? ''}`;
  let transport = transports.get(key);
  if (!transport) {
    transport = createTransport({ endpoint: settings.endpoint, token: settings.token });
    if (transports.size >= MAX_CACHED_TRANSPORTS) {
      const oldest = transports.keys().next().value;
      if (oldest !== undefined) transports.delete(oldest);
    }
    transports.set(key, transport);
  }
  return transport;
}

export function useCodeTransport() {
  const { settings } = useConnectionSettings();
  const transport = useMemo(
    () => getCodeTransport({ endpoint: settings.endpoint, token: settings.token }),
    [settings.endpoint, settings.token],
  );
  return useMemo(() => ({ settings, transport }), [settings, transport]);
}
