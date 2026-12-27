import { useLayoutEffect, useRef, type PropsWithChildren } from 'react';
import { useMatch } from 'react-router-dom';
import { connectionIdentityKey } from '@/lib/connection-scope';
import { useConnectionSettings } from '@/providers/connection-provider';
import { usePromptInputController, useProviderAttachments } from './prompt-input';

/**
 * Clears an in-progress composer draft (attachments + typed text) when the route moves from
 * one workspace/session pair (or connection identity) to a DIFFERENT one, so a draft never leaks
 * into the wrong session or account.
 *
 * The route pattern mirrors the workspace session route declared in App.tsx
 * (`/workspaces/:workspaceId/sessions/:sessionId`); matching it with react-router's own
 * `useMatch` — instead of a hand-rolled regex — keeps param extraction on the same rules the
 * router itself uses for that route.
 */
export function ComposerDraftSessionBoundary({ children }: PropsWithChildren) {
  const { settings } = useConnectionSettings();
  const scope = connectionIdentityKey(settings);
  const match = useMatch('/workspaces/:workspaceId/sessions/:sessionId');
  const draftMatch = useMatch('/workspaces/:workspaceId/new');
  const sessionKey = match
    ? `${scope}:session:${match.params.workspaceId}:${match.params.sessionId}`
    : draftMatch
      ? `${scope}:draft:${draftMatch.params.workspaceId}`
      : undefined;
  const lastSessionKey = useRef<string | undefined>(undefined);
  const lastScope = useRef<string>(scope);
  const { clear: clearAttachments } = useProviderAttachments();
  const {
    textInput: { clear: clearInput },
  } = usePromptInputController();

  useLayoutEffect(() => {
    if (lastScope.current !== scope) {
      clearAttachments();
      clearInput();
      lastScope.current = scope;
      lastSessionKey.current = sessionKey;
      return;
    }
    // A presentation-only draft is discarded as soon as its route is left.
    if (lastSessionKey.current?.includes(':draft:') && lastSessionKey.current !== sessionKey) {
      clearAttachments();
      clearInput();
      lastSessionKey.current = sessionKey;
    }
    if (!sessionKey) return;
    if (lastSessionKey.current && lastSessionKey.current !== sessionKey) {
      clearAttachments();
      clearInput();
    }
    lastSessionKey.current = sessionKey;
  }, [clearAttachments, clearInput, scope, sessionKey]);

  return children;
}
