import { ph, plural, t } from '@lingui/core/macro';
import type { JobCharge, JobSnapshot } from './job-snapshot';
import { formatLocale } from '@clio/view-kit/react/locale-format';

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

function positiveInt(value: number | null | undefined): number | null {
  return value != null && value > 0 ? value : null;
}

function consistentPositiveInt(
  values: ReadonlyArray<number | null>,
): { value: number | null; conflict: boolean } {
  let resolved: number | null = null;
  for (const value of values) {
    if (value == null) continue;
    if (resolved != null && resolved !== value) {
      return { value: null, conflict: true };
    }
    resolved = value;
  }
  return { value: resolved, conflict: false };
}

function resolvedNodeCount(job: JobSnapshot): number | null {
  const nodes = consistentPositiveInt([
    positiveInt(job.nodes),
    positiveInt(job.charge?.nodes),
  ]);
  return nodes.conflict ? null : nodes.value;
}

/**
 * Header-row Cores fact value for shared (non-exclusive) jobs (e.g. "1 of 20" or "4").
 * Returns undefined for exclusive whole-node reservations (shown separately as reserved
 * capacity) and when claimed cores are unknown.
 */
export function jobCoresFact(job: JobSnapshot): string | undefined {
  const exclusive = job.exclusive ?? job.charge?.exclusive ?? false;
  if (exclusive) return undefined;

  const nodes = resolvedNodeCount(job);
  const coresClaimed = job.cores ?? job.charge?.cores_claimed ?? null;
  const coresPerNode = job.charge?.cores_per_node ?? null;

  if (coresClaimed != null && coresClaimed > 0) {
    if (coresPerNode != null && coresPerNode > 0 && nodes != null && nodes > 0) {
      const claimed = formatInteger(coresClaimed);
      const total = formatInteger(nodes * coresPerNode);
      return t`${ph({ claimed })} of ${ph({ total })}`;
    }
    return formatInteger(coresClaimed);
  }
  return undefined;
}

/**
 * Header-row Reserved capacity fact value for exclusive whole-node allocations
 * (e.g. "20 cores (40 threads)" or "20 cores").
 * Returns undefined for shared jobs or when node capacity is unknown.
 */
export function jobReservedCapacityFact(job: JobSnapshot): string | undefined {
  const exclusive = job.exclusive ?? job.charge?.exclusive ?? false;
  if (!exclusive) return undefined;

  const nodes = resolvedNodeCount(job);
  const coresPerNode = job.charge?.cores_per_node ?? null;
  const threadsPerNode = job.charge?.threads_per_node ?? null;

  if (coresPerNode != null && coresPerNode > 0 && nodes != null && nodes > 0) {
    const totalCores = nodes * coresPerNode;
    const cores = plural(totalCores, {
      one: '# core',
      other: '# cores',
    });
    if (threadsPerNode != null && threadsPerNode > coresPerNode) {
      const totalThreads = nodes * threadsPerNode;
      const threads = plural(totalThreads, {
        one: '# thread',
        other: '# threads',
      });
      return t`${ph({ cores })} (${ph({ threads })})`;
    }
    return cores;
  }
  return undefined;
}

/**
 * Header-row Requested workload fact value for uniform single-step jobs when actual
 * process or per-process physical core counts are present and mutually consistent
 * across job, charge, single-step, and single-component facts (e.g. "1 process" or
 * "1 process, 1 core per process").
 *
 * Relay's `Charge.threads_per_rank` carries `JobResources.cpu_cores_per_process`
 * (requested whole physical CPU cores per process, not measured utilization, Slurm
 * CPUs, or node hardware threads). Never invents omitted counts, flattens
 * multi-step/heterogeneous pipelines, or picks one side of a conflicting count.
 */
export function jobRequestedWorkloadFact(job: JobSnapshot): string | undefined {
  const chargeSteps = job.charge?.steps ?? [];
  if (job.components.length > 1 || chargeSteps.length > 1) return undefined;

  const singleStep = chargeSteps.length === 1 ? chargeSteps[0] : null;
  const singleComponent = job.components.length === 1 ? job.components[0] : null;

  const jobNodes = consistentPositiveInt([
    positiveInt(job.nodes),
    positiveInt(job.charge?.nodes),
  ]);
  if (jobNodes.conflict) return undefined;

  const stepNodes = consistentPositiveInt([
    positiveInt(singleStep?.nodes),
    positiveInt(singleComponent?.nodes),
  ]);
  if (stepNodes.conflict) return undefined;

  // A step may legitimately run on a subset of the job's nodes, but never more.
  if (jobNodes.value != null && stepNodes.value != null && stepNodes.value > jobNodes.value) {
    return undefined;
  }

  const ranks = consistentPositiveInt([
    positiveInt(job.charge?.ranks),
    positiveInt(singleStep?.ranks),
    positiveInt(singleComponent?.ranks),
  ]);
  if (ranks.conflict) return undefined;

  const ranksPerNode = consistentPositiveInt([
    positiveInt(job.charge?.ranks_per_node),
    positiveInt(singleStep?.ranks_per_node),
  ]);
  if (ranksPerNode.conflict) return undefined;

  const processes = ranks.value;
  const processesPerNode = ranksPerNode.value;
  const effectiveNodes = stepNodes.value ?? jobNodes.value;

  // ranks_per_node * nodes can exceed ranks (ceil division or explicit placement),
  // but per-node processes cannot exceed total processes, and total processes
  // cannot exceed processesPerNode * effectiveNodes.
  if (processes != null && processesPerNode != null) {
    if (processesPerNode > processes) return undefined;
    if (effectiveNodes != null && processes > processesPerNode * effectiveNodes) {
      return undefined;
    }
  }

  const coresPerProcess = positiveInt(job.charge?.threads_per_rank);

  let processesLabel: string | undefined;
  if (processes != null) {
    processesLabel = plural(processes, {
      one: '# process',
      other: '# processes',
    });
  } else if (processesPerNode != null) {
    processesLabel = plural(processesPerNode, {
      one: '# process per node',
      other: '# processes per node',
    });
  }

  const coresPerProcessLabel =
    coresPerProcess != null
      ? plural(coresPerProcess, {
          one: '# core per process',
          other: '# cores per process',
        })
      : undefined;

  if (processesLabel && coresPerProcessLabel) {
    return t`${ph({ processes: processesLabel })}, ${ph({ coresPerProcess: coresPerProcessLabel })}`;
  }
  return processesLabel ?? coresPerProcessLabel;
}
