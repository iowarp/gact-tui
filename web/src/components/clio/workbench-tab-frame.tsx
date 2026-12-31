import type { Artifact, SubagentRun, WorkspaceResource } from '@clio/core/v3';
import type { ReactNode } from 'react';
import { connectionScope } from '@/lib/connection-scope';
import { useConnectionSettings } from '@/providers/connection-provider';
import { FrameBackContext, type FrameBack } from '@clio/view-kit/react/frame-back';
import { WorkbenchOpen } from './plugin-view/requests/open';
import { WorkbenchTabId } from './plugin-view/unsaved';
import { PresentationNavigation } from './presentation-navigation';
import { RememberedViewScope, rememberedViewScope } from './remembered-view';
import type { SubagentOpenTarget } from './subagent-card';
import type { ClioWorkbenchOpenRequest } from './workbench-open-request';
import type { WorkbenchTab } from './workbench-shared';
import { WorkbenchTabErrorBoundary } from './workbench-tab-error-boundary';

/**
 * What surrounds the active tab's body: a failure stays inside the tab, links in
 * its content open through the workbench, and its frame bar gets Back to the list.
 * Its viewers keep their chosen views while it stays open (remembered-view.ts).
 */
export function WorkbenchTabFrame({
  artifacts,
  back,
  children,
  onClose,
  onOpen,
  onOpenSubagent,
  resources,
  sessionId,
  subagents,
  tab,
  workspaceId,
}: {
  artifacts: readonly Artifact[];
  back?: FrameBack;
  children: ReactNode;
  onClose: () => void;
  onOpen: (request: ClioWorkbenchOpenRequest, targetWorkspaceId?: string) => void;
  onOpenSubagent: (subagent: SubagentRun, target: SubagentOpenTarget) => void;
  resources: readonly WorkspaceResource[];
  sessionId: string;
  subagents: readonly SubagentRun[];
  tab: WorkbenchTab;
  workspaceId: string;
}) {
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  // A foreign workspace's tab opens its links in that workspace.
  const tabWorkspaceId = 'workspaceId' in tab ? tab.workspaceId : workspaceId;
  return (
    <WorkbenchTabErrorBoundary label={tab.label} onClose={onClose}>
      <PresentationNavigation.Provider
        value={{
          workspaceId: tabWorkspaceId,
          sessionId,
          artifacts: Object.fromEntries(artifacts.map((item) => [item.id, item])),
          resources: Object.fromEntries(resources.map((item) => [item.id, item])),
          subagents: Object.fromEntries(subagents.map((item) => [item.id, item])),
          onOpenFile: (path) => onOpen({ kind: 'workspace-file', path }, tabWorkspaceId),
          onOpenFolder: (path) => onOpen({ kind: 'workspace-folder', path }, tabWorkspaceId),
          onOpenFileReference: (path, location) =>
            onOpen({ ...location, kind: 'workspace-file', path }, tabWorkspaceId),
          onOpenPluginTab: (pluginTab, place) =>
            onOpen({ kind: 'plugin-tab', tab: pluginTab, place }, tabWorkspaceId),
          onOpenArtifact: (artifact) => onOpen({ kind: 'artifact', artifact }),
          onOpenResource: (resource) => onOpen({ kind: 'resource', resource }),
          onOpenSubagent,
        }}
      >
        <RememberedViewScope.Provider value={rememberedViewScope(scope, workspaceId, tab.id)}>
          <WorkbenchTabId.Provider value={tab.id}>
            <WorkbenchOpen.Provider value={onOpen}>
              <FrameBackContext.Provider value={back}>{children}</FrameBackContext.Provider>
            </WorkbenchOpen.Provider>
          </WorkbenchTabId.Provider>
        </RememberedViewScope.Provider>
      </PresentationNavigation.Provider>
    </WorkbenchTabErrorBoundary>
  );
}
