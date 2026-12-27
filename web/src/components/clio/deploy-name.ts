import { normalizeEndpoint, type InfrastructureConnection } from '@/lib/connection';
import { t } from '@lingui/core/macro';
/** A service already in the connect list, for the name's uniqueness check. */
export type KnownServiceName = {
  endpoint: string;
  label?: string;
  location?: string;
  source?: string;
  infrastructure?: InfrastructureConnection;
};

function normalizedEndpoint(endpoint: string): string {
  try {
    return normalizeEndpoint(endpoint);
  } catch {
    return endpoint;
  }
}

/** Whether two service entries identify the same row even when endpoints are reused. */
export function isSameKnownService(left: KnownServiceName, right: KnownServiceName): boolean {
  if (normalizedEndpoint(left.endpoint) !== normalizedEndpoint(right.endpoint)) return false;
  if (
    left.infrastructure?.targetId !== right.infrastructure?.targetId ||
    left.infrastructure?.serviceId !== right.infrastructure?.serviceId
  ) {
    return false;
  }
  if (left.source === 'managed' || right.source === 'managed') {
    return left.source === right.source;
  }
  return true;
}

/** The default name for the desktop's own service. */
export const LOCAL_NAME = t`This computer`;

/**
 * Why `name` cannot name the service being deployed, or undefined when it
 * can. The entry this deploy replaces (the local service itself, or an
 * earlier deploy to the same host) does not count as a clash.
 */
export function deployNameError(
  name: string,
  known: readonly KnownServiceName[],
  replaces: (service: KnownServiceName) => boolean,
): string | undefined {
  const trimmed = name.trim();
  if (!trimmed) return t`Give this service a name.`;
  const clash = known.some(
    (service) =>
      !replaces(service) &&
      service.label?.trim().toLocaleLowerCase() === trimmed.toLocaleLowerCase(),
  );
  return clash ? t`A service named “${trimmed}” already exists.` : undefined;
}
