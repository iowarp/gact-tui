import { useLayoutEffect, useRef, type PropsWithChildren } from 'react';
import { matchPath, useLocation } from 'react-router-dom';
import { connectionIdentityKey } from '@/lib/connection-scope';
import { useConnectionSettings } from '@/providers/connection-provider';
import { usePromptInputController, useProviderAttachments } from './prompt-input';

/**
 * Clears an in-progress composer draft (attachments + typed text) when the route moves from
 * one workspace/session pair (or connection identity) to a DIFFERENT one, so a draft never leaks
 * into the wrong session or account.
 *
 * Matches against the effective background pathname (when supplied by RouteErrorBoundary) using
 * react-router's `matchPath`, so overlays opened over a draft (Settings, in-app connect) do not
 * clear it while real departures still discard it immediately.
 */
export function ComposerDraftSessionBoundary({
  children,
  pathname,
}: PropsWithChildren<{ pathname?: string }>) {
  const { settings } = useConnectionSettings();
  const scope = connectionIdentityKey(settings);
  const routerLocation = useLocation();
  const activePathname = pathname ?? routerLocation.pathname;
  const match = matchPath('/workspaces/:workspaceId/sessions/:sessionId', activePathname);
  const draftMatch = matchPath('/workspaces/:workspaceId/new', activePathname);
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
