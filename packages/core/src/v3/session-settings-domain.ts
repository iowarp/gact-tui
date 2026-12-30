import { z } from 'zod';

/** Where an effective value comes from: this conversation, the service, or an operator's lock. */
export const sessionSettingSchema = z.object({
  value: z.unknown(),
  source: z.string(),
  /** Why an operator locked it (`source: "managed"`). */
  reason: z.string().optional(),
});
export type SessionSetting = z.infer<typeof sessionSettingSchema>;

/**
 * `GET` and `PATCH /v1/sessions/{sid}/settings`. `settings` holds every key's effective
 * value; `own` only what the conversation itself sets, which for a mapping (tools,
 * sampling) is only some of the effective entries. Both belong to the root conversation
 * of the tree. A service may send keys this client does not know.
 */
export const sessionSettingsSchema = z.object({
  session_id: z.string(),
  root_session_id: z.string(),
  settings: z.record(z.string(), sessionSettingSchema),
  own: z.record(z.string(), z.unknown()).default({}),
  /** Keys that cannot change while a turn runs. */
  fixed_while_running: z.array(z.string()).default([]),
});
export type SessionSettings = z.infer<typeof sessionSettingsSchema>;

/** `GET /v1/session-settings`: what a conversation that sets nothing itself would have. */
export const newSessionSettingsSchema = sessionSettingsSchema.pick({ settings: true });
export type NewSessionSettings = z.infer<typeof newSessionSettingsSchema>;

/** `trust.unattended`: what answers a question of trust in a plugin when nobody is asked. */
export const unattendedTrustSchema = z.enum(['accept', 'refuse', 'ask']);
export type UnattendedTrust = z.infer<typeof unattendedTrustSchema>;

/** A named key is replaced whole; `null` gives it back to the service. */
export type SessionSettingsPatch = Record<string, unknown>;

export const sessionModelChoiceSchema = z.object({
  provider_id: z.string(),
  model_id: z.string(),
});
export type SessionModelChoice = z.infer<typeof sessionModelChoiceSchema>;
