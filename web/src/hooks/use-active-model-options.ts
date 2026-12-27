import type { Message, Session } from '@clio/core/v3';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
import { cachedModelFacts } from '@/components/clio/model-picker-fact-cache';
import { buildModelOptions } from '@/lib/model-options';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import type { ModelCatalogStatus } from './use-model-catalog-status';
import { useProviderCatalog } from './use-provider-catalog';
import { useRepository } from './use-repository';
import type { useWorkspaceCapabilities } from './use-workspace-capabilities';

type WorkspaceCapabilities = ReturnType<typeof useWorkspaceCapabilities>;

function nonEmpty(value: string | undefined): string | undefined {
  const trimmed = value?.trim();
  return trimmed ? trimmed : undefined;
}

/** Find the last model this conversation actually ran on, from its messages. */
function lastConversationModel(
  messages: readonly Message[] | undefined,
): { providerId: string; modelId: string } | undefined {
  if (!messages?.length) return undefined;
  for (let i = messages.length - 1; i >= 0; i -= 1) {
    const message = messages[i];
    if (!message) continue;
    const directProvider = nonEmpty(message.model?.provider_id);
    const directModel = nonEmpty(message.model?.model_id);
    if (directProvider && directModel) {
      return { providerId: directProvider, modelId: directModel };
    }
    const effective = message.metadata?.effective_model;
    if (effective && typeof effective === 'object' && !Array.isArray(effective)) {
      const record = effective as Record<string, unknown>;
      const metaProvider =
        typeof record.provider_id === 'string' ? nonEmpty(record.provider_id) : undefined;
      const metaModel = typeof record.model_id === 'string' ? nonEmpty(record.model_id) : undefined;
      if (metaProvider && metaModel) {
        return { providerId: metaProvider, modelId: metaModel };
      }
    }
  }
  return undefined;
}

/**
 * The conversation's provider, model and effort, and the model choices the
 * composer offers for them: the active provider's catalog joined with the
 * provider catalog and the configured presets.
 */
export function useActiveModelOptions({
  capabilities,
  messages,
  modelConfiguration,
  session,
}: WorkspaceCapabilities & {
  session: Session | undefined;
  messages?: readonly Message[];
}) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const messageModel = useMemo(() => lastConversationModel(messages), [messages]);
  // provider_id only -- never modelConfiguration.data?.provider, which is the
  // wire KIND ("openai") that nine presets share (bedrock, llama_cpp, ...),
  // not an identity (#1418).
  const activeProvider =
    nonEmpty(session?.provider_id) ??
    messageModel?.providerId ??
    nonEmpty(modelConfiguration.data?.provider_id) ??
    nonEmpty(capabilities.data?.active_model?.provider_id);
  const activeModel =
    nonEmpty(session?.model_id) ??
    messageModel?.modelId ??
    nonEmpty(modelConfiguration.data?.model) ??
    nonEmpty(capabilities.data?.active_model?.model_id);
  // Only a level a person chose for this session is sent with messages; the
  // configured global level is displayed by the composer and applied server-side.
  const activeEffort = session?.effort;
  // Only a level a person configured is named as such; a shipped default is
  // the model's (the composer labels it from the catalog).
  const configuredEffort =
    modelConfiguration.data?.thinking_level_source === 'user'
      ? modelConfiguration.data.thinking_level
      : undefined;
  const activePreset = modelConfiguration.data?.presets.find(
    (preset) => preset.id === activeProvider,
  );
  const activeCatalogProvider = activePreset?.id ?? activeProvider ?? '';
  const modelCatalogKey = useMemo(
    () => queryKeys.providerModels(settings.endpoint, scope, activeCatalogProvider),
    [settings.endpoint, scope, activeCatalogProvider],
  );
  const modelCatalog = useQuery({
    queryKey: modelCatalogKey,
    queryFn: ({ signal }) => repository.providerModels(activeCatalogProvider, signal),
    enabled: Boolean(activeCatalogProvider),
    notifyOnChangeProps: ['data'],
  });
  const providerCatalog = useProviderCatalog();
  const modelOptions = useMemo(
    () =>
      buildModelOptions({
        activeCatalogProvider,
        activeModel,
        activeProvider,
        catalogModels: modelCatalog.data?.models,
        providerCatalog: providerCatalog.data,
        presets: modelConfiguration.data?.presets ?? [],
      }),
    [
      activeCatalogProvider,
      activeModel,
      activeProvider,
      modelCatalog.data?.models,
      providerCatalog.data,
      modelConfiguration.data?.presets,
    ],
  );
  useEffect(() => {
    const selected = modelOptions.filter((option) => option.providerId === activeProvider);
    const timer = window.setTimeout(() => selected.forEach(cachedModelFacts), 0);
    return () => clearTimeout(timer);
  }, [modelOptions, activeProvider]);
  // Background fetches are added by useModelCatalogStatus in the picker's owner.
  const settledCatalogStatus =
    providerCatalog.refreshPending ||
    (providerCatalog.isPending && !providerCatalog.data) ||
    (modelConfiguration.isPending && !modelConfiguration.data) ||
    (capabilities.isPending && !capabilities.data)
      ? 'loading'
      : providerCatalog.isError && !providerCatalog.data
        ? 'error'
        : 'ready';
  const providerCatalogKey = useMemo(
    () => queryKeys.providerCatalog(settings.endpoint, scope),
    [settings.endpoint, scope],
  );
  const modelCatalogStatus = useMemo<ModelCatalogStatus>(
    () => ({ settled: settledCatalogStatus, queryKeys: [providerCatalogKey, modelCatalogKey] }),
    [settledCatalogStatus, providerCatalogKey, modelCatalogKey],
  );
  return {
    activeEffort,
    activeModel,
    activeProvider,
    configuredEffort,
    modelCatalogStatus,
    modelOptions,
    providerCatalog,
  };
}
