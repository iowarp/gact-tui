import { z } from 'zod';
import {
  credentialLocationInfoSchema,
  credentialSwarmInfoSchema,
  secretStorePostureSchema,
} from './secret-storage-domain.js';

export const upkeepSchema = z.enum(['nothing', 'itself', 'source']);
export type Upkeep = z.infer<typeof upkeepSchema>;

export const askModeSchema = z.enum(['every_launch', 'once_per_site', 'never']);
export type AskMode = z.infer<typeof askModeSchema>;

export const delegationStateSchema = z.enum([
  'working',
  'needs_home',
  'needs_site_signin',
  'needs_provider_signin',
  'taking_back',
  'ended',
]);
export type DelegationState = z.infer<typeof delegationStateSchema>;

export const delegationProbeSchema = z.enum(['ok', 'rejected', 'unreachable', 'skipped']);
export type DelegationProbe = z.infer<typeof delegationProbeSchema>;

export const vaultIdentitySchema = z
  .object({
    id: z.string(),
    label: z.string().default(''),
    role: z.enum(['home', 'site']).optional(),
  })
  .passthrough();
export type VaultIdentity = z.infer<typeof vaultIdentitySchema>;

export const delegationProviderSummarySchema = z
  .object({
    provider: z.string(),
    provider_title: z.string().default(''),
    credential_id: z.string().default(''),
    account: z.string().default(''),
    upkeep: upkeepSchema.default('nothing'),
    expires_at: z.string().nullish().default(null),
    minted_provider_ref: z.string().nullish().default(null),
    probe: delegationProbeSchema.nullish().default(null),
  })
  .passthrough();
export type DelegationProviderSummary = z.infer<typeof delegationProviderSummarySchema>;

export const delegationSchema = z
  .object({
    id: z.string(),
    from_vault: vaultIdentitySchema,
    site_id: z.string(),
    site_label: z.string().default(''),
    providers: z.array(delegationProviderSummarySchema).default([]),
    lease_until: z.string().nullish().default(null),
    until_recalled: z.boolean().default(false),
    state: delegationStateSchema.default('working'),
    needs_home_by: z.string().nullish().default(null),
    attention_provider: z.string().nullish().default(null),
    last_error_code: z.string().nullish().default(null),
    last_error: z.string().default(''),
    created_at: z.string().default(''),
    updated_at: z.string().default(''),
    ended_at: z.string().nullish().default(null),
  })
  .passthrough();
export type Delegation = z.infer<typeof delegationSchema>;

export const delegationItemPlanSchema = z
  .object({
    provider: z.string(),
    provider_title: z.string().default(''),
    credential_id: z.string().default(''),
    account: z.string().default(''),
    kind: z.string().default(''),
    mode: z.enum(['copy', 'mint']).default('copy'),
    upkeep: upkeepSchema.default('nothing'),
    reused_existing: z.boolean().default(false),
    expires_at: z.string().nullish().default(null),
    renew_until: z.string().nullish().default(null),
    duration_seconds: z.number().int().nonnegative().nullish().default(null),
    swarm: credentialSwarmInfoSchema,
    reason: z.string().optional(),
    lease_until: z.string().nullish().default(null),
    warning: z.string().nullish().default(null),
  })
  .passthrough();
export type DelegationItemPlan = z.infer<typeof delegationItemPlanSchema>;

export const excludedProviderPlanSchema = z
  .object({
    provider: z.string(),
    provider_title: z.string().default(''),
    reason_code: z.string().default('custom'),
    reason: z.string().default(''),
    swarm: credentialSwarmInfoSchema.nullish().default(null),
  })
  .passthrough();
export type ExcludedProviderPlan = z.infer<typeof excludedProviderPlanSchema>;

export const siteTargetStatusSchema = z
  .object({
    site_id: z.string(),
    site_label: z.string().default(''),
    supported: z.boolean().default(true),
    store_kind: z.enum(['owner_file', 'os_keyring']).nullish().default(null),
    vault_dir: z.string().nullish().default(null),
    problem_code: z.string().nullish().default(null),
    problem: z.string().default(''),
  })
  .passthrough();
export type SiteTargetStatus = z.infer<typeof siteTargetStatusSchema>;

export const delegationPlanSchema = z
  .object({
    plan_id: z.string().default(''),
    items: z.array(delegationItemPlanSchema).default([]),
    excluded: z.array(excludedProviderPlanSchema).default([]),
    sites: z.array(siteTargetStatusSchema).default([]),
    lease_until: z.string().nullish().default(null),
    until_recalled: z.boolean().default(false),
    max_lease_until: z.string().nullish().default(null),
    lease_shortened_by_policy: z.boolean().default(false),
    requires_approval: z.boolean().default(true),
    ask_mode: askModeSchema.default('every_launch'),
    suggested_ask_mode: askModeSchema.nullish().default(null),
  })
  .passthrough();
export type DelegationPlan = z.infer<typeof delegationPlanSchema>;

export const pendingDelegationPromptSchema = z
  .object({
    request_id: z.string(),
    created_at: z.string().default(''),
    plan: delegationPlanSchema,
    session_id: z.string().nullish().default(null),
    run_label: z.string().default(''),
  })
  .passthrough();
export type PendingDelegationPrompt = z.infer<typeof pendingDelegationPromptSchema>;

export const recallResultSchema = z
  .object({
    delegation_id: z.string(),
    site_id: z.string(),
    site_reached: z.boolean(),
    entries_released: z.number().int().nonnegative().default(0),
    minted_deleted: z.number().int().nonnegative().default(0),
    sessions_revoked: z.number().int().nonnegative().default(0),
    copied_still_valid: z.array(z.string()).default([]),
    manage_urls: z.record(z.string(), z.string()).default({}),
    detail: z.string().default(''),
  })
  .passthrough();
export type RecallResult = z.infer<typeof recallResultSchema>;

export const authDelegationPolicySchema = z
  .object({
    allow_remote_grant_forwarding: z.boolean().default(true),
    max_remote_grant_ttl_s: z.number().int().positive().nullish().default(null),
    policy_locked: z.boolean().default(false),
  })
  .passthrough();
export type AuthDelegationPolicy = z.infer<typeof authDelegationPolicySchema>;

export const authCredentialInfoSchema = z
  .object({
    id: z.string(),
    provider: z.string(),
    provider_title: z.string().default(''),
    account: z.string().default(''),
    kind: z.string().default(''),
    resource: z.string().nullish().default(null),
    origin: z.record(z.string(), z.unknown()).optional(),
    upkeep: upkeepSchema.default('nothing'),
    expires_at: z.string().nullish().default(null),
    renew_until: z.string().nullish().default(null),
    lease_until: z.string().nullish().default(null),
    leased_from: z.string().nullish().default(null),
    rejected_at: z.string().nullish().default(null),
    updated_at: z.string().default(''),
    location: credentialLocationInfoSchema.nullish().default(null),
  })
  .passthrough();
export type AuthCredentialInfo = z.infer<typeof authCredentialInfoSchema>;

export const authCatalogProviderRowSchema = z
  .object({
    id: z.string(),
    title: z.string().default(''),
    category: z.string().default(''),
    signed_in: z.boolean().default(false),
    default_swarm: z.string().default(''),
    swarm: credentialSwarmInfoSchema.nullish().default(null),
    catalog_swarm: credentialSwarmInfoSchema.nullish().default(null),
  })
  .passthrough();
export type AuthCatalogProviderRow = z.infer<typeof authCatalogProviderRowSchema>;

export const authCredentialsResponseSchema = z
  .object({
    credentials: z.array(authCredentialInfoSchema).default([]),
    providers: z.array(authCatalogProviderRowSchema).default([]),
    posture: secretStorePostureSchema.optional(),
    ask_mode: askModeSchema.default('every_launch'),
    site_ask_modes: z.record(z.string(), askModeSchema).default({}),
    approved_sites: z.record(z.string(), z.array(z.string())).default({}),
    policy: authDelegationPolicySchema.default({
      allow_remote_grant_forwarding: true,
      max_remote_grant_ttl_s: null,
      policy_locked: false,
    }),
  })
  .passthrough();
export type AuthCredentialsResponse = z.infer<typeof authCredentialsResponseSchema>;

export const delegationSiteRowSchema = z
  .object({
    id: z.string(),
    label: z.string().default(''),
    host: z.string().default(''),
    active_delegations: z.number().int().nonnegative().default(0),
    status: siteTargetStatusSchema.nullish().default(null),
    reachable: z.boolean().optional(),
    error: z.string().optional(),
  })
  .passthrough();
export type DelegationSiteRow = z.infer<typeof delegationSiteRowSchema>;

export const listAuthDelegationsResponseSchema = z
  .object({
    delegations: z.array(delegationSchema).default([]),
    sites: z
      .array(
        z
          .object({
            id: z.string(),
            label: z.string().optional(),
            host: z.string().optional(),
          })
          .passthrough(),
      )
      .default([]),
  })
  .passthrough();
export type ListAuthDelegationsResponse = z.infer<typeof listAuthDelegationsResponseSchema>;

export const listDelegationSitesResponseSchema = z
  .object({
    sites: z.array(delegationSiteRowSchema).default([]),
  })
  .passthrough();
export type ListDelegationSitesResponse = z.infer<typeof listDelegationSitesResponseSchema>;

export const listPendingDelegationsResponseSchema = z
  .object({
    pending: z.array(pendingDelegationPromptSchema).default([]),
  })
  .passthrough();
export type ListPendingDelegationsResponse = z.infer<typeof listPendingDelegationsResponseSchema>;

export const createAuthDelegationResponseSchema = z
  .object({
    delegations: z.array(delegationSchema).default([]),
    applied: z.array(z.record(z.string(), z.unknown())).default([]),
    plan: delegationPlanSchema.optional(),
  })
  .passthrough();
export type CreateAuthDelegationResponse = z.infer<typeof createAuthDelegationResponseSchema>;

export const approveAuthDelegationResponseSchema = z
  .object({
    request_id: z.string().nullish().default(null),
    approved: z.boolean().default(true),
    delegations: z.array(delegationSchema).default([]),
    plan: delegationPlanSchema.optional(),
  })
  .passthrough();
export type ApproveAuthDelegationResponse = z.infer<typeof approveAuthDelegationResponseSchema>;

export const declinePendingDelegationResponseSchema = z
  .object({
    request_id: z.string(),
    declined: z.boolean().default(true),
  })
  .passthrough();
export type DeclinePendingDelegationResponse = z.infer<
  typeof declinePendingDelegationResponseSchema
>;

export const recallAuthDelegationResponseSchema = z
  .object({
    delegation: delegationSchema.nullish().default(null),
    recall: recallResultSchema,
    removed_on_site: z.boolean(),
    pending_recall: z.boolean(),
  })
  .passthrough();
export type RecallAuthDelegationResponse = z.infer<typeof recallAuthDelegationResponseSchema>;

export const setProviderSwarmResponseSchema = z
  .object({
    provider: z.string(),
    mode: z.enum(['on', 'off', 'auto']),
    swarm: credentialSwarmInfoSchema.nullish().default(null),
  })
  .passthrough();
export type SetProviderSwarmResponse = z.infer<typeof setProviderSwarmResponseSchema>;

export interface ListAuthDelegationsOptions {
  site?: string;
  provider?: string;
  include_recalled?: boolean;
}

export interface PlanAuthDelegationRequest {
  site: string;
  providers: string[];
  duration_seconds?: number;
  duration?: string | null;
  until_recalled?: boolean;
  upkeep_overrides?: Record<string, string> | null;
  remember_for_site?: boolean;
}

export type CreateAuthDelegationRequest = PlanAuthDelegationRequest;

export interface ApproveAuthDelegationRequest {
  request_id?: string | null;
  pending_id?: string | null;
  site?: string | null;
  providers?: string[] | null;
  duration_seconds?: number | null;
  duration?: string | null;
  until_recalled?: boolean | null;
  upkeep_overrides?: Record<string, string> | null;
  remember_for_site?: boolean;
  ask_mode?: AskMode | null;
  ask_scope?: 'site' | 'global';
}

export interface SetProviderSwarmRequest {
  enabled?: boolean;
  swarm?: 'on' | 'off' | 'auto';
}
