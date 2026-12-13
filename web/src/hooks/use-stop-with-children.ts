import type { StopChildren, StopScopeTask } from '@clio/core/v3';
import { useEffect, useRef, useState } from 'react';
import { useRepository } from './use-repository';

interface CancelMutation {
  mutate: (children?: StopChildren) => void;
  isPending: boolean;
}

/** Max wait for stopScope before falling back to cancelling the active turn immediately. */
const STOP_SCOPE_TIMEOUT_MS = 3_000;

/**
 * Stop for a conversation that may have started work (CLIO `stop-and-restart.md`).
 *
 * Nothing open: Stop ends the reply at once. Open work: the person chooses, in the
 * dialog, whether Stop also stops it. When the open work cannot be read (or takes too
 * long), Stop ends the reply only, as it always did, and the dialog is not shown.
 */
export function useStopWithChildren(sessionId: string, cancel: CancelMutation) {
  const repository = useRepository();
  const [open, setOpen] = useState<StopScopeTask[] | undefined>(undefined);
  const [checking, setChecking] = useState(false);
  const inFlightRef = useRef<{ controller: AbortController; sessionId: string } | null>(null);

  useEffect(() => {
    const active = inFlightRef.current;
    if (active && active.sessionId !== sessionId) {
      active.controller.abort();
      inFlightRef.current = null;
      setChecking(false);
      setOpen(undefined);
    }
  }, [sessionId]);

  useEffect(() => {
    return () => {
      inFlightRef.current?.controller.abort();
      inFlightRef.current = null;
    };
  }, []);

  const request = async () => {
    // A second click while checking open children aborts the probe and stops immediately.
    if (inFlightRef.current) {
      inFlightRef.current.controller.abort();
      inFlightRef.current = null;
      setChecking(false);
      cancel.mutate('keep');
      return;
    }
    const controller = new AbortController();
    inFlightRef.current = { controller, sessionId };
    setChecking(true);
    const timer = window.setTimeout(() => controller.abort(), STOP_SCOPE_TIMEOUT_MS);
    let tasks: StopScopeTask[] = [];
    let abortedBySecondClick = false;
    try {
      tasks = (await repository.stopScope(sessionId, controller.signal)).open_children;
    } catch (error) {
      if (inFlightRef.current === null) {
        abortedBySecondClick = true;
      } else {
        console.warn('stop_scope_unavailable', error);
      }
    } finally {
      window.clearTimeout(timer);
      if (inFlightRef.current?.controller === controller) {
        inFlightRef.current = null;
        setChecking(false);
      }
    }
    if (abortedBySecondClick) return;
    if (tasks.length === 0) cancel.mutate('keep');
    else setOpen(tasks);
  };

  const choose = (children: StopChildren) => {
    cancel.mutate(children);
    setOpen(undefined);
  };

  return {
    request,
    checking,
    dialog: {
      tasks: open ?? [],
      open: open !== undefined,
      pending: cancel.isPending,
      onStopAll: () => choose('stop'),
      onStopReply: () => choose('keep'),
      onOpenChange: (next: boolean) => {
        if (!next) setOpen(undefined);
      },
    },
  };
}
