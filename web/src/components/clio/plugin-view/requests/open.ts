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
import { TRANSCRIPT_PAGE_SIZE } from '@/lib/runtime-limits';
import { messageForCall } from '../../science-log-model';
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

/** Open a conversation where it made a call. Pages back from its newest messages, one at a time. */
async function openAtCall(places: OpenPlaces, id: string, call: string): Promise<void> {
  const { repository, scope, workspaceId } = places;
  let before: string | undefined;
  for (;;) {
    const page = await repository.transcript(id, undefined, { limit: TRANSCRIPT_PAGE_SIZE, before });
    const tools = Object.fromEntries(page.tools.map((tool) => [tool.id, tool]));
    const message = messageForCall(page.messages, id, call, tools);
    if (message) {
      const anchor = `#message-${encodeURIComponent(message)}/activity-${encodeURIComponent(call)}`;
      if (window.location.hash === anchor) window.dispatchEvent(new HashChangeEvent('hashchange'));
      const session = await repository.session(id, workspaceId);
      await places.navigate(`${sessionPath(session, scope)}${anchor}`);
      return;
    }
    if (!page.next_cursor || page.next_cursor === before)
      throw new ViewProtocolError('not_found', 'That call is not in the conversation.');
    before = page.next_cursor;
  }
}

/** `clio/open`: something of CLIO's the page links to. */
export async function openTarget(target: ViewOpenTarget, places: OpenPlaces): Promise<object> {
  const { openTab, workspaceId } = places;
  const session = 'conversation' in target ? target.conversation : undefined;
  const sessionId = session ?? places.sessionId ?? undefined;
  try {
    if (target.kind === 'conversation') {
      if (target.call) await openAtCall(places, target.id, target.call);
      else await openConversation(places, target.id);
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
