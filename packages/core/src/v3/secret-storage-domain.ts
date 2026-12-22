import { z } from 'zod';

export const secretBackendKindSchema = z.enum([
  'os_keyring',
  'encrypted_file',
  'owner_file',
  'memory',
  'environment',
  'external_cli',
  'policy_blocked',
]);

export type SecretBackendKind = z.infer<typeof secretBackendKindSchema>;

export const secretStorageModeSchema = z.enum([
  'os_preferred',
  'encrypted_or_os',
  'os_required',
]);

export type SecretStorageMode = z.infer<typeof secretStorageModeSchema>;

export const revocationStatusSchema = z.enum([
  'revoked',
  'local_purged_public_client',
  'network_failed_local_purged',
]);

export type RevocationStatus = z.infer<typeof revocationStatusSchema>;

export const credentialSwarmStateSchema = z.enum([
  'copied_forever',
  'copied_until',
  'renews_itself',
  'renews_until',
  'session_per_machine',
  'needs_home',
  'off',
]);

export type CredentialSwarmState = z.infer<typeof credentialSwarmStateSchema>;

export const swarmOffReasonCodeSchema = z.enum([
  'claude_terms',
  'host_cloud_signin',
  'github_app_rotation',
  'local_only',
  'policy_disabled',
  'user_disabled',
  'not_signed_in',
  'custom',
]);

export type SwarmOffReasonCode = z.infer<typeof swarmOffReasonCodeSchema>;

export const credentialSwarmInfoSchema = z
  .object({
    provider_id: z.string().optional(),
    provider_title: z.string().optional(),
    state: credentialSwarmStateSchema,
    until: z.string().nullish().default(null),
    duration_seconds: z.number().int().nonnegative().nullish().default(null),
    duration_label: z.string().nullish().default(null),
    reason_code: swarmOffReasonCodeSchema.nullish().default(null),
    reason: z.string().default(''),
    enabled: z.boolean().default(false),
    can_toggle: z.boolean().default(false),
    upkeep: z.enum(['nothing', 'itself', 'source']).nullish().default(null),
  })
  .passthrough();

export type CredentialSwarmInfo = z.infer<typeof credentialSwarmInfoSchema>;

export const credentialLocationInfoSchema = z.object({
  backend: secretBackendKindSchema,
  store_label: z.string(),
  scope: z.string().default(''),
  locked: z.boolean().default(false),
  policy_locked: z.boolean().default(false),
  detail: z.string().default(''),
  swarm: credentialSwarmInfoSchema.nullish().transform((value) => value ?? undefined),
});

export type CredentialLocationInfo = z.infer<typeof credentialLocationInfoSchema>;

export const optionalCredentialLocationSchema = credentialLocationInfoSchema
  .nullish()
  .transform((value) => value ?? undefined);

export const secretStorePostureSchema = z.object({
  active_backend: secretBackendKindSchema,
  store_label: z.string(),
  locked: z.boolean().default(false),
  policy_mode: secretStorageModeSchema.default('os_preferred'),
  policy_locked: z.boolean().default(false),
  host_reason: z.string().default(''),
  home_scope: z.string().default(''),
  host_platform: z.string().optional(),
  os_store_label: z.string().optional(),
  can_set_up_encrypted_vault: z.boolean().default(false),
});

export type SecretStorePosture = z.infer<typeof secretStorePostureSchema>;

export const revocationOutcomeSchema = z.object({
  provider: z.string(),
  status: revocationStatusSchema,
  local_purged: z.boolean().default(true),
  tokens_revoked: z.number().int().nonnegative().default(0),
  manage_url: z.string().nullable().default(null),
  detail: z.string().default(''),
});

export type RevocationOutcome = z.infer<typeof revocationOutcomeSchema>;

export const secretMigrationResultSchema = z
  .object({
    status: z.string(),
    backend: secretBackendKindSchema.optional(),
    home_scope: z.string().default(''),
    migrated_counts: z.record(z.string(), z.number().int().nonnegative()).default({}),
    total_migrated: z.number().int().nonnegative().default(0),
    removed_files: z.array(z.string()).default([]),
    rewritten_files: z.array(z.string()).default([]),
    reason: z.string().optional(),
    posture: secretStorePostureSchema.optional(),
  })
  .passthrough();

export type SecretMigrationResult = z.infer<typeof secretMigrationResultSchema>;

/** Safely parse a credential_location object carried in an untyped bag (e.g. relay details). */
export function extractCredentialLocation(value: unknown): CredentialLocationInfo | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const parsed = credentialLocationInfoSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
}
