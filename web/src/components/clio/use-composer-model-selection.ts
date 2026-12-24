import { useDraftHeldState, type ComposerDraftPicks } from '@/hooks/use-composer-draft';
import {
  findHeldModelOption,
  findSelectedModelOption,
  matchesConfiguredModel,
  type ClioModelOption,
} from '@/lib/model-options';
import { useHeldProviderRecheck } from './use-held-provider-recheck';

interface ModelSelection {
  provider?: string;
  model?: string;
  authoritativeProvider?: string;
  authoritativeModel?: string;
  /** Picked while connecting: survives the defaults landing, then re-anchors. */
  pinned?: boolean;
  /** Chosen explicitly from the picker by the person on this draft. */
  explicit?: boolean;
}

/**
 * The composer's model pick: provider and model. It mirrors `provider`/`model` (the session default)
 * until the picker overrides them. Each local override is paired with the prop
 * value it was taken against ("authoritative"): while the prop still matches,
 * the override wins; once it moves (a new default, a queued-message
 * reconciliation), the fresh prop wins unless `preserveExplicit` keeps a
 * person's explicit draft choice intact. This keeps attachments and other
 * composer state that a keyed remount used to discard. Provider and model are
 * compared as a pair, so a half-moved default never mixes one side of the pick
 * with the other side of the default. A pick made while `connecting` is pinned:
 * the defaults that land afterwards don't replace it, and it re-anchors to them.
 */
export function useComposerModelSelection(
  modelOptions: readonly ClioModelOption[],
  provider: string | undefined,
  model: string | undefined,
  connecting = false,
  /** The draft that keeps the pick when the composer remounts. */
  picks?: ComposerDraftPicks,
  /** Keep an explicit picker choice on a draft when global defaults change elsewhere. */
  preserveExplicit = false,
) {
  const [selection, setSelection] = useDraftHeldState<ModelSelection>(
    picks?.slot('composer-model'),
    () => ({
      provider,
      model,
      authoritativeProvider: provider,
      authoritativeModel: model,
    }),
  );
  if (selection.pinned && !connecting) {
    setSelection({
      ...selection,
      pinned: false,
      authoritativeProvider: provider,
      authoritativeModel: model,
    });
  }
  const explicit = Boolean(preserveExplicit && selection.explicit);
  const overrideWins =
    selection.pinned ||
    explicit ||
    (selection.authoritativeProvider === provider && selection.authoritativeModel === model);
  const selectedProvider = overrideWins ? selection.provider : provider;
  const selectedModel = overrideWins ? selection.model : model;
  // A pick whose provider only needs its sign-in re-checked stays picked: the
  // service re-asks that provider when the message is sent (#1455), so stale
  // sign-in state never turns the composer back to "Choose a model".
  const availableOption = findSelectedModelOption(modelOptions, selectedProvider, selectedModel);
  const heldOption = availableOption
    ? undefined
    : findHeldModelOption(modelOptions, selectedProvider, selectedModel);
  const selectedOption = availableOption ?? heldOption;
  useHeldProviderRecheck(heldOption?.providerId);

  /** Record a picker choice against the props it was taken against. */
  const selectModel = (option: ClioModelOption) =>
    setSelection({
      provider: option.providerId,
      model: option.id,
      authoritativeProvider: provider,
      authoritativeModel: model,
      pinned: connecting,
      explicit: true,
    });

  // The pick (or session default) the catalog can't run now, with the catalog's reason when it gives one.
  const unavailable =
    !selectedOption && selectedProvider && selectedModel
      ? modelOptions.find(
          (option) =>
            option.providerId === selectedProvider && matchesConfiguredModel(option, selectedModel),
        )
      : undefined;
  const missing =
    !selectedOption && selectedProvider && selectedModel
      ? {
          providerId: selectedProvider,
          modelId: selectedModel,
          reason: unavailable?.availabilityDetail,
        }
      : undefined;
  return { explicit, missing, selectedOption, selectModel };
}
