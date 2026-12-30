import {
  decodeEventEnvelope,
  pluginReviewUpdatedSchema,
  type OpenPluginQuestion,
  type PluginQuestion,
  type TransportFrame,
} from '@clio/core/v3';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { viewEngine } from '@/components/clio/plugin-view/view-engine';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';

/** How often a running review is asked about, should its event have been missed. */
const REVIEW_CHECK_MS = 5_000;

/** Put what a live frame says of a review on the question it is about, as the words arrive. */
export function takePluginReviewFrame(
  queryClient: QueryClient,
  endpoint: string,
  frame: TransportFrame,
): void {
  if (frame.eventName !== 'plugin.review.updated') return;
  const read = pluginReviewUpdatedSchema.safeParse(decodeEventEnvelope(frame.data).payload);
  if (!read.success) return; // the question is read again by itself while a review runs
  const { question_id: id, review } = read.data;
  queryClient.setQueriesData<OpenPluginQuestion>(
    { queryKey: queryKeys.key('plugin-question', endpoint) },
    (held) =>
      held?.question.question_id === id
        ? { ...held, question: { ...held.question, review } }
        : held,
  );
}

/**
 * An open question about a plugin as it is now, for the engine this app shows pages in: what
 * its sign-ins lack, how well its page is kept in, and what the agent said of its code. Until
 * the service answered, and after the question closed, it is as it was asked.
 */
export function usePluginQuestion(asked: PluginQuestion) {
  const repository = useRepository();
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const queryKey = queryKeys.key(
    'plugin-question',
    settings.endpoint,
    connectionScope(settings),
    asked.question_id,
  );
  const now = useQuery({
    queryKey,
    queryFn: async ({ signal }) =>
      repository.pluginQuestion(asked.question_id, await viewEngine(), signal),
    refetchInterval: ({ state }) =>
      state.data?.question.review?.state === 'running' ? REVIEW_CHECK_MS : false,
  });
  const review = useMutation({
    mutationFn: () => repository.reviewPluginQuestion(asked.question_id),
    onSuccess: async (started) => {
      queryClient.setQueryData<OpenPluginQuestion>(
        queryKey,
        (held) => held && { ...held, question: { ...held.question, review: started } },
      );
      await queryClient.invalidateQueries({ queryKey });
    },
  });
  return {
    question: now.data?.question ?? asked,
    /** The service has not said how well this app keeps the plugin's page in. */
    containmentUnknown: asked.has_page && !now.data?.question.containment,
    refresh: () => void now.refetch(),
    review,
  };
}
