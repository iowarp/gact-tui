import { useQuery } from '@tanstack/react-query';
import { createElement, useEffect } from 'react';
import { toast } from 'sonner';
import { friendlyErrorMessage, technicalErrorDetail } from '@/lib/friendly-error';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useLiveStore } from '@/store/live-store';
import { useRepository } from './use-repository';
import { t } from '@lingui/core/macro';

/**
 * Rebuilds the session's variant runs (the draft tabs) after a reload, the
 * same way the transcript snapshot rebuilds its messages: clio-core serves
 * every run (LM- and user-judged, each try with its own steps), merged under
 * whatever the live stream already wrote. A failure is said, never hidden.
 */
export function useVariantRunHydration({
  enabled,
  sessionId,
}: {
  enabled: boolean;
  sessionId: string;
}): void {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const hydration = useQuery({
    queryKey: queryKeys.key('variant-runs', settings.endpoint, sessionId),
    queryFn: ({ signal }) => repository.variantRuns(sessionId, signal),
    enabled: enabled && Boolean(sessionId),
    staleTime: Number.POSITIVE_INFINITY,
  });
  useEffect(() => {
    if (hydration.data) useLiveStore.getState().hydrateVariantRuns(hydration.data);
  }, [hydration.data]);
  useEffect(() => {
    if (!hydration.error) return;
    const summary = friendlyErrorMessage(
      hydration.error,
      t`The service returned data this version could not read.`,
    );
    const detail = technicalErrorDetail(hydration.error);
    toast.error(t`Earlier drafts could not be loaded`, {
      id: `variant-runs:${sessionId}`,
      description: summary,
      action:
        detail && detail !== summary
          ? {
              label: t`Details`,
              onClick: () => {
                toast.info(t`Technical details`, {
                  id: `variant-runs-detail:${sessionId}`,
                  description: createElement(
                    'pre',
                    {
                      className:
                        'mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-all font-mono text-[11px]',
                    },
                    detail,
                  ),
                  duration: 15000,
                });
              },
            }
          : undefined,
    });
  }, [hydration.error, sessionId]);
}
