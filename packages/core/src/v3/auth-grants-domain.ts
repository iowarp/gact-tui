import { z } from 'zod';

export const issuerLocationSchema = z.enum([
  'in_process_local',
  'laptop_relay',
  'org_hub',
]);

export type IssuerLocation = z.infer<typeof issuerLocationSchema>;

export const providerAuthModeSchema = z.enum([
  'delegated_token',
  'gateway_proxy',
  'ephemeral_run_service',
  'personal_single_holder',
]);

export type ProviderAuthMode = z.infer<typeof providerAuthModeSchema>;

export const grantStatusSchema = z.enum([
  'pending',
  'active',
  'revoked',
  'expired',
]);

export type GrantStatus = z.infer<typeof grantStatusSchema>;

export const mintCoalescingSchema = z.enum(['none', 'per_grant_scope']);

export type MintCoalescing = z.infer<typeof mintCoalescingSchema>;

export const slotRangeSchema = z.object({
  start: z.number().int().nonnegative(),
  end: z.number().int().positive(),
});

export type SlotRange = z.infer<typeof slotRangeSchema>;

export const grantPermissionSchema = z.object({
  resource: z.string(),
  actions: z.array(z.string()).default([]),
});

export type GrantPermission = z.infer<typeof grantPermissionSchema>;

export const grantBudgetSchema = z
  .object({
    max_cost_micro_usd: z.number().int().nonnegative().nullable().optional(),
    max_tokens: z.number().int().nonnegative().nullable().optional(),
    max_requests: z.number().int().nonnegative().nullable().optional(),
  })
  .passthrough();

export type GrantBudget = z.infer<typeof grantBudgetSchema>;

export const grantLifetimeSchema = z.object({
  active_compute_cap_s: z.number().int().positive().nullable().optional(),
  calendar_expires_at: z.string(),
});

export type GrantLifetime = z.infer<typeof grantLifetimeSchema>;

export const providerAuthSpecSchema = z
  .object({
    provider_id: z.string(),
    display_name: z.string().default(''),
    mode: providerAuthModeSchema,
    allowed_issuer_locations: z.array(issuerLocationSchema).default([]),
    max_holders: z.number().int().positive().nullable().optional(),
    default_ttl_s: z.number().int().positive().default(3600),
    max_ttl_s: z.number().int().positive().default(86400),
    mint_coalescing: mintCoalescingSchema.default('per_grant_scope'),
    resource_prefixes: z.array(z.string()).default([]),
    secret_store_prefix: z.string().default(''),
    disallow_reason: z.string().nullable().optional(),
  })
  .passthrough();

export type ProviderAuthSpec = z.infer<typeof providerAuthSpecSchema>;

export const issuerErrorSchema = z
  .object({
    code: z.string(),
    message: z.string(),
    retryable: z.boolean().default(false),
    detail: z.record(z.string(), z.string()).default({}),
  })
  .passthrough();

export type IssuerError = z.infer<typeof issuerErrorSchema>;

export const grantSummarySchema = z
  .object({
    grant_id: z.string(),
    status: grantStatusSchema,
    accountable: z.string().default(''),
    approved_by: z.string().nullable().optional(),
    issuer_location: issuerLocationSchema,
    target_site: z.string().nullable().optional(),
    providers: z.array(z.string()).default([]),
    permissions: z.array(grantPermissionSchema).default([]),
    holder_slots: slotRangeSchema,
    budget: grantBudgetSchema.default({}),
    lifetime: grantLifetimeSchema,
    epoch: z.number().int().nonnegative().default(0),
    max_delegation_depth: z.number().int().nonnegative().default(0),
    issued_at: z.string(),
    revoked_at: z.string().nullable().optional(),
    revocation_reason: z.string().nullable().optional(),
    last_used_at: z.string().nullable().optional(),
    requests_used: z.number().int().nonnegative().default(0),
  })
  .passthrough();

export type GrantSummary = z.infer<typeof grantSummarySchema>;

export const authGrantsPolicySchema = z
  .object({
    allow_remote_grant_forwarding: z.boolean().default(true),
    allowed_issuer_locations: z
      .array(issuerLocationSchema)
      .default(['in_process_local', 'laptop_relay']),
    max_remote_grant_ttl_s: z.number().int().positive().nullable().optional(),
    policy_locked: z.boolean().default(false),
  })
  .passthrough();

export type AuthGrantsPolicy = z.infer<typeof authGrantsPolicySchema>;

export const authGrantsResponseSchema = z
  .object({
    issuer_id: z.string().default(''),
    issuer_public_key_b64: z.string().default(''),
    epoch: z.number().int().nonnegative().default(0),
    connected_sites: z.array(z.string()).default([]),
    policy: authGrantsPolicySchema.default({
      allow_remote_grant_forwarding: true,
      allowed_issuer_locations: ['in_process_local', 'laptop_relay'],
      policy_locked: false,
    }),
    grants: z.array(grantSummarySchema).default([]),
  })
  .passthrough();

export type AuthGrantsResponse = z.infer<typeof authGrantsResponseSchema>;

export interface ListAuthGrantsOptions {
  includeImplicit?: boolean;
  targetSite?: string;
  status?: GrantStatus;
}

export interface PlanAuthGrantRequest {
  target_site: string;
  providers: string[];
  holders?: number;
  calendar_horizon_s?: number;
  active_compute_cap_s?: number | null;
}

export const planAuthGrantResponseSchema = z
  .object({
    allowed: z.boolean(),
    issuer_location: issuerLocationSchema.nullable().optional(),
    target_site: z.string().nullable().optional(),
    providers: z.array(providerAuthSpecSchema).default([]),
    error: issuerErrorSchema.nullable().optional(),
  })
  .passthrough();

export type PlanAuthGrantResponse = z.infer<typeof planAuthGrantResponseSchema>;

export interface ApproveAuthGrantRequest {
  target_site: string;
  providers: string[];
  permissions: GrantPermission[];
  holder_slots?: SlotRange;
  budget?: GrantBudget;
  calendar_ttl_s?: number;
  active_compute_cap_s?: number | null;
  max_delegation_depth?: number;
}

export const approveAuthGrantResponseSchema = z
  .object({
    grant: z.record(z.string(), z.unknown()).optional(),
    issuer_location: issuerLocationSchema,
    summary: grantSummarySchema,
  })
  .passthrough();

export type ApproveAuthGrantResponse = z.infer<typeof approveAuthGrantResponseSchema>;

export interface RevokeAuthGrantRequest {
  reason?: string;
  revoke_upstream?: boolean;
}

export const revokeAuthGrantResponseSchema = z
  .object({
    grant_id: z.string(),
    revoked: z.boolean(),
    revoked_at: z.string().nullable().optional(),
    upstream_revoked: z.union([z.boolean(), z.number().int()]).nullable().optional(),
    detail: z.string().default(''),
    summary: grantSummarySchema.nullable().optional(),
    notified_sites: z.array(z.string()).default([]),
  })
  .passthrough();

export type RevokeAuthGrantResponse = z.infer<typeof revokeAuthGrantResponseSchema>;

export const grantRevokedEventSchema = z
  .object({
    kind: z.literal('grant_revoked').optional(),
    grant_id: z.string(),
    epoch: z.number().int().nonnegative().optional(),
    revoked_at: z.string().nullable().optional(),
    reason: z.string().nullable().optional(),
    target_site: z.string().nullable().optional(),
  })
  .passthrough();

export type GrantRevokedEvent = z.infer<typeof grantRevokedEventSchema>;

/**
 * Unwrap a `grant_revoked` event from either an `IssuerWireFrame` SSE push
 * (`{ frame_type: "push", push_kind: "grant_revoked", payload: { ... } }`)
 * or a direct `GrantRevokedPush` object.
 */
export function extractGrantRevokedEvent(raw: unknown): GrantRevokedEvent | null {
  if (!raw || typeof raw !== 'object') return null;
  const record = raw as {
    frame_type?: unknown;
    push_kind?: unknown;
    payload?: unknown;
  };
  if (
    record.payload &&
    typeof record.payload === 'object' &&
    (record.push_kind === 'grant_revoked' || record.frame_type === 'push')
  ) {
    const parsedPayload = grantRevokedEventSchema.safeParse(record.payload);
    if (parsedPayload.success) return parsedPayload.data;
  }
  const direct = grantRevokedEventSchema.safeParse(raw);
  return direct.success ? direct.data : null;
}
