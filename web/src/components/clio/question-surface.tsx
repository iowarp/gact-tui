import type { A2UISurface, PendingInteraction } from '@clio/core/v3';
import { useQueryClient } from '@tanstack/react-query';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { queryKeys } from '@/lib/query-keys';
import { useConnectionSettings } from '@/providers/connection-provider';
import { ClioA2UISurface } from './a2ui-surface';
import { useQuestionAnswer } from './question-answer-context';
import { Button } from '@clio/view-kit/react/button';
import { useContext } from 'react';
import { ResponseViewportContext } from './response-viewport-context';
import { t } from '@lingui/core/macro';

export function QuestionSurface({ interaction }: { interaction: PendingInteraction }) {
  const state = useQuestionAnswer();
  const id = interaction.source.surface_id;
  if (!id) return null;
  const surface =
    state?.surfaces?.[`${interaction.owner_session_id}:${id}`] ?? state?.surfaces?.[id];
  if (!surface || surface.session_id !== interaction.owner_session_id)
    return (
      <div role="status" className="mb-3 text-sm text-muted-foreground">
        {t`Question visual is unavailable.`}
        {state?.refetchSurfaces ? (
          <Button variant="ghost" size="sm" onClick={state.refetchSurfaces}>
            {t`Retry`}
          </Button>
        ) : null}
      </div>
    );
  return (
    <RenderedQuestionSurface
      surface={surface}
      questionId={String(interaction.payload?.question_id ?? '')}
    />
  );
}

function RenderedQuestionSurface({
  surface,
  questionId,
}: {
  surface: A2UISurface;
  questionId: string;
}) {
  const viewport = useContext(ResponseViewportContext);
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const queries = useQueryClient();
  return (
    <div className="mb-3 min-w-0 overflow-auto" data-slot="question-a2ui">
      <ClioA2UISurface
        surface={surface}
        viewport={viewport}
        onRemoteAction={async (message) => {
          const originScope = connectionScope(settings);
          await repository.a2uiAction(surface.session_id, message, {
            run_id: surface.run_id,
            message_id: surface.message_id,
            part_id: surface.part_id,
            question_id: questionId,
          });
          await Promise.all([
            queries.invalidateQueries({ queryKey: queryKeys.pendingInteractions(originScope) }),
            queries.invalidateQueries({ queryKey: queryKeys.pendingQuestions(originScope) }),
          ]);
        }}
      />
    </div>
  );
}
