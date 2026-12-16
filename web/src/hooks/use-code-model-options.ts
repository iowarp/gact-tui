import { useMemo } from 'react';
import type { CodeSessionModelRef, CodeSessionRecord } from '@clio/core/v3';
import { useSessionDefaults } from '@/hooks/use-first-model-default';
import { useCatalogQuery } from '@/hooks/use-provider-catalog';
import { useWorkspaceCapabilities } from '@/hooks/use-workspace-capabilities';
import { useHeldProviderRecheck } from '@/components/clio/use-held-provider-recheck';
import {
  buildModelOptions,
  findHeldModelOption,
  matchesConfiguredModel,
} from '@/lib/model-options';
import type { ModelReasoningLevels } from '@/lib/reasoning-levels';
import { useCodeTransport } from '@/hooks/use-code-transport';
import { getCodeModels } from '@/lib/code-api';
import { providerDisplayName } from '@/lib/provider-presentation';
import { queryKeys } from '@/lib/query-keys';
import { t } from '@lingui/core/macro';

type Level = ModelReasoningLevels['levels'][number];

function useCodeCatalog() {
  const { settings, transport } = useCodeTransport();
  const { query, refresh } = useCatalogQuery(
    queryKeys.codeModels(settings.endpoint),
    (signal) => getCodeModels(transport, { signal }),
    (provider) => getCodeModels(transport, { refresh: true, provider }),
  );
  return { catalog: query, retry: refresh.mutate };
}

/** The models a Code thread can run on, with engine-offered effort levels applied. */
export function useCodeModelOptions(session: CodeSessionRecord) {
  const { catalog, retry } = useCodeCatalog();
  const provider = session.model?.provider_id ?? '';
  const model = session.model?.model_id ?? '';
  const levels = session.metadata?.code?.engine_offered
    ?.find((o) => o.id === 'effort' && o.settable !== false)
    ?.values?.map((v) => String(v.value) as Level)
    .filter(Boolean);
  const options = useMemo(
    () =>
      buildModelOptions({
        activeCatalogProvider: provider,
        activeModel: model,
        activeProvider: provider,
        providerCatalog: catalog.data,
        presets: [],
      }).map((opt) => ({
        ...opt,
        reasoning: levels?.length
          ? { supported: true, parameter: 'effort', levels }
          : opt.reasoning?.levels?.length
            ? opt.reasoning
            : undefined,
      })),
    [catalog.data, levels, model, provider],
  );
  useHeldProviderRecheck(findHeldModelOption(options, provider, model)?.providerId);
  return {
    options,
    selected: options.find((o) => o.providerId === provider && matchesConfiguredModel(o, model)),
    catalogStatus: catalog.isError ? 'error' : catalog.data ? 'ready' : 'loading',
    retry,
  } as const;
}

export const useCodeProvider = (providerId?: string) =>
  useCodeCatalog().catalog.data?.providers.find((p) => p.id === providerId);

export function useCodeModelBlocker(model?: CodeSessionModelRef): string | null {
  const { catalog } = useCodeCatalog();
  if (!model || !catalog.data) return null;
  const row = catalog.data.providers.find((p) => p.id === model.provider_id);
  if (row?.failure) return row.failure;
  const name = row?.name || providerDisplayName(undefined, model.provider_id);
  if (!row) return t`${name} is not ready, so Code cannot reach it.`;
  return row.models.some((m) =>
    matchesConfiguredModel({ id: m.model_id, aliases: m.aliases }, model.model_id),
  )
    ? null
    : t`${name} does not offer this model to Code.`;
}

export function useCodeDefaultModel(): CodeSessionModelRef | undefined {
  const { capabilities, modelConfiguration } = useWorkspaceCapabilities();
  const defaults = useSessionDefaults();
  const provider_id =
    defaults.data?.provider_id ||
    modelConfiguration.data?.provider_id ||
    capabilities.data?.active_model?.provider_id;
  const model_id =
    defaults.data?.model_id ||
    modelConfiguration.data?.model ||
    capabilities.data?.active_model?.model_id;
  return provider_id && model_id ? { provider_id, model_id } : undefined;
}
