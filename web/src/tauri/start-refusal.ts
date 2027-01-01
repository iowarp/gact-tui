import { ph, t } from '@lingui/core/macro';
import { vocab } from '@/lib/brand-vocabulary';

/** The line a service ends with when it refuses to start: a typed reason and a sentence. */
const REFUSAL = /^CLIO cannot start \(([a-z_]+)\): (.+)$/gmu;
/** What the service says around what is wrong with the policy (clio_agent/policy/loader.py). */
const POLICY_REFUSED = 'CLIO does not run without the managed policy of this computer. ';
const ADMINISTRATOR_REMEDY = ' Ask whoever manages this computer to fix the policy or to remove it.';
const VARIABLE_REMEDY = ' Correct CLIO_MANAGED_POLICY_PATH, or start CLIO without it.';

/**
 * What a person reads when the desktop's own service stopped before it was ready. `output` is
 * the last thing it printed: a refusal is shown alone, without the log lines before it.
 */
export function startFailureText(output: string): string {
  const refusal = [...output.matchAll(REFUSAL)].at(-1);
  if (!refusal) return output;
  const [, reason, message = ''] = refusal;
  if (reason !== 'policy_not_loaded') return message;
  const remedy = [ADMINISTRATOR_REMEDY, VARIABLE_REMEDY].find((end) => message.endsWith(end));
  if (!remedy || !message.startsWith(POLICY_REFUSED)) return message;
  const wrong = message.slice(POLICY_REFUSED.length, -remedy.length);
  const { agent } = vocab;
  return [
    t`${ph({ agent })} does not start, because the managed policy of this computer can't be used.`,
    wrong,
    remedy === VARIABLE_REMEDY
      ? t`Correct CLIO_MANAGED_POLICY_PATH, or start ${ph({ agent })} without it.`
      : t`Ask whoever manages this computer to fix the policy or to remove it.`,
  ].join('\n');
}
