import { createContext } from 'react';
import type { NavigateFunction } from 'react-router-dom';
import {
  ViewProtocolError,
  type Artifact,
  type ClioRepository,
  type ViewOpenTarget,
} from '@clio/core/v3';
import { artifactDetailVersionEntity } from '@/lib/session-artifacts';
import { sessionPath } from '../../session-path';
import type { ClioWorkbenchOpenRequest } from '../../workbench-open-request';
import { asViewFailure } from './failure';

/** Opens a tab of the workbench around this view; absent on a page that has no workbench. */
export const WorkbenchOpen = createContext<
  ((request: ClioWorkbenchOpenRequest, workspaceId?: string) => void) | undefined
>(undefined);

export interface OpenPlaces {
  repository: ClioRepository;
  workspaceId: string;
  /** The conversation the view is in. */
  sessionId: string | null;
  /** The connection, for the address of a conversation. */
  scope: string;
  openTab: ((request: ClioWorkbenchOpenRequest, workspaceId?: string) => void) | undefined;
  navigate: NavigateFunction;
  artifacts: Readonly<Record<string, Artifact>>;
}

async function openConversation(places: OpenPlaces, id: string): Promise<void> {
  const session = await places.repository.session(id, places.workspaceId);
  await places.navigate(sessionPath(session, places.scope));
}

/** `clio/open`: something of CLIO's the page links to. */
export async function openTarget(target: ViewOpenTarget, places: OpenPlaces): Promise<object> {
  const { openTab, workspaceId } = places;
  const session = 'conversation' in target ? target.conversation : undefined;
  const sessionId = session ?? places.sessionId ?? undefined;
  try {
    if (target.kind === 'conversation') {
      await openConversation(places, target.id);
      return {};
    }
    if (target.kind === 'question') {
      // CLIO's own card asks it, in the conversation it was asked in.
      if (!sessionId) throw new ViewProtocolError('not_found', 'Name the question’s conversation.');
      await openConversation(places, sessionId);
      return {};
    }
    if (!openTab)
      throw new ViewProtocolError('unavailable', 'There is no workbench here to open it in.');
    switch (target.kind) {
      case 'file': {
        const { path, line, locator, page } = target;
        openTab({ kind: 'workspace-file', path, line, locator, page }, workspaceId);
        return {};
      }
      case 'folder':
        openTab({ kind: 'workspace-folder', path: target.path }, workspaceId);
        return {};
      case 'artifact': {
        const artifact =
          places.artifacts[target.id] ??
          artifactDetailVersionEntity(
            await places.repository.artifactDetail(target.id),
            target.id,
            sessionId ?? '',
          );
        openTab({ kind: 'artifact', artifact });
        return {};
      }
      case 'call':
        openTab({ kind: 'tool-call', callId: target.id, sessionId, label: target.id });
        return {};
      case 'run':
      case 'task':
        openTab({ kind: 'run', handle: target.id, sessionId });
        return {};
    }
  } catch (error) {
    throw asViewFailure(error);
  }
}
