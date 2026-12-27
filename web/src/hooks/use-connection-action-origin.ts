import { connectionScope } from '@/lib/connection-scope';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useCallback, useEffect, useRef } from 'react';

export interface ConnectionActionOrigin {
  scope: string;
  endpoint: string;
}

/**
 * Captures the connection scope and endpoint that started an async action so
 * completion handlers only mutate live UI, navigate, show feedback, or
 * invalidate shared-endpoint caches when still valid for that origin.
 */
export function useConnectionActionOrigin() {
  const { settings, getCurrentSettings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const endpoint = settings.endpoint;
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const captureOrigin = useCallback(
    (): ConnectionActionOrigin => ({ scope, endpoint }),
    [endpoint, scope],
  );

  const isOriginConnection = useCallback(
    (origin?: ConnectionActionOrigin) => {
      const live = getCurrentSettings();
      return connectionScope(live) === (origin?.scope ?? scope);
    },
    [getCurrentSettings, scope],
  );

  const canApplyLiveUi = useCallback(
    (origin?: ConnectionActionOrigin) => mountedRef.current && isOriginConnection(origin),
    [isOriginConnection],
  );

  const canInvalidateEndpointCache = useCallback(
    (origin?: ConnectionActionOrigin) => {
      const targetScope = origin?.scope ?? scope;
      const targetEndpoint = origin?.endpoint ?? endpoint;
      const live = getCurrentSettings();
      return connectionScope(live) === targetScope || live.endpoint !== targetEndpoint;
    },
    [endpoint, getCurrentSettings, scope],
  );

  const isMounted = useCallback(() => mountedRef.current, []);

  return {
    scope,
    endpoint,
    captureOrigin,
    isMounted,
    isOriginConnection,
    canApplyLiveUi,
    canInvalidateEndpointCache,
  };
}
