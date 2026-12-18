import { z } from 'zod';
import { revocationOutcomeSchema } from './secret-storage-domain.js';

export const AUTH_SUBJECT_STATES = [
  'signed_out',
  'signing_in',
  'checking',
  'ready',
  'failed',
  'expired',
  'revoked',
] as const;

export type AuthSubjectState = (typeof AUTH_SUBJECT_STATES)[number];

export const SIGN_IN_METHODS = [
  'redirect_oauth',
  'paste_code',
  'device_code',
  'api_key',
  'credentials',
  'local',
  'none',
] as const;

export type SignInMethod = (typeof SIGN_IN_METHODS)[number];

export const authSubjectStateSchema = z.enum(AUTH_SUBJECT_STATES);
export const signInMethodSchema = z.enum(SIGN_IN_METHODS);

export const credentialFieldSpecSchema = z.object({
  name: z.string(),
  label: z.string(),
  secret: z.boolean().default(false),
  required: z.boolean().default(true),
  placeholder: z.string().default(''),
});

export type CredentialFieldSpec = z.infer<typeof credentialFieldSpecSchema>;

export const publicPendingFlowSchema = z.object({
  flow_id: z.string(),
  method: signInMethodSchema,
  authorization_url: z.string().default(''),
  user_code: z.string().default(''),
  verification_url: z.string().default(''),
  interval_s: z.number().default(5),
  automatic_callback: z.boolean().default(false),
  loopback_unavailable_reason: z.string().default(''),
  instructions: z.string().default(''),
  expires_at: z.string().default(''),
});

export type PublicPendingFlow = z.infer<typeof publicPendingFlowSchema>;

export const authSubjectSchema = z.object({
  subject_id: z.string(),
  kind: z.string(),
  provider_id: z.string(),
  label: z.string(),
  methods: z.array(signInMethodSchema).default([]),
  fields: z.array(credentialFieldSpecSchema).default([]),
  state: authSubjectStateSchema,
  configured: z.boolean().default(true),
  setup_requirement: z.string().default(''),
  account_name: z.string().default(''),
  error_message: z.string().default(''),
  pending_flow: publicPendingFlowSchema.nullable().default(null),
  expires_at: z.string().nullable().default(null),
  checked_at: z.string().nullable().default(null),
  credential_location: z.record(z.string(), z.unknown()).nullable().default(null),
  dependent_targets: z.array(z.string()).default([]),
  metadata: z.record(z.string(), z.unknown()).default({}),
  version: z.number().int().nonnegative().default(0),
});

export type AuthSubject = z.infer<typeof authSubjectSchema>;

export const authSubjectListSchema = z.object({
  subjects: z.array(authSubjectSchema),
});

export const authSignOutResponseSchema = z.object({
  subject: authSubjectSchema,
  revocation: z.array(revocationOutcomeSchema).default([]),
});

export type AuthSignOutResponse = z.infer<typeof authSignOutResponseSchema>;

export interface AuthStartInput {
  method?: SignInMethod;
  force?: boolean;
  desktop_redirect?: string;
  local_browser?: boolean;
  extra?: Record<string, unknown>;
}

export interface AuthCompleteInput {
  flow_id?: string;
  code?: string;
  callback_url?: string;
  paste?: string;
  api_key?: string;
  fields?: Record<string, string>;
  await_probe?: boolean;
}
