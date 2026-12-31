import type { PluginSignIn } from '@clio/core/v3';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { connectionScope } from '@/lib/connection-scope';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useRepository } from './use-repository';

/** A plugin by its source and id. */
export interface PluginName {
  marketplace: string;
  plugin: string;
}

const KEY = 'plugin-sign-ins';

/** What the sign-ins of an installed plugin lack now. */
export function usePluginSignIns({ marketplace, plugin }: PluginName, enabled = true) {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  return useQuery({
    queryKey: [KEY, connectionScope(settings), marketplace, plugin],
    queryFn: async ({ signal }) =>
      (await repository.pluginSignIns(marketplace, plugin, signal)).sign_ins,
    enabled: enabled && Boolean(marketplace && plugin),
  });
}

/** Read again what sign-ins lack, wherever that is shown: a secret was given or taken back. */
export function useSignInsChanged(): () => void {
  const queryClient = useQueryClient();
  return () => void queryClient.invalidateQueries({ queryKey: [KEY] });
}

export interface PluginKeys {
  /** What the person typed, by the name of the sign-in. It is nowhere but here until it is saved. */
  values: Readonly<Record<string, string>>;
  set: (name: string, value: string) => void;
  /** Give the plugin what was typed; nothing typed is nothing given. Rejects when one is refused. */
  save: () => Promise<void>;
  saving: boolean;
  error: Error | null;
}

/** The keys a person types where a question asks for them, saved with their answer. */
export function usePluginKeys({ marketplace, plugin }: PluginName): PluginKeys {
  const repository = useRepository();
  const changed = useSignInsChanged();
  const [values, setValues] = useState<Record<string, string>>({});
  const save = useMutation({
    mutationFn: async () => {
      for (const [name, value] of Object.entries(values))
        if (value.trim()) await repository.setPluginSecret(marketplace, plugin, name, value);
    },
    onSuccess: () => {
      setValues({});
      changed();
    },
  });
  return {
    values,
    set: (name, value) => setValues((held) => ({ ...held, [name]: value })),
    save: () => save.mutateAsync(),
    saving: save.isPending,
    error: save.error,
  };
}

/** What a question asks for: what the plugin does not work without. */
export const lacking = (signIns: readonly PluginSignIn[]): PluginSignIn[] =>
  signIns.filter(({ state, optional }) => state !== 'ready' && !optional);
