import { t, ph } from '@lingui/core/macro';
import { vocab } from '@/lib/brand-vocabulary';

/** The key the service sends with the built-in target, the computer the agent itself runs on. */
export const LOCAL_TARGET_LABEL_KEY = 'infrastructure.target.local';

/**
 * A target's display name. The service sends `label` in English and, for a target it
 * names itself, a `label_key` the client translates. Unknown keys keep the English label.
 */
export function infrastructureTargetName(target: { label: string; label_key?: string }): string {
  if (target.label_key === LOCAL_TARGET_LABEL_KEY) {
    return t`${ph({ agent: vocab.agent })}'s computer`;
  }
  return target.label;
}
