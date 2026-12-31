import type {
  ContextControls,
  LanguageModelPreset,
  ModelCapabilityTags,
  ModelFacts,
  ProviderCatalog,
  ProviderCatalogEntry,
  ProviderClientFact,
  ProviderModel,
} from '@clio/core/v3';
import {
  providerCredentialNeededLabel,
  providerCredentialPrompt,
  providerStatusDetail,
  translateKnownProviderErrorReason,
} from './provider-availability';
import { providerDisplayName } from './provider-presentation';
import { modelReasoningLevels, type ModelReasoningLevels } from './reasoning-levels';
import { ph, t } from '@lingui/core/macro';
import { formatDateTime } from '@clio/view-kit/react/locale-format';

/**
 * The `health` of a provider row that has not failed but still needs an
 * install, a sign-in or a key -- neutral, never the red of a real failure.
 */
export const PROVIDER_NEEDS_SETUP = 'needs_setup';

/** The availability the service reports for a model known not to be a chat model. */
export const NOT_CHAT_AVAILABILITY = 'not_chat';

export interface ClioModelOption {
  providerId: string;
  providerName: string;
  id: string;
  label: string;
  description?: string;
  available: boolean;
  availabilityDetail?: string;
  configurationUrl?: string;
  endpoint?: string;
  freshness?: string;
  health?: string;
  /**
   * `provider` marks a row that stands for a provider rather than a model — a
   * provider the service knows about that has no model to choose, so the only
   * thing to show is why. Absent means a real, selectable model.
   */
  kind?: 'model' | 'provider';
  modalities?: readonly string[];
  /** Thinking levels this model offers, from the live catalog. */
  reasoning?: ModelReasoningLevels;
  /** Whether the model calls tools natively, when the live catalog says. */
  toolCalling?: boolean;
  /** How the model streams; `snapshot` is a diffusion model. */
  streamShape?: 'append' | 'snapshot';
  /** The model's context window in tokens, when the service reports one. */
  contextWindow?: number;
  /** Maximum generated tokens reported by this deployment. */
  outputLimit?: number;
  /** What `contextWindow` rests on (served now, configured for load, or native). */
  contextBasis?: 'served' | 'configured' | 'native';
  /** The model's own context ceiling. */
  nativeContextWindow?: number;
  /** Working-context control state (current choice, maximum, saved override). */
  contextControls?: ContextControls;
  /** False only for a model known to be another type than chat. */
  chatSelectable?: boolean;
  /** The service's capability tags for this model, each with its evidence
   * (read through `modelCapabilityTagsFromOption`). */
  capabilityTags?: ModelCapabilityTags;
  /** The service's descriptive facts (description, release, pricing, size),
   * each with its evidence (read through `modelFactsFromOption`). */
  modelFacts?: ModelFacts;
  /** Where each capability value came from, keyed by the catalog's capability
   * field names (see `ProviderCatalogModel.capabilities_provenance`). */
  capabilityProvenance?: Readonly<Record<string, { source: string; decided_by: string }>>;
  /** CLI values that also select this model (e.g. claude_code's "sonnet"). */
  aliases?: readonly string[];
  /** The CLI this provider's SDK runs (Claude Code only). */
  client?: ProviderClientFact;
  /** The provider's typed failure reason as the catalog reports it (e.g.
   * `argonne_reauthentication_required: ...`), for deciding its action. */
  failure?: string;
}

/**
 * Whether a catalog model row/option is the one a configured `modelId` names —
 * its own id, one of the provider's own aliases for it (e.g. claude_code's
 * `sonnet` -> `claude-sonnet-5`), or the service's own `resolvedModelId` for
 * the configured value. A model configured by alias must still find its
 * row's reasoning levels and default label (#1436) -- an id-only comparison
 * silently hides them.
 */
export function matchesConfiguredModel(
  candidate: { id: string; aliases?: readonly string[] },
  modelId: string | undefined,
  resolvedModelId?: string,
): boolean {
  if (!modelId) return false;
  if (candidate.id === modelId) return true;
  if (resolvedModelId && candidate.id === resolvedModelId) return true;
  return (candidate.aliases ?? []).includes(modelId);
}

/**
 * The available option naming `providerId`+`modelId` (by id, alias, or resolved
 * id).
 */
export function findSelectedModelOption<
  T extends {
    providerId: string;
    id: string;
    aliases?: readonly string[];
    available: boolean;
  },
>(
  options: readonly T[],
  providerId: string | undefined,
  modelId: string | undefined,
): T | undefined {
  return options.find(
    (option) =>
      option.providerId === providerId &&
      matchesConfiguredModel(option, modelId) &&
      option.available,
  );
}

/**
 * The model a person picked whose provider is only waiting on its sign-in
 * (not failed, not uninstalled). Kept as the selection so stale sign-in state
 * never drops the pick; the service re-checks the provider when it is used
 * (#1455). A signed-out CLI provider may list no model rows at all -- only its
 * provider row -- so the held pick is then built from that row.
 */
export function findHeldModelOption(
  options: readonly ClioModelOption[],
  providerId: string | undefined,
  modelId: string | undefined,
): ClioModelOption | undefined {
  if (!providerId || !modelId) return undefined;
  const waiting = (option: ClioModelOption) =>
    option.providerId === providerId &&
    (option.health === PROVIDER_NEEDS_SETUP || option.health === 'checking');
  const modelRow = options.find(
    (option) =>
      option.kind !== 'provider' && waiting(option) && matchesConfiguredModel(option, modelId),
  );
  if (modelRow) return modelRow;
  const providerRow = options.find((option) => option.kind === 'provider' && waiting(option));
  return providerRow
    ? { ...providerRow, kind: 'model', id: modelId, label: conciseModelName(modelId) }
    : undefined;
}

/**
 * How each availability the service reports reads to a person.
 *
 * The wire field is an open string, so a token this build has never seen is
 * shown as unknown with the raw token kept beside it rather than either being
 * hidden or printed on its own as if it were product copy.
 */
const MODEL_AVAILABILITY_LABELS: Record<string, string> = {
  available: t`Available`,
  candidate: t`Reported but not verified`,
  not_chat: t`Not a chat model`,
  unavailable: t`Unavailable`,
};

/** Names one model's reported availability, admitting an unrecognised token. */
export function modelAvailabilityLabel(availability: string): string {
  if (!availability) return t`Unknown`;
  return MODEL_AVAILABILITY_LABELS[availability] ?? t`Unknown (${availability})`;
}

/**
 * Build the composer catalog without losing an authoritative active model.
 *
 * The live provider catalog and the configured presets are unioned per provider
 * rather than chosen between: the live catalog is authoritative for a provider
 * it reports, and the presets fill in providers it does not know. Taking one
 * list or the other made a configured provider disappear the moment any other
 * provider answered a live handshake.
 */
export function buildModelOptions({
  activeCatalogProvider,
  activeModel,
  activeProvider,
  catalogModels,
  catalogModelsByProvider,
  providerCatalog,
  presets,
}: {
  activeCatalogProvider: string;
  activeModel?: string;
  activeProvider?: string;
  catalogModels?: readonly ProviderModel[];
  catalogModelsByProvider?: Readonly<Record<string, readonly ProviderModel[] | undefined>>;
  providerCatalog?: ProviderCatalog;
  presets: readonly LanguageModelPreset[];
}): ClioModelOption[] {
  const liveProviders = providerCatalog?.providers ?? [];
  const liveProviderIds = new Set(liveProviders.map((provider) => provider.id));
  const liveOptions = liveProviders.flatMap((provider) =>
    liveProviderOptions(
      provider,
      presets.find((preset) => matchesProvider(preset, provider.id)),
    ),
  );
  const presetOptions = presets
    .filter((preset) => !liveProviderIds.has(preset.id))
    .flatMap((preset) => {
      const models = catalogModelsByProvider?.[preset.id]?.length
        ? catalogModelsByProvider[preset.id]
        : preset.id === activeCatalogProvider && catalogModels?.length
          ? catalogModels
          : [];
      return (models ?? []).map((item) => ({
        providerId: preset.id,
        providerName: providerDisplayName(preset),
        id: item.id,
        label: item.name ?? item.label ?? item.id,
        description: item.description,
        contextWindow: item.context_window,
        outputLimit: item.output_limit,
        available: preset.is_authenticated,
        availabilityDetail: preset.is_authenticated
          ? undefined
          : providerStatusDetail(preset, providerCredentialNeededLabel(preset)),
      }));
    });
  const options = [...liveOptions, ...presetOptions];
  if (
    activeProvider &&
    activeModel &&
    !options.some(
      (option) =>
        option.providerId === activeProvider && matchesConfiguredModel(option, activeModel),
    )
  ) {
    const activePreset = presets.find((preset) => matchesProvider(preset, activeProvider));
    options.unshift({
      providerId: activeProvider,
      providerName: providerDisplayName(activePreset, activeProvider),
      id: activeModel,
      label: activeModel,
      description: undefined,
      available: activePreset?.is_authenticated ?? true,
      availabilityDetail:
        activePreset && !activePreset.is_authenticated
          ? providerStatusDetail(activePreset, providerCredentialNeededLabel(activePreset))
          : undefined,
    });
  }
  return options;
}

/**
 * One live provider's rows.
 *
 * A provider that reports no models still gets a row of its own, carrying its
 * failure and its configuration link — otherwise a provider that is down is
 * indistinguishable from one that does not exist.
 */
function liveProviderOptions(
  provider: ProviderCatalogEntry,
  preset: LanguageModelPreset | undefined,
): ClioModelOption[] {
  const providerName = provider.name || providerDisplayName(preset, provider.id);
  // Not failed, just not set up yet (no key / sign-in / install): neutral,
  // for its dated last-good rows as much as for an empty row. Never overrides
  // a provider the service reports ready or one it is probing right now.
  const needsSetup =
    provider.health !== 'ready' &&
    ((preset !== undefined && !preset.is_authenticated) || provider.health === 'needs_install');
  const shared = {
    providerId: provider.id,
    providerName,
    configurationUrl: provider.configuration_url,
    endpoint: provider.endpoint,
    freshness: provider.freshness.generated_at,
    // The service's live "probe running right now" overlay wins over the
    // cached health, so the row shows the check instead of a stale verdict.
    health: provider.checking ? 'checking' : needsSetup ? PROVIDER_NEEDS_SETUP : provider.health,
    client: provider.client,
    failure: provider.failure || undefined,
  };
  if (!provider.models.length) {
    const authenticationFailure = isAuthenticationFailure(provider.failure);
    const needsAuthentication = (preset && !preset.is_authenticated) || authenticationFailure;
    const isAlcf = /^argonne_/u.test(provider.id) || /\bALCF\b/iu.test(providerName);
    return [
      {
        ...shared,
        kind: 'provider',
        id: '',
        label: providerName,
        available: false,
        availabilityDetail:
          (needsAuthentication
            ? authenticationFailure && isAlcf
              ? t`Sign in to your ALCF account again.`
              : authenticationFailure
                ? // The provider refused the credential it has: say so
                  // ("Your OpenRouter API key was rejected."), not "sign in".
                  translateKnownProviderErrorReason(provider.failure, providerName)
                : providerStatusDetail(preset, providerCredentialPrompt(preset, providerName))
            : provider.failure &&
              translateKnownProviderErrorReason(provider.failure, providerName)) ||
          t`This provider reported no models to the connected agent.`,
      },
    ];
  }
  const providerReady = preset?.status === 'ready' || preset?.is_authenticated === true;
  const isCliProvider = ['codex', 'claude_code'].includes(provider.kind);
  // The service served this provider's last good list because its live check
  // came back empty: the models are shown, dated, and never presented as current.
  // Dated by the latest live confirmation (the service's confirmed_at), not the
  // list's first discovery -- the date a person reads while the provider is down.
  const confirmedAt = provider.freshness.staleness?.['confirmed_at'];
  // A provider that still needs a key/sign-in says THAT, never a dated
  // "last confirmed" line about a list it cannot use yet.
  const lastGoodDetail = needsSetup
    ? providerStatusDetail(preset, t`Set up ${providerName} to use its models.`)
    : provider.freshness.source === 'last_good'
      ? t`Last confirmed ${ph({ confirmed: formatCatalogTime(typeof confirmedAt === 'string' && confirmedAt ? confirmedAt : provider.freshness.generated_at) })}. Check ${providerName} to confirm it is available now.`
      : undefined;
  return provider.models.map((model) => {
    // CLI providers cannot enumerate models without an explicit (and for
    // Claude potentially billed) discovery run. Their built-in aliases remain
    // candidates, but a runtime the agent reports ready must still be usable;
    // the first real invocation is the final verification boundary.
    const usableCandidate = isCliProvider && model.availability === 'candidate' && providerReady;
    // A last-good model is prior evidence, not a failure: it stays selectable,
    // dated, until a live check replaces it.
    const staleCandidate =
      provider.freshness.source === 'last_good' && model.availability === 'candidate';
    return {
      ...shared,
      kind: 'model',
      id: model.model_id,
      label: conciseModelName(model.model_id),
      // A failure is never a row's subtitle: the same reason on hundreds of
      // rows is noise. It reaches the provider's detail (shown once, in the
      // picker's action strip) through `availabilityDetail` below.
      description: undefined,
      // A model known to be another type than chat (an image generator, a
      // classifier) is a first-class row: listed and tagged for what it is.
      // Only choosing it as the CHAT model is refused, by the picker.
      available:
        model.availability === 'available' ||
        model.availability === NOT_CHAT_AVAILABILITY ||
        usableCandidate ||
        staleCandidate,
      availabilityDetail:
        model.availability === 'available'
          ? undefined
          : (lastGoodDetail ??
            (model.failure
              ? translateKnownProviderErrorReason(model.failure, providerName)
              : modelAvailabilityLabel(model.availability))),
      modalities: model.modalities,
      reasoning: modelReasoningLevels(model.reasoning),
      toolCalling: model.native_tool_calling,
      streamShape: model.stream_shape,
      contextWindow:
        model.context_controls?.current ?? (model.loaded_context_window || model.context_window),
      outputLimit: model.output_limit,
      contextBasis: model.context_basis,
      nativeContextWindow: model.native_context_window,
      contextControls: model.context_controls,
      chatSelectable: model.chat_selectable,
      capabilityTags: model.capability_tags,
      modelFacts: model.model_facts,
      capabilityProvenance: model.capabilities_provenance,
      aliases: model.aliases,
    };
  });
}

function formatCatalogTime(value: string): string {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : formatDateTime(parsed);
}

function isAuthenticationFailure(failure: string | null | undefined): boolean {
  return /(?:\b401\b|unauthori[sz]ed|authentication required|sign[ -]?in required)/iu.test(
    failure ?? '',
  );
}

/**
 * Whether `preset` IS `providerId` -- by its own id only.
 *
 * `preset.provider` is the wire KIND (LiteLLM dialect), never an identity:
 * nine presets share kind "openai" (bedrock, llama_cpp, azure_openai, ...),
 * so matching on it picked whichever same-kind preset the catalog listed
 * first instead of the one actually configured (#1418).
 */
function matchesProvider(preset: LanguageModelPreset, providerId: string): boolean {
  return preset.id === providerId;
}

function conciseModelName(modelId: string): string {
  const segments = modelId.split('/');
  return segments.at(-1) || modelId;
}

const GPT_FAMILY = /^gpt-(\d+(?:\.\d+)*)-(luna|sol|terra|astra)$/;
// Any family word (opus, sonnet, haiku and newer ones such as fable), then the version.
const CLAUDE_FAMILY = /^claude-([a-z]+)-(\d+)(?:[-.](\d{1,2}))?(?:-(\d{8}))?$/;
const CLAUDE_FAMILY_LEGACY = /^claude-(\d+)(?:[-.](\d{1,2}))?-([a-z]+)(?:-(\d{8}))?$/;

/** Structured Claude model identity parsed from a catalog model ID. */
export interface ClaudeModelIdentity {
  family: string;
  major: number;
  minor: number;
  snapshotDate: number;
}

/**
 * Parse a Claude model's family and version from its catalog ID (e.g.
 * `claude-opus-5-6` -> `{ family: 'opus', major: 5, minor: 6, snapshotDate: 0 }`).
 */
export function parseClaudeModelIdentity(modelId: string): ClaudeModelIdentity | undefined {
  const id = conciseModelName(modelId).toLowerCase();
  const claude = id.match(CLAUDE_FAMILY);
  if (claude) {
    return {
      family: claude[1]!,
      major: Number(claude[2]),
      minor: claude[3] ? Number(claude[3]) : 0,
      snapshotDate: claude[4] ? Number(claude[4]) : 0,
    };
  }
  const legacy = id.match(CLAUDE_FAMILY_LEGACY);
  if (legacy) {
    return {
      family: legacy[3]!,
      major: Number(legacy[1]),
      minor: legacy[2] ? Number(legacy[2]) : 0,
      snapshotDate: legacy[4] ? Number(legacy[4]) : 0,
    };
  }
  return undefined;
}

/**
 * The model's family and version (gpt-6.1-luna → luna 6.1, claude-sonnet-5-5 →
 * sonnet 5.5), so variants of one family stay apart. Other models keep their label.
 */
export function compactModelName(modelId: string, label: string): string {
  const id = conciseModelName(modelId).toLowerCase();
  const gpt = id.match(GPT_FAMILY);
  if (gpt) return `${gpt[2]} ${gpt[1]}`;
  const claude = parseClaudeModelIdentity(modelId);
  if (claude) return `${claude.family} ${claude.major}${claude.minor ? `.${claude.minor}` : ''}`;
  return label;
}

/** The provider that is the model maker's own API, where naming the route adds nothing. */
const VENDOR_API: readonly [RegExp, string][] = [
  [/^(?:gpt|o\d|chatgpt|codex)\b/, 'openai'],
  [/^claude\b/, 'anthropic'],
];

/** Standard (non-extended) Claude Code context window offered alongside 1M. */
export const CLAUDE_CODE_STANDARD_CONTEXT = 200_000;
const CLAUDE_CODE_EXTENDED_CONTEXT = 1_000_000;

/**
 * Whether a model picker row offers a 1M / 200K context-window choice directly
 * from its context badge (Claude Code models whose served maximum reaches 1M).
 */
export function supportsContextWindowChoice(choice: ClioModelOption | undefined): boolean {
  if (!choice || choice.providerId !== 'claude_code') return false;
  const maximum =
    choice.contextControls?.maximum ?? choice.nativeContextWindow ?? choice.contextWindow;
  return typeof maximum === 'number' && maximum >= CLAUDE_CODE_EXTENDED_CONTEXT;
}

/** Whether the model is reached through its maker's own API (gpt-* through OpenAI). */
export function isVendorApi(providerId: string, modelId: string): boolean {
  const id = conciseModelName(modelId).toLowerCase();
  return VENDOR_API.some(([family, vendor]) => family.test(id) && providerId === vendor);
}
