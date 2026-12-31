import { TransportError } from '@clio/core/v3';
import { toast } from 'sonner';
import { t } from '@lingui/core/macro';

/** A request that a plugin's behavior, or the person when it asked them, stopped. */
export interface BehaviorRefusal {
  /** Who stopped it, by the name a person knows. */
  behavior: string;
  /** Why, in the author's words or the person's. */
  reason: string;
}

/** The refusal in an error of the service: 403 `hook_denied`. */
export function behaviorRefusal(error: unknown): BehaviorRefusal | undefined {
  if (!(error instanceof TransportError) || error.code !== 'hook_denied') return undefined;
  const { behavior } = (error.details ?? {}) as { behavior?: unknown };
  return { behavior: typeof behavior === 'string' ? behavior : '', reason: error.message };
}

/** Who stopped it, as a title; what the person asked for did not fail. */
export function refusalTitle({ behavior }: Pick<BehaviorRefusal, 'behavior'>): string {
  return behavior ? t`${behavior} stopped this` : t`A plugin’s behavior stopped this`;
}

/** Say why a request did not go through: a behavior's reason as that, anything else as `title`. */
export function reportFailure(title: string, error: unknown): void {
  const refusal = behaviorRefusal(error);
  if (refusal) {
    toast.info(refusalTitle(refusal), { description: refusal.reason });
    return;
  }
  toast.error(title, { description: error instanceof Error ? error.message : String(error) });
}
