import type { InfrastructureOperation, OperationStep } from '@clio/core/v3';
import { ph, t } from '@lingui/core/macro';

type Params = Record<string, string> | undefined;
type Action = 'install' | 'uninstall' | 'restore' | 'repair';
type Phase = 'title' | 'queued' | 'running' | 'succeeded' | 'failed';

const TITLE_KEY =
  /^infrastructure\.operation\.runtime_packages\.(install|uninstall|restore|repair)\.title$/u;
const PROGRESS_KEY =
  /^runtime_packages\.progress\.(install|uninstall|restore|repair)\.(queued|running|succeeded|failed)$/u;

/** "six 1.17.0 (Python package)": the package a change is about, kept in the nominative. */
function packageTarget(params: Params): string | undefined {
  const name = params?.name;
  const version = params?.version;
  switch (params?.ecosystem) {
    case 'python':
      if (!name) return undefined;
      return version
        ? t`${ph({ name })} ${ph({ version })} (Python package)`
        : t`${ph({ name })} (Python package)`;
    case 'npm':
      if (!name) return undefined;
      return version
        ? t`${ph({ name })} ${ph({ version })} (npm package)`
        : t`${ph({ name })} (npm package)`;
    case 'browser':
      return version ? t`Chromium ${ph({ version })}` : t`Chromium`;
    default:
      return undefined;
  }
}

function packageText(action: Exclude<Action, 'repair'>, phase: Phase, target: string): string {
  switch (`${action}.${phase}`) {
    case 'install.title':
      return t`Install ${ph({ target })}`;
    case 'install.queued':
      return t`Waiting to install ${ph({ target })}`;
    case 'install.running':
      return t`Installing ${ph({ target })}`;
    case 'install.succeeded':
      return t`Installed ${ph({ target })}`;
    case 'install.failed':
      return t`Could not install ${ph({ target })}`;
    case 'uninstall.title':
      return t`Remove ${ph({ target })}`;
    case 'uninstall.queued':
      return t`Waiting to remove ${ph({ target })}`;
    case 'uninstall.running':
      return t`Removing ${ph({ target })}`;
    case 'uninstall.succeeded':
      return t`Removed ${ph({ target })}`;
    case 'uninstall.failed':
      return t`Could not remove ${ph({ target })}`;
    case 'restore.title':
      return t`Restore ${ph({ target })}`;
    case 'restore.queued':
      return t`Waiting to restore ${ph({ target })}`;
    case 'restore.running':
      return t`Restoring ${ph({ target })}`;
    case 'restore.succeeded':
      return t`Restored ${ph({ target })}`;
    default:
      return t`Could not restore ${ph({ target })}`;
  }
}

/** Whole sentences per environment, so each language can inflect its noun. */
function repairText(ecosystem: string | undefined, phase: Phase): string | undefined {
  switch (`${ecosystem}.${phase}`) {
    case 'python.title':
      return t`Repair the Python packages environment`;
    case 'python.queued':
      return t`Waiting to repair the Python packages environment`;
    case 'python.running':
      return t`Repairing the Python packages environment`;
    case 'python.succeeded':
      return t`Repaired the Python packages environment`;
    case 'python.failed':
      return t`Could not repair the Python packages environment`;
    case 'npm.title':
      return t`Repair the npm packages environment`;
    case 'npm.queued':
      return t`Waiting to repair the npm packages environment`;
    case 'npm.running':
      return t`Repairing the npm packages environment`;
    case 'npm.succeeded':
      return t`Repaired the npm packages environment`;
    case 'npm.failed':
      return t`Could not repair the npm packages environment`;
    case 'browser.title':
      return t`Repair Chromium for the browser tools`;
    case 'browser.queued':
      return t`Waiting to repair Chromium for the browser tools`;
    case 'browser.running':
      return t`Repairing Chromium for the browser tools`;
    case 'browser.succeeded':
      return t`Repaired Chromium for the browser tools`;
    case 'browser.failed':
      return t`Could not repair Chromium for the browser tools`;
    default:
      return undefined;
  }
}

/** A runtime-package sentence for a key the service names, or undefined for any other key. */
export function operationKeyText(
  key: string | null | undefined,
  params: Params,
): string | undefined {
  if (!key) return undefined;
  const title = TITLE_KEY.exec(key);
  const progress = title ? undefined : PROGRESS_KEY.exec(key);
  const action = (title?.[1] ?? progress?.[1]) as Action | undefined;
  const phase = (title ? 'title' : progress?.[2]) as Phase | undefined;
  if (!action || !phase) return undefined;
  if (action === 'repair') return repairText(params?.ecosystem, phase);
  const target = packageTarget(params);
  return target ? packageText(action, phase, target) : undefined;
}

/** An operation's title in the interface language, else the service's own English title. */
export function operationTitleText(operation: InfrastructureOperation): string | undefined {
  return (
    operationKeyText(operation.title_key, operation.title_params) ?? operation.title ?? undefined
  );
}

/** An operation's progress line in the interface language, else the service's English. */
export function operationProgressText(
  operation: Pick<InfrastructureOperation, 'progress' | 'progress_key' | 'progress_params'>,
): string {
  return operationKeyText(operation.progress_key, operation.progress_params) ?? operation.progress;
}

export function stepLabelText(step: OperationStep): string {
  return operationKeyText(step.label_key, step.label_params) ?? step.label;
}

export function stepMessageText(step: OperationStep): string {
  return operationKeyText(step.message_key, step.message_params) ?? step.message;
}
