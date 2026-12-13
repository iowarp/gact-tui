import { computerConnectionLabel } from '@/lib/infrastructure-service-labels';
import type { InfraStatus } from './infrastructure-row';
import { t } from '@lingui/core/macro';

/** The words and mark for a computer's connection; never the colour alone. */
export function connectionStatus(local: boolean, state: string): InfraStatus {
  if (local) return { tone: 'success', label: t`Connected` };
  const label = computerConnectionLabel(state);
  if (state === 'connected') return { tone: 'success', label };
  if (state === 'connecting' || state === 'reconnecting') return { tone: 'running', label };
  if (state === 'awaiting_input' || state === 'reauthentication_required')
    return { tone: 'waiting', label };
  if (state === 'failed') return { tone: 'error', label };
  return { tone: 'idle', label };
}
