import { z } from 'zod';
import {
  infrastructureOperationSchema,
  type InfrastructureOperation,
} from './infrastructure-contract.js';
import { SearchSettingsRepository } from './search-settings-repository.js';
import { TransportError } from './transport.js';

/**
 * What CLIO's own runtime has installed: the Python packages in its managed
 * environment, the npm packages beside its Node.js, and the browser its tools
 * drive. The service reads the real state from uv, npm and the browser folder
 * and keeps only who installed each item and when (`/v1/runtime/packages`).
 */
export const runtimeEcosystemSchema = z.enum(['python', 'npm', 'browser']);

export type RuntimeEcosystem = z.infer<typeof runtimeEcosystemSchema>;

const optionalString = z
  .string()
  .nullish()
  .transform((value) => value ?? undefined);
const optionalNumber = z
  .number()
  .nullish()
  .transform((value) => value ?? undefined);

/** Who put a package there: shipped with CLIO, the agent during a turn, or the person. */
export const runtimePackageActorSchema = z.object({
  kind: z.union([z.enum(['default', 'agent', 'person']), z.string()]),
  session_id: optionalString,
  turn_id: optionalString,
  session_title: optionalString,
});

export type RuntimePackageActor = z.infer<typeof runtimePackageActorSchema>;

export const runtimeEcosystemStateSchema = z.object({
  // An unknown ecosystem from a newer service still lists, under its own name.
  id: z.union([runtimeEcosystemSchema, z.string()]),
  state: z.union([z.enum(['ready', 'preparing', 'failed', 'missing', 'needs_repair']), z.string()]),
  // Why the state holds, e.g. managed_packages_python_missing; the same reason health reports.
  reason: optionalString,
  location: z.string().default(''),
  tool_version: optionalString,
  size_bytes: optionalNumber,
  error: optionalString,
});

export type RuntimeEcosystemState = z.infer<typeof runtimeEcosystemStateSchema>;

export const runtimePackageSchema = z.object({
  id: z.string(),
  ecosystem: z.union([runtimeEcosystemSchema, z.string()]),
  // The normalized name history and actions use; display_name is the name as published.
  name: z.string(),
  display_name: optionalString,
  version: optionalString,
  state: z.union([z.enum(['installed', 'missing']), z.string()]).default('installed'),
  size_bytes: optionalNumber,
  location: z
    .string()
    .nullish()
    .transform((value) => value ?? ''),
  origin: z.union([z.enum(['default', 'agent', 'person', 'unknown']), z.string()]),
  installed_at: optionalString,
  installed_by: runtimePackageActorSchema.nullish().transform((value) => value ?? undefined),
  // Who also asked for a package CLIO already ships; origin and installed_by stay default.
  requested_by: z
    .array(runtimePackageActorSchema)
    .nullish()
    .transform((value) => value ?? []),
  summary: optionalString,
  required_by: z.array(z.string()).default([]),
  impact: optionalString,
  // runtime_packages.impact.<ecosystem>.<slug>, .<ecosystem>.default or .required_by.
  impact_key: optionalString,
  removable: z.boolean().default(false),
  restorable: z.boolean().default(false),
});

export type RuntimePackage = z.infer<typeof runtimePackageSchema>;

export const runtimePackagesSchema = z.object({
  ecosystems: z.array(runtimeEcosystemStateSchema).default([]),
  packages: z.array(runtimePackageSchema).default([]),
  running: z.array(infrastructureOperationSchema).default([]),
});

export type RuntimePackages = z.infer<typeof runtimePackagesSchema>;

export const runtimePackageHistoryEntrySchema = z.object({
  id: z.string(),
  at: z.string(),
  action: z.union([z.enum(['install', 'uninstall', 'restore', 'update', 'repair']), z.string()]),
  ecosystem: z.string(),
  name: z.string(),
  version: optionalString,
  previous_version: optionalString,
  actor: runtimePackageActorSchema,
  outcome: z.union([z.enum(['succeeded', 'failed']), z.string()]),
  error: optionalString,
  operation_id: optionalString,
});

export type RuntimePackageHistoryEntry = z.infer<typeof runtimePackageHistoryEntrySchema>;

export const runtimePackageHistorySchema = z.object({
  entries: z.array(runtimePackageHistoryEntrySchema).default([]),
  next_before: optionalString,
});

export type RuntimePackageHistory = z.infer<typeof runtimePackageHistorySchema>;

export interface RuntimePackageInstallInput {
  ecosystem: RuntimeEcosystem;
  name: string;
  version?: string;
}

/** What removing an item stops, as the service states it before it removes a default. */
export interface RuntimePackageImpact {
  impact?: string;
  impact_key?: string;
  required_by: string[];
}

/** The service's refusal to remove a default or required item without confirmation. */
export function runtimePackageImpact(error: unknown): RuntimePackageImpact | undefined {
  if (!(error instanceof TransportError) || error.status !== 409) return undefined;
  const details = (error.details ?? {}) as Record<string, unknown>;
  const nested = (details.detail ?? details) as Record<string, unknown>;
  const code = error.code ?? nested.error;
  if (code !== 'runtime_package_impact') return undefined;
  return {
    impact: typeof nested.impact === 'string' ? nested.impact : undefined,
    impact_key: typeof nested.impact_key === 'string' ? nested.impact_key : undefined,
    required_by: Array.isArray(nested.required_by)
      ? nested.required_by.filter((item): item is string => typeof item === 'string')
      : [],
  };
}

function packagePath(ecosystem: string, name: string): string {
  return `/v1/runtime/packages/${encodeURIComponent(ecosystem)}/${encodeURIComponent(name)}`;
}

export class RuntimePackagesRepository extends SearchSettingsRepository {
  public runtimePackages(signal?: AbortSignal): Promise<RuntimePackages> {
    return this.transport.request({
      method: 'GET',
      path: '/v1/runtime/packages',
      decode: (value) => runtimePackagesSchema.parse(value),
      signal,
    });
  }

  public runtimePackageHistory(
    options: { limit?: number; before?: string } = {},
    signal?: AbortSignal,
  ): Promise<RuntimePackageHistory> {
    const query = new URLSearchParams({ limit: String(options.limit ?? 50) });
    if (options.before) query.set('before', options.before);
    return this.transport.request({
      method: 'GET',
      path: `/v1/runtime/packages/history?${query.toString()}`,
      decode: (value) => runtimePackageHistorySchema.parse(value),
      signal,
    });
  }

  public installRuntimePackage(
    input: RuntimePackageInstallInput,
    signal?: AbortSignal,
  ): Promise<InfrastructureOperation> {
    return this.transport.request({
      method: 'POST',
      path: '/v1/runtime/packages',
      body: input.version ? input : { ecosystem: input.ecosystem, name: input.name },
      decode: (value) => infrastructureOperationSchema.parse(value),
      signal,
    });
  }

  /**
   * Remove an item. Without `confirm` the service refuses a default or required
   * item with `runtime_package_impact` (read it with {@link runtimePackageImpact}).
   */
  public uninstallRuntimePackage(
    ecosystem: string,
    name: string,
    confirm = false,
    signal?: AbortSignal,
  ): Promise<InfrastructureOperation> {
    return this.transport.request({
      method: 'DELETE',
      path: `${packagePath(ecosystem, name)}${confirm ? '?confirm=true' : ''}`,
      decode: (value) => infrastructureOperationSchema.parse(value),
      signal,
    });
  }

  public restoreRuntimePackage(
    ecosystem: string,
    name: string,
    signal?: AbortSignal,
  ): Promise<InfrastructureOperation> {
    return this.transport.request({
      method: 'POST',
      path: `${packagePath(ecosystem, name)}/restore`,
      decode: (value) => infrastructureOperationSchema.parse(value),
      signal,
    });
  }

  /**
   * Rebuild an ecosystem with its defaults and the additions still on record. Health
   * names the same route as the managed_packages endpoint when Python needs repair.
   */
  public repairRuntimeEcosystem(
    ecosystem: string,
    signal?: AbortSignal,
  ): Promise<InfrastructureOperation> {
    return this.transport.request({
      method: 'POST',
      path: `/v1/runtime/packages/${encodeURIComponent(ecosystem)}/repair`,
      decode: (value) => infrastructureOperationSchema.parse(value),
      signal,
    });
  }

  /**
   * Start Office and the document tools' preparation again after it failed or stopped.
   * Health names this route as the managed_packages endpoint; progress then shows on
   * that row while it prepares.
   */
  public prepareManagedPackages(signal?: AbortSignal): Promise<ManagedPackagesPrepare> {
    return this.transport.request({
      method: 'POST',
      path: MANAGED_PACKAGES_PREPARE_PATH,
      decode: (value) => managedPackagesPrepareSchema.parse(value),
      signal,
    });
  }
}

export const MANAGED_PACKAGES_PREPARE_PATH = '/v1/runtime/managed-packages/prepare';

export const managedPackagesPrepareSchema = z.object({
  status: z.string().default('preparing'),
  reason: optionalString,
  already_running: z.boolean().default(false),
});

export type ManagedPackagesPrepare = z.infer<typeof managedPackagesPrepareSchema>;
