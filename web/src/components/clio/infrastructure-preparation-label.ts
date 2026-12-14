import type { InfrastructureDependency } from '@clio/core/v3';
import { t } from '@lingui/core/macro';

/** True when a dependency is preparing in the background while the turn keeps running. */
export function isBackgroundDependency(dependency: InfrastructureDependency): boolean {
  return dependency.background === true;
}

/** True when a dependency blocks the current turn (explicitly `false` or omitted by older agents). */
export function isBlockingDependency(dependency: InfrastructureDependency): boolean {
  return dependency.background !== true;
}

/** True when a dependency is currently running or retrying. */
export function isActiveDependency(dependency: InfrastructureDependency): boolean {
  return dependency.state === 'running' || dependency.state === 'retrying';
}

/** True when any blocking dependency is actively preparing or retrying. */
export function hasActiveBlockingDependency(
  dependencies: readonly InfrastructureDependency[],
): boolean {
  return dependencies.some(
    (dependency) => isBlockingDependency(dependency) && isActiveDependency(dependency),
  );
}

/** True when an active tool call is explicitly waiting on a dependency (`background: false`). */
export function hasActiveToolWaitDependency(
  dependencies: readonly InfrastructureDependency[],
): boolean {
  return dependencies.some(
    (dependency) => dependency.background === false && isActiveDependency(dependency),
  );
}

function activeBlockingDependency(
  dependencies: readonly InfrastructureDependency[],
): InfrastructureDependency | undefined {
  return dependencies.find(
    (dependency) => isBlockingDependency(dependency) && isActiveDependency(dependency),
  );
}

/** Derive the one honest, evolving startup or tool-wait sentence shown for blocking setup. */
export function infrastructurePreparationLabel(
  dependencies: readonly InfrastructureDependency[],
  followUp = false,
): string {
  const dependency = activeBlockingDependency(dependencies);
  if (dependency) {
    // i18n-ignore: a protocol name and a service name
    const mcpName = `MCP ${dependency.title.replace(/\s+MCP$/u, '')}`;
    const target = dependency.category === 'mcp' ? mcpName : dependency.title;
    if (dependency.state === 'retrying' || dependency.phase === 'retry')
      return t`Setting up environment (retrying ${target})`;
    if (dependency.phase === 'connect') return t`Setting up environment (connecting ${target})`;
    if (dependency.phase === 'provision') return t`Setting up environment (installing ${target})`;
    return t`Setting up environment (loading ${target})`;
  }
  const preparedThisTurn = dependencies.some(
    (dependency) =>
      isBlockingDependency(dependency) &&
      dependency.state === 'ready' &&
      dependency.observed_active,
  );
  return preparedThisTurn
    ? t`Starting agent`
    : followUp
      ? t`Preparing next response`
      : t`Setting up session`;
}
