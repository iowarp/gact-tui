import type { InfrastructureInventory } from '@clio/core/v3';
import { infrastructureServiceName } from '@/lib/infrastructure-service-labels';
import { operationProgressText, operationTitleText } from '@/lib/infrastructure-operation-text';
import type { InfrastructureActivityItem } from './infrastructure-activity-row';
import { t, ph } from '@lingui/core/macro';

const stateLabels: Record<string, string> = {
  succeeded: t`Completed`,
  ready: t`Completed`,
  running: t`Running`,
  queued: t`Queued`,
  failed: t`Failed`,
  cancelled: t`Cancelled`,
  removed: t`Removed`,
};
const sentence = (text: string) => text.charAt(0).toLocaleUpperCase() + text.slice(1);

/** "Start vLLM": the agent's operation verbs in words, its own wording for any other. */
function operationTitle(action: string, serviceId: string): string {
  const name = infrastructureServiceName(serviceId);
  switch (action) {
    case 'install':
      return t`Install ${ph({ label: name })}`;
    case 'start':
      return t`Start ${ph({ label: name })}`;
    case 'stop':
      return t`Stop ${ph({ label: name })}`;
    case 'restart':
      return t`Restart ${ph({ label: name })}`;
    case 'update':
    case 'upgrade':
      return t`Update ${ph({ label: name })}`;
    case 'remove':
    case 'uninstall':
      return t`Remove ${ph({ label: name })}`;
    default:
      return sentence(`${action.replaceAll('_', ' ')} ${name}`);
  }
}

/** The state's word in the timeline ("Completed", "Running"), or the agent's own word. */
export function activityStateLabel(state: string): string {
  return stateLabels[state] || state;
}

/** Every operation and model download on any computer, newest first. */
export function activityHistory(data: InfrastructureInventory): InfrastructureActivityItem[] {
  return [
    ...data.operations.map((operation) => ({
      id: operation.id,
      target: operation.target_id,
      title:
        operationTitleText(operation) ??
        operationTitle(operation.action.toLocaleLowerCase(), operation.service_id),
      state: operation.state,
      time: new Date(operation.updated_at).getTime(),
      detail: operation.error || operationProgressText(operation),
      logs: operation.logs,
      model: undefined,
      operation,
    })),
    ...data.model_acquisitions.map((model) => ({
      id: model.id,
      target: model.target_id || 'local',
      title: t`Download ${ph({ repository: model.repository })}`,
      state: model.state,
      time: model.updated_at * 1000,
      detail: model.error || model.phase,
      logs: undefined,
      model,
      operation: undefined,
    })),
  ].sort((a, b) => b.time - a.time);
}

/** The computer each operation ran on, as the timeline names it. */
export function activityHosts(data: InfrastructureInventory): Map<string, string> {
  return new Map(
    data.targets.map((host) => [host.id, host.kind === 'local' ? t`Local` : host.label]),
  );
}
