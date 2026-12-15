import { z } from 'zod';
import { optionalWireString } from './schema-utils.js';
import { optionalCredentialLocationSchema } from './secret-storage-domain.js';

export const providerDefinitionSchema = z.object({
  id: z.string(),
  name: z.string(),
  auth_methods: z.array(z.string()).default([]),
  is_authenticated: z.boolean().default(false),
  default_model: optionalWireString(),
  api_base: optionalWireString(),
  description: optionalWireString(),
  credential_location: optionalCredentialLocationSchema,
  metadata: z.record(z.string(), z.unknown()).default({}),
});

export const providerModelSchema = z.object({
  id: z.string(),
  availability: z.enum(['available', 'candidate']).optional(),
  name: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  label: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  description: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  context_window: z
    .number()
    .int()
    .positive()
    .nullish()
    .transform((value) => value ?? undefined),
  output_limit: z
    .number()
    .int()
    .positive()
    .nullish()
    .transform((value) => value ?? undefined),
  context_source: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
});

export const languageModelPresetSchema = z.object({
  id: z.string(),
  provider_id: z.string().optional().default(''),
  label: z.string(),
  provider: z.string(),
  litellm_prefix: z.string().optional().default(''),
  api_base: optionalWireString(),
  suggested_model: optionalWireString(),
  requires_api_key: z.boolean().default(false),
  auth_method: optionalWireString(),
  auth_label: optionalWireString(),
  is_authenticated: z.boolean().default(false),
  description: optionalWireString(),
  status: optionalWireString(),
  status_message: optionalWireString(),
  supports_live_catalog: z.boolean().default(false),
  supports_vision: z.boolean().default(false),
  configuration_fields: z
    .array(
      z.object({
        id: z.string(),
        label: z.string(),
        description: optionalWireString(),
        placeholder: optionalWireString(),
        required: z.boolean().default(false),
        // A closed choice (e.g. "off"/"on"); empty means free text.
        options: z.array(z.string()).default([]),
      }),
    )
    .default([]),
  supports_runtime_sizing: z.boolean().default(false),
  managed_service_id: optionalWireString(),
  supports_logout: z.boolean().default(false),
  credential_location: optionalCredentialLocationSchema,
});

export const languageModelConfigurationSchema = z.object({
  configured: z.boolean(),
  provider_id: z.string().optional().default(''),
  provider: z.string(),
  api_base: z.string(),
  model: z.string(),
  temperature: z
    .number()
    .nullish()
    .transform((value) => value ?? undefined),
  max_tokens: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .transform((value) => (value === 0 ? undefined : value)),
  // The rest of the saved response settings; absent (or 0 for a size) = unset.
  // A value the bound model does not accept is still reported: saved, never sent.
  top_p: z
    .number()
    .nullish()
    .transform((value) => value ?? undefined),
  top_k: z
    .number()
    .nullish()
    .transform((value) => value ?? undefined),
  min_p: z
    .number()
    .nullish()
    .transform((value) => value ?? undefined),
  presence_penalty: z
    .number()
    .nullish()
    .transform((value) => value ?? undefined),
  frequency_penalty: z
    .number()
    .nullish()
    .transform((value) => value ?? undefined),
  repetition_penalty: z
    .number()
    .nullish()
    .transform((value) => value ?? undefined),
  seed: z
    .number()
    .nullish()
    .transform((value) => value ?? undefined),
  context_length: z
    .number()
    .nullish()
    .transform((value) => (value ? value : undefined)),
  parallel: z
    .number()
    .nullish()
    .transform((value) => (value ? value : undefined)),
  thinking_level: z
    .string()
    .nullish()
    .transform((value) => value ?? undefined),
  // "user" only when a person set thinking_level; otherwise it is a default.
  thinking_level_source: optionalWireString(),
  thinking_effective: optionalWireString(),
  state: optionalWireString(),
  status_message: optionalWireString(),
  error: optionalWireString(),
  provider_options: z.record(z.string(), z.string()).default({}),
  presets: z.array(languageModelPresetSchema).default([]),
});
