import { TransportError } from '@clio/core/v3';
import { useMutation } from '@tanstack/react-query';
import { useState } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { useRepository } from '@/hooks/use-repository';
import { formatSignInError } from '@/lib/credential-location';
import { ph, t } from '@lingui/core/macro';

export interface BlockingTurnInfo {
  session_id: string;
  session_title: string;
  workspace_id?: string;
  has_children?: boolean;
  child_count?: number;
  cancel_path?: string;
}

/** Extract blocking active turns from an `active_turns_blocking` HTTP 409 error. */
// oxlint-disable-next-line react/only-export-components
export function extractBlockingTurns(error: unknown): BlockingTurnInfo[] {
  if (!error || typeof error !== 'object') return [];
  const code =
    error instanceof TransportError
      ? error.code
      : (error as { code?: unknown }).code;
  if (code !== 'active_turns_blocking') return [];
  const details =
    error instanceof TransportError
      ? error.details
      : (error as { details?: unknown }).details;
  if (!details || typeof details !== 'object') return [];
  const raw = (details as { blocking_turns?: unknown }).blocking_turns;
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry): BlockingTurnInfo[] => {
    if (!entry || typeof entry !== 'object') return [];
    const item = entry as Record<string, unknown>;
    const sessionId = typeof item.session_id === 'string' ? item.session_id.trim() : '';
    if (!sessionId) return [];
    return [
      {
        session_id: sessionId,
        session_title:
          typeof item.session_title === 'string' ? item.session_title.trim() : '',
        workspace_id:
          typeof item.workspace_id === 'string' ? item.workspace_id : undefined,
        has_children: Boolean(item.has_children),
        child_count: typeof item.child_count === 'number' ? item.child_count : 0,
        cancel_path:
          typeof item.cancel_path === 'string' ? item.cancel_path : undefined,
      },
    ];
  });
}

/** Sign-in or data-access error alert with Stop actions when active turns block the change. */
export function SignInErrorAlert({
  error,
  fallback,
  className,
}: {
  error: unknown;
  fallback?: string;
  className?: string;
}) {
  const repository = useRepository();
  const [stoppedIds, setStoppedIds] = useState<string[]>([]);
  const stopTurn = useMutation({
    mutationFn: async (sessionId: string) => {
      await repository.cancelSession(sessionId, undefined, 'keep');
      return sessionId;
    },
    onSuccess: (sessionId) => {
      setStoppedIds((prev) => (prev.includes(sessionId) ? prev : [...prev, sessionId]));
    },
  });

  if (!error) return null;
  const message = formatSignInError(error, fallback);
  const blockingTurns = extractBlockingTurns(error);
  if (!message && blockingTurns.length === 0) return null;

  return (
    <div role="alert" className={className ? `space-y-2 ${className}` : 'space-y-2'}>
      {message ? <p className="text-sm text-destructive">{message}</p> : null}
      {blockingTurns.length > 0 ? (
        <ul className="space-y-1.5 rounded-md border border-destructive/30 bg-destructive/5 p-2.5 text-sm">
          {blockingTurns.map((turn) => {
            const label = turn.session_title || turn.session_id;
            const stopping =
              stopTurn.isPending && stopTurn.variables === turn.session_id;
            const stopped = stoppedIds.includes(turn.session_id);
            return (
              <li
                key={turn.session_id}
                className="flex flex-wrap items-center justify-between gap-2"
              >
                <span className="min-w-0 truncate font-medium text-foreground">
                  {label}
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={stopping || stopped}
                  onClick={() => stopTurn.mutate(turn.session_id)}
                >
                  {stopping
                    ? t`Stopping…`
                    : stopped
                      ? t`Stopped — try again`
                      : t`Stop ${ph({ title: label })}`}
                </Button>
              </li>
            );
          })}
          {stopTurn.error ? (
            <li className="text-xs text-destructive">
              {formatSignInError(stopTurn.error, t`Could not stop the active turn.`)}
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}
