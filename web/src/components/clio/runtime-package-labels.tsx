import type {
  InfrastructureOperation,
  RuntimeEcosystemState,
  RuntimePackage,
  RuntimePackageActor,
  RuntimePackageHistoryEntry,
} from '@clio/core/v3';
import { AppWindowIcon, BotIcon, PackageIcon, UserIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { vocab } from '@/lib/brand-vocabulary';
import type { InfraStatus } from './infrastructure-row';
import { ph, t } from '@lingui/core/macro';

const { agent } = vocab;

/** The place a person knows each ecosystem by. */
export function ecosystemLabel(id: string): string {
  switch (id) {
    case 'python':
      return t`Python packages`;
    case 'npm':
      return t`npm packages`;
    case 'browser':
      return t`Browser`;
    default:
      return id;
  }
}

export function ecosystemIcon(id: string): ReactNode {
  return id === 'browser' ? <AppWindowIcon /> : <PackageIcon />;
}

/** What each ecosystem is for, in one line. */
export function ecosystemPurpose(id: string): string {
  switch (id) {
    case 'python':
      return t`The Python environment ${agent}'s document and data tools run in.`;
    case 'npm':
      return t`The JavaScript packages ${agent}'s document tools use.`;
    case 'browser':
      return t`The Chromium the browser tools drive.`;
    default:
      return '';
  }
}

export function ecosystemStatus(
  state: RuntimeEcosystemState['state'],
  ecosystem?: RuntimeEcosystemState['id'],
): InfraStatus {
  switch (state) {
    case 'ready':
      return { tone: 'success', label: t`Ready` };
    case 'preparing':
      return { tone: 'running', label: t`Preparing` };
    case 'failed':
      return { tone: 'error', label: t`Failed` };
    case 'missing':
      // Python and npm are prepared on first use; only a missing browser stops tools.
      return ecosystem === 'browser'
        ? { tone: 'warning', label: t`Not installed` }
        : { tone: 'idle', label: t`Not prepared yet` };
    default:
      return { tone: 'idle', label: state };
  }
}

/** Who made a change, in words: shipped with CLIO, the agent in a conversation, or you. */
export function actorText(actor: RuntimePackageActor | undefined): string {
  switch (actor?.kind) {
    case 'default':
      return t`Shipped with ${agent}`;
    case 'agent':
      return actor.session_title
        ? t`By ${agent} in ${ph({ conversation: actor.session_title })}`
        : t`By ${agent} during a conversation`;
    case 'person':
      return t`By you`;
    default:
      return t`Not recorded`;
  }
}

export function actorIcon(actor: RuntimePackageActor | undefined): ReactNode {
  switch (actor?.kind) {
    case 'agent':
      return <BotIcon />;
    case 'person':
      return <UserIcon />;
    default:
      return <PackageIcon />;
  }
}

/** A package's origin as its status word, so added and removed items stand out. */
export function packageStatus(item: RuntimePackage, prepared = true): InfraStatus {
  if (item.state === 'missing' && !prepared) return { tone: 'idle', label: t`Not installed yet` };
  if (item.state === 'missing') return { tone: 'warning', label: t`Removed` };
  switch (item.origin) {
    case 'default':
      return { tone: 'idle', label: t`Default` };
    case 'agent':
      return { tone: 'success', label: t`Added by ${agent}` };
    case 'person':
      return { tone: 'success', label: t`Added by you` };
    default:
      return { tone: 'idle', label: t`Not recorded` };
  }
}

export function actionWord(action: RuntimePackageHistoryEntry['action']): string {
  switch (action) {
    case 'install':
      return t`Installed`;
    case 'uninstall':
      return t`Removed`;
    case 'restore':
      return t`Restored`;
    case 'update':
      return t`Updated`;
    default:
      return action;
  }
}

export function failedWord(action: RuntimePackageHistoryEntry['action']): string {
  switch (action) {
    case 'install':
      return t`Install failed`;
    case 'uninstall':
      return t`Removal failed`;
    case 'restore':
      return t`Restore failed`;
    default:
      return t`Failed`;
  }
}

/** A running install, removal or restore in words. */
export function operationWord(operation: InfrastructureOperation): string {
  switch (operation.action) {
    case 'install':
      return t`Installing`;
    case 'uninstall':
      return t`Removing`;
    case 'restore':
      return t`Restoring`;
    default:
      return t`Working`;
  }
}

export function packageKey(ecosystem: string, name: string) {
  return `${ecosystem}:${name}`;
}
