import { createContext } from 'react';
import type { DesktopBootStage } from './desktop-boot-stage';
import type { RuntimeInstallProgress } from './runtime-install-progress';

/**
 * The desktop's own service while it starts, as the left bar's setup item shows it.
 * Present only in the app shell drawn before the service answers.
 */
export interface LocalStartup {
  stage: DesktopBootStage;
  /** What the service says it is still loading, in place of the stage's own detail. */
  detail?: string;
  /** A first-use install's progress (download MB, unpacking, packages). */
  install?: RuntimeInstallProgress;
  /** The service stopped at `stage`. */
  failure?: { message: string; onConnectElsewhere: () => void; onRetry?: () => void };
}

export const LocalStartupContext = createContext<LocalStartup | undefined>(undefined);

/** A failure's retry that restarts the desktop's own service, logging a restart that fails. */
export function restartLocalService(
  restart: (() => Promise<unknown>) | undefined,
): (() => void) | undefined {
  if (!restart) return undefined;
  return () => {
    void restart().catch((error: unknown) => {
      console.error('Could not restart the local service', error);
    });
  };
}
