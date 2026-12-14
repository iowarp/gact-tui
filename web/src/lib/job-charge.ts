import { ph, plural, t } from '@lingui/core/macro';
import type { JobCharge, JobSnapshot } from './job-snapshot';
import { formatLocale } from './locale-format';

function formatHoursNumber(hours: number): string {
  return new Intl.NumberFormat(formatLocale(), {
    minimumFractionDigits: 0,
    maximumFractionDigits: hours > 0 && hours < 0.01 ? 3 : 2,
  }).format(hours);
}

function formatInteger(value: number): string {
  return new Intl.NumberFormat(formatLocale()).format(value);
}

function formatHoursUnit(value: number, unit: 'node-hours' | 'core-hours'): string {
  const amount = formatHoursNumber(value);
  if (unit === 'core-hours') {
    return plural(value, {
      one: `${amount} core-hour`,
      other: `${amount} core-hours`,
    });
  }
  return plural(value, {
    one: `${amount} node-hour`,
    other: `${amount} node-hours`,
  });
}

/**
 * Format relay's structured charge cost (e.g. "0.5 core-hours", "0.5 node-hours").
 * Never computes cost client-side from nodes * time_limit_s.
 */
export function formatJobChargeCost(
  charge: JobCharge,
  exclusive: boolean,
  coresClaimed: number | null,
): string | undefined {
  if (charge.unit === 'core-hours' && charge.amount != null) {
    return formatHoursUnit(charge.amount, 'core-hours');
  }
  if (charge.unit === 'node-hours' && (charge.amount != null || charge.node_hours != null)) {
    const hours = formatHoursUnit(charge.amount ?? charge.node_hours!, 'node-hours');
    if (!exclusive && charge.billing === 'per_node' && coresClaimed != null) {
      return t`${ph({ hours })}; site bills per node`;
    }
    return hours;
  }
  if (charge.amount != null && charge.unit) {
    return `${formatHoursNumber(charge.amount)} ${charge.unit}`;
  }
  if (charge.node_hours != null) {
    return formatHoursUnit(charge.node_hours, 'node-hours');
  }
  return undefined;
}

/**
 * Format relay's structured job shape and cost in the active locale:
 * - Exclusive jobs: "1 whole node (0.5 node-hours)"
 * - Shared jobs: "1 of 20 cores (0.5 core-hours)"
 * Returns undefined when relay did not send a structured `charge` object.
 */
export function formatJobCharge(job: JobSnapshot): string | undefined {
  const charge = job.charge;
  if (!charge) return undefined;

  const nodes = charge.nodes != null && charge.nodes > 0 ? charge.nodes : (job.nodes ?? null);
  const exclusive = charge.exclusive ?? job.exclusive ?? false;
  const coresClaimed = charge.cores_claimed ?? job.cores ?? null;
  const coresPerNode = charge.cores_per_node ?? null;

  let where: string | undefined;
  if (exclusive && nodes != null && nodes > 0) {
    where = plural(nodes, {
      one: '# whole node',
      other: '# whole nodes',
    });
  } else if (!exclusive && coresClaimed != null && coresClaimed > 0) {
    if (coresPerNode != null && coresPerNode > 0 && nodes != null && nodes > 0) {
      const claimed = formatInteger(coresClaimed);
      const total = formatInteger(nodes * coresPerNode);
      if (nodes > 1) {
        const nodesLabel = plural(nodes, { one: '# node', other: '# nodes' });
        where = t`${ph({ claimed })} of ${ph({ total })} cores across ${ph({ nodes: nodesLabel })}`;
      } else {
        where = t`${ph({ claimed })} of ${ph({ total })} cores`;
      }
    } else {
      const coresLabel = plural(coresClaimed, { one: '# core', other: '# cores' });
      if (nodes != null && nodes > 1) {
        const nodesLabel = plural(nodes, { one: '# node', other: '# nodes' });
        where = t`${ph({ cores: coresLabel })} on ${ph({ nodes: nodesLabel })}`;
      } else {
        where = coresLabel;
      }
    }
  } else if (nodes != null && nodes > 0) {
    where = plural(nodes, { one: '# node', other: '# nodes' });
  }

  const cost = formatJobChargeCost(charge, exclusive, coresClaimed);
  if (where && cost) {
    return t`${ph({ where })} (${ph({ cost })})`;
  }
  return where ?? cost;
}

/** Header-row Nodes fact value (e.g. "1" or "1 (exclusive)"). */
export function jobNodesFact(job: JobSnapshot): string | undefined {
  const componentNodes = job.components.reduce((sum, component) => sum + (component.nodes ?? 0), 0);
  const nodes =
    job.nodes ??
    (job.charge?.nodes != null && job.charge.nodes > 0 ? job.charge.nodes : null) ??
    (componentNodes > 0 ? componentNodes : null);
  if (nodes == null || nodes <= 0) return undefined;
  const exclusive = job.exclusive ?? job.charge?.exclusive ?? false;
  const formatted = formatInteger(nodes);
  return exclusive ? t`${ph({ count: formatted })} (exclusive)` : formatted;
}

/** Header-row Cores fact value (e.g. "1 of 20", "1", "20", or "20 (40 threads)" on an exclusive node). */
export function jobCoresFact(job: JobSnapshot): string | undefined {
  const nodes =
    job.nodes ?? (job.charge?.nodes != null && job.charge.nodes > 0 ? job.charge.nodes : null);
  const exclusive = job.exclusive ?? job.charge?.exclusive ?? false;
  const coresClaimed = job.cores ?? job.charge?.cores_claimed ?? null;
  const coresPerNode = job.charge?.cores_per_node ?? null;
  const threadsPerNode = job.charge?.threads_per_node ?? null;

  if (!exclusive && coresClaimed != null && coresClaimed > 0) {
    if (coresPerNode != null && coresPerNode > 0 && nodes != null && nodes > 0) {
      const claimed = formatInteger(coresClaimed);
      const total = formatInteger(nodes * coresPerNode);
      return t`${ph({ claimed })} of ${ph({ total })}`;
    }
    return formatInteger(coresClaimed);
  }
  if (exclusive && coresPerNode != null && coresPerNode > 0 && nodes != null && nodes > 0) {
    const totalCores = nodes * coresPerNode;
    const formattedCores = formatInteger(totalCores);
    if (threadsPerNode != null && threadsPerNode > coresPerNode) {
      const totalThreads = nodes * threadsPerNode;
      const threads = plural(totalThreads, {
        one: '# thread',
        other: '# threads',
      });
      return t`${ph({ cores: formattedCores })} (${ph({ threads })})`;
    }
    return formattedCores;
  }
  return undefined;
}
