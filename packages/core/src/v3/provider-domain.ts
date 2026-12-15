import type { Provenance } from './domain.js';
import type { CredentialLocationInfo } from './secret-storage-domain.js';

export interface ProviderState {
  provider_id: string;
  models: Array<{ id: string; display_name: string }>;
  provenance: Provenance;
}

export interface ProviderDefinition {
  id: string;
  name: string;
  auth_methods: string[];
  is_authenticated: boolean;
  default_model?: string;
  api_base?: string;
  description?: string;
  credential_location?: CredentialLocationInfo;
  metadata: Record<string, unknown>;
}

export interface ProviderModel {
  id: string;
  availability?: 'available' | 'candidate';
  name?: string;
  label?: string;
  description?: string;
  context_window?: number;
  output_limit?: number;
  context_source?: string;
  /** CLI values that also select this model (e.g. claude_code's "sonnet"). */
  aliases?: string[];
}

export interface ProviderModelCatalog {
  provider_id: string;
  models: ProviderModel[];
  source?: string;
  default_model?: string;
  generated_at?: string;
  staleness?: Record<string, unknown>;
  error?: string;
}

export interface ProviderModelRefreshResult {
  provider: string;
  discovered: ProviderModel[];
  source: string;
  default_model: string;
  default_model_reason?: string;
  generated_at: string;
  added: string[];
  removed: string[];
  unchanged: string[];
  failed_reason?: string;
  rejected: Array<{ id?: string; reason?: string; [key: string]: string | undefined }>;
}

export interface ProviderHandshake {
  models: ProviderModel[];
  source: string;
  error?: string;
  connectivity: 'ok' | 'unreachable' | 'timeout' | 'skipped';
  auth: 'ok' | 'missing' | 'rejected' | 'not_required' | 'deferred';
  latency_ms?: number;
  generated_at: string;
}

export interface LanguageModelPreset {
  id: string;
  provider_id?: string;
  label: string;
  provider: string;
  litellm_prefix?: string;
  api_base?: string;
  suggested_model?: string;
  requires_api_key: boolean;
  auth_method?: string;
  /** The sign-in service ("Globus Auth"); shown with sign-in, never in `label`. */
  auth_label?: string;
  is_authenticated: boolean;
  description?: string;
  status?: string;
  status_message?: string;
  supports_live_catalog: boolean;
  supports_vision: boolean;
  configuration_fields?: Array<{
    id: string;
    label: string;
    description?: string;
    placeholder?: string;
    required: boolean;
    /** A closed choice such as `["off", "on"]`; absent or empty means free text. */
    options?: string[];
  }>;
  supports_runtime_sizing?: boolean;
  managed_service_id?: string;
  /** Whether this provider has a real backend logout handler -- the ONE
   * source of truth for showing "Sign out" (never inferred from
   * `auth_method`, which cannot tell Claude Code's own CLI subscription
   * apart from Codex's or ALCF's CLIO-owned one). */
  supports_logout?: boolean;
  credential_location?: CredentialLocationInfo;
}

export interface LanguageModelConfiguration {
  configured: boolean;
  provider_id?: string;
  provider: string;
  api_base: string;
  model: string;
  /** The catalog model id `model` actually resolves to (claude_code CLI aliases). */
  resolved_model_id?: string;
  temperature?: number;
  max_tokens?: number;
  /** The rest of the saved response settings (absent = unset). */
  top_p?: number;
  top_k?: number;
  min_p?: number;
  presence_penalty?: number;
  frequency_penalty?: number;
  repetition_penalty?: number;
  seed?: number;
  context_length?: number;
  parallel?: number;
  thinking_level?: string;
  /** `user` only when a person set `thinking_level`; otherwise it is a default. */
  thinking_level_source?: string;
  thinking_effective?: string;
  state?: string;
  status_message?: string;
  error?: string;
  provider_options?: Record<string, string>;
  presets: LanguageModelPreset[];
}
