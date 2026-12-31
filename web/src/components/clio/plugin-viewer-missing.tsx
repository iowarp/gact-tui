import { useMutation, useQueryClient } from '@tanstack/react-query';
import { DownloadCloudIcon } from 'lucide-react';
import { useRepository } from '@/hooks/use-repository';
import { vocab } from '@/lib/brand-vocabulary';
import { invalidatePluginDependents } from '@/lib/plugin-dependent-reads';
import { useConnectionSettings } from '@/providers/connection-provider';
import type { FileViewerSource } from './file-viewer-source';
import { ViewerNoPreview } from './resource-states';
import { ph, t } from '@lingui/core/macro';

const { agent } = vocab;

/**
 * A file whose viewer is a plugin that comes with the app's own marketplace, on a computer that
 * has not got it: set up without a network, or the plugin was removed. It is not opened as text;
 * the person installs the viewer here. The file opens by itself once it is there.
 */
export function PluginViewerMissing({
  plugin,
  source,
}: {
  /** The plugin's title. */
  plugin: string;
  source: FileViewerSource;
}) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const install = useMutation({
    mutationFn: () => repository.retryDefaultMarketplace(),
    onSettled: () => invalidatePluginDependents(queryClient, settings, [['plugin-viewers']]),
  });
  const failure =
    install.error?.message ??
    install.data?.default_marketplace_error?.message ??
    (install.data
      ? t`${ph({ plugin })} is not among the plugins that were installed. Look for it under Plugins.`
      : '');
  return (
    <ViewerNoPreview
      action={{
        label: install.isPending ? t`Installing ${ph({ plugin })}…` : t`Install ${ph({ plugin })}`,
        icon: <DownloadCloudIcon />,
        disabled: install.isPending,
        onClick: () => install.mutate(),
      }}
      reason={
        failure ||
        t`Its viewer is a plugin that comes with ${agent}, and it is not on this computer yet.`
      }
      source={source}
      title={t`Install ${ph({ plugin })} to view this file`}
    />
  );
}
