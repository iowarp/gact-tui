import { useSyncExternalStore } from 'react';
import { StateView } from './primitives/state-view';
import { vocab } from '@/lib/brand-vocabulary';
import { infrastructureRecovery, onInfrastructureRecovery } from '@/tauri/ssh-recovery-progress';

function subscribe(changed: () => void): () => void {
  return onInfrastructureRecovery(changed);
}

/** The progress as text (stable for React when unchanged), or undefined when idle. */
function read(): string | undefined {
  const progress = infrastructureRecovery();
  return progress ? `${progress.done}/${progress.total}` : undefined;
}

/**
 * The desktop's check of its saved SSH hosts, while it runs: the remote
 * agents found there join the list as each host answers.
 */
export function SavedHostsCheck() {
  const progress = useSyncExternalStore(subscribe, read, () => undefined);
  if (!progress) return null;
  return (
    <StateView
      className="px-0"
      kind="loading"
      size="row"
      title={`Checking saved ${vocab.agent} installs ${progress}`}
    />
  );
}
