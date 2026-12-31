import type { Artifact, ClioRepository } from '@clio/core/v3';
import { useEffect } from 'react';
import { toast } from 'sonner';
import type { ClioWorkbenchOpenRequest } from '@/components/clio/workbench';
import { useAskedPluginTab } from '@/hooks/use-asked-plugin-tab';
import {
  activeA2uiOpenViewRuntime,
  requestViewSelection,
  setActiveA2uiOpenViewRuntime,
  type A2uiOpenViewRuntime,
} from '@/lib/a2ui/open-view';
import type { ViewSelection } from '@clio/view-kit/a2ui/view-selection';
import { artifactDetailVersionEntity } from '@/lib/session-artifacts';
import { subscribeWorkbenchReveal } from '@/lib/streaming/workbench-reveal';
import { ph, t } from '@lingui/core/macro';

type OpenViewRepository = Pick<ClioRepository, 'artifactDetail' | 'dashboard'>;

/** Open a saved dashboard of any conversation of the workspace, as published ones open. */
async function openDashboard(
  repository: OpenViewRepository,
  artifactId: string,
  selection: ViewSelection | undefined,
  openArtifact: (artifact: Artifact) => void,
): Promise<void> {
  const detail = await repository.artifactDetail(artifactId);
  const owner = detail.resolved.producer.session_id;
  if (detail.resolved.producer.designation !== 'dashboard-report' || typeof owner !== 'string') {
    toast.error(t`That artifact is not a saved dashboard.`);
    return;
  }
  if (selection) {
    const report = await repository.dashboard(owner, artifactId);
    requestViewSelection(owner, report.surface.id, selection);
  }
  openArtifact(artifactDetailVersionEntity(detail, artifactId, owner));
}

/**
 * Registers the `openView` catalog function's runtime for the viewed conversation,
 * for as long as the workspace page that calls it stays mounted.
 */
export function useOpenViewRuntime(
  repository: OpenViewRepository,
  openArtifact: (artifact: Artifact) => void,
): void {
  useEffect(() => {
    const runtime: A2uiOpenViewRuntime = {
      openView: (view, selection) => {
        const artifactId = /^artifact:\/\/(artifact_[A-Za-z0-9_-]+)$/u.exec(view)?.[1];
        if (!artifactId) {
          // A study's view, named by its entry in a surface made before studies were a plugin's.
          toast.error(t`Open this view from the tab of its study.`);
          return;
        }
        const opened = openDashboard(repository, artifactId, selection, openArtifact);
        opened.catch((error: unknown) =>
          toast.error(
            t`The view could not be opened: ${ph({ reason: error instanceof Error ? error.message : String(error) })}`,
          ),
        );
      },
    };
    setActiveA2uiOpenViewRuntime(runtime);
    return () => {
      if (activeA2uiOpenViewRuntime() === runtime) setActiveA2uiOpenViewRuntime(undefined);
    };
  }, [repository, openArtifact]);
}

/**
 * Listens for agent-requested `workbench.reveal` events on the active session stream
 * and opens the named browser tab, workspace file/folder, or artifact for the person, never in
 * the place of a tab they are using (`use-open-for-person.ts`). A plugin's new tab comes the
 * same way.
 */
export function useWorkbenchRevealRuntime(
  repository: Pick<ClioRepository, 'artifactDetail'>,
  sessionId: string,
  workspaceId: string,
  reveal: (request: ClioWorkbenchOpenRequest, options?: { byAgent?: boolean }) => void,
): void {
  useAskedPluginTab(sessionId, reveal);
  useEffect(() => {
    const show = (request: ClioWorkbenchOpenRequest) => reveal(request, { byAgent: true });
    return subscribeWorkbenchReveal((payload) => {
      if (payload.kind === 'browser') {
        show({
          kind: 'browser',
          pageId: payload.page_id,
          sessionId: payload.session_id || sessionId,
          label: payload.label,
        });
        return;
      }
      if (payload.kind === 'workspace-file') {
        show({
          kind: 'workspace-file',
          path: payload.path,
          workspaceId: payload.workspace_id || workspaceId,
          line: payload.line,
          find: payload.find,
        });
        return;
      }
      if (payload.kind === 'workspace-folder') {
        show({
          kind: 'workspace-folder',
          path: payload.path,
          workspaceId: payload.workspace_id || workspaceId,
        });
        return;
      }
      if (payload.kind === 'artifact') {
        repository
          .artifactDetail(payload.artifact_id)
          .then((detail) => {
            const owner =
              typeof detail.resolved.producer.session_id === 'string'
                ? detail.resolved.producer.session_id
                : sessionId;
            const artifact = artifactDetailVersionEntity(detail, payload.artifact_id, owner);
            show({ kind: 'artifact', artifact });
          })
          .catch((error: unknown) =>
            toast.error(
              t`The view could not be opened: ${ph({ reason: error instanceof Error ? error.message : String(error) })}`,
            ),
          );
      }
    });
  }, [repository, sessionId, workspaceId, reveal]);
}
