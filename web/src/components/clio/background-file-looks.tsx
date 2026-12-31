import { Suspense, useEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { useRepository } from '@/hooks/use-repository';
import {
  BackgroundLookContext,
  backgroundLooks,
  endBackgroundLook,
  subscribeBackgroundLooks,
  type BackgroundFileLook,
} from './background-file-look';
import { WorkspaceFileView } from './resource-viewers';
import { WorkbenchTabErrorBoundary } from './workbench-tab-error-boundary';

/** How long a file may take to be drawn. The agent waits a little longer. */
const DRAWN_WITHIN_MS = 60_000;

function DrawnForLook({ look }: { look: BackgroundFileLook }) {
  const repository = useRepository();
  const answered = useRef(false);
  const held = useMemo(
    () => ({
      maxSide: look.max_side,
      answer: (body: Parameters<typeof repository.postFileViewLook>[3]) => {
        if (answered.current) return;
        answered.current = true;
        void repository
          .postFileViewLook(look.session_id, look.view_id, look.call_id, body)
          // Another window of the conversation may have answered first.
          .catch((error: unknown) => console.warn('The picture was not delivered:', error))
          .finally(() => endBackgroundLook(look.call_id));
      },
    }),
    [look, repository],
  );
  const fail = held.answer;
  useEffect(() => {
    const timer = setTimeout(
      () =>
        fail({
          error: {
            reason: 'view_not_drawn',
            // i18n-ignore: error returned to the agent's look_at_view result
            message: `The app did not draw the file within ${DRAWN_WITHIN_MS / 1000} s.`,
          },
        }),
      DRAWN_WITHIN_MS,
    );
    return () => clearTimeout(timer);
  }, [fail]);
  return (
    <BackgroundLookContext.Provider value={held}>
      <WorkbenchTabErrorBoundary label={look.path} onClose={() => endBackgroundLook(look.call_id)}>
        <Suspense fallback={null}>
          <WorkspaceFileView
            path={look.path}
            sessionId={look.session_id}
            workspaceId={look.workspaceId}
          />
        </Suspense>
      </WorkbenchTabErrorBoundary>
    </BackgroundLookContext.Provider>
  );
}

/** The files the agent looks at in this conversation that no tab shows, drawn off screen. */
export function BackgroundFileLooks({ sessionId }: { sessionId: string }) {
  const looks = useSyncExternalStore(subscribeBackgroundLooks, backgroundLooks, backgroundLooks);
  const mine = looks.filter((look) => look.session_id === sessionId);
  if (!mine.length) return null;
  return createPortal(
    mine.map((look) => (
      <div
        aria-hidden="true"
        className="fixed top-0 left-[-10000px] h-[600px] w-[800px] overflow-hidden bg-background"
        data-slot="background-file-look"
        inert
        key={look.call_id}
      >
        <DrawnForLook look={look} />
      </div>
    )),
    document.body,
  );
}
