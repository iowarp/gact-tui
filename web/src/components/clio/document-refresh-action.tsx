import { useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { RefreshAction } from './refresh-button';
import { t } from '@lingui/core/macro';

/** Refresh the retained document revision from the file's secondary action menu. */
export function DocumentRefreshAction({
  refreshing,
  onReviews,
}: {
  refreshing: boolean;
  onReviews: () => Promise<unknown>;
}) {
  const client = useQueryClient();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const refresh = useCallback(async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: queryKeys.key('document-manifest', scope) }),
      client.invalidateQueries({ queryKey: queryKeys.key('document-content', scope) }),
      onReviews(),
    ]);
  }, [client, scope, onReviews]);
  return (
    <RefreshAction
      secondary
      label={t`Refresh document revision`}
      refreshing={refreshing}
      onRefresh={refresh}
    />
  );
}
