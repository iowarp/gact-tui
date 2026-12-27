import type { PendingInteraction } from '@clio/core/v3';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useConnectionActionOrigin } from '@/hooks/use-connection-action-origin';
import { useRepository } from '@/hooks/use-repository';
import {
  hasUnifiedInteractionCapability,
  respondToLegacyInteraction,
} from '@/lib/pending-interaction-contract';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';

/**
 * Allow or deny one pending permission from outside its conversation (the
 * bell). It answers through the request's own attended conversation, not the
 * open one, so a background conversation's request resolves where it lives.
 */
export function useAttentionResponse() {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { credentialsReady = true, settings } = useConnectionSettings();
  const { scope, captureOrigin, canInvalidateEndpointCache } = useConnectionActionOrigin();
  const capabilities = useQuery({
    enabled: credentialsReady,
    queryKey: queryKeys.capabilities(settings.endpoint, scope),
    queryFn: ({ signal }) => repository.capabilities(signal),
  });
  const unified = hasUnifiedInteractionCapability(capabilities.data?.capabilities);
  return useMutation({
    onMutate: captureOrigin,
    mutationFn: ({
      interaction,
      action,
    }: {
      interaction: PendingInteraction;
      action: 'allow' | 'allow_session' | 'deny';
    }) =>
      unified
        ? repository.respondInteraction(interaction.attended_session_id, interaction.id, {
            action,
          })
        : respondToLegacyInteraction(
            interaction,
            { action },
            {
              answerQuestion: (sessionId, questionId, answer) =>
                repository.answerQuestion(sessionId, questionId, answer),
              cancelQuestion: (sessionId, questionId) =>
                repository.cancelQuestion(sessionId, questionId),
              respondPermission: (permissionId, permissionAction) =>
                repository.respondPermission(permissionId, permissionAction),
              a2uiAction: (sessionId, message, correlation) =>
                repository.a2uiAction(sessionId, message, correlation),
            },
          ),
    onSettled: (_result, _error, { interaction }, origin) => {
      const target = origin ?? captureOrigin();
      return Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.pendingInteractions(
            target.scope,
            interaction.attended_session_id,
          ),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.pendingApprovals(target.scope),
        }),
        ...(canInvalidateEndpointCache(target)
          ? [
              queryClient.invalidateQueries({
                queryKey: queryKeys.key('sessions', target.endpoint),
              }),
            ]
          : []),
      ]);
    },
  });
}
