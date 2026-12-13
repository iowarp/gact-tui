import type { InfrastructureDependency } from '@clio/core/v3';
import { useMutation } from '@tanstack/react-query';
import { useMemo } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { useRepository } from '@/hooks/use-repository';
import { RetryIcon } from '@/lib/icon-vocabulary';
import { preparationReasonSentence } from '@/lib/mcp-preparation';
import { cn } from '@/lib/utils';
import { useLiveStore } from '@/store/live-store';
import { ph, t } from '@lingui/core/macro';
import { isBackgroundDependency } from './infrastructure-preparation-label';
import { StatusIndicator } from './primitives/status-indicator';

function dependencyLabel(dependency: InfrastructureDependency): {
  statusWord: string;
  text: string;
  hint: string;
  failed: boolean;
} {
  const name = dependency.title;
  if (dependency.state === 'failed') {
    const reason = preparationReasonSentence(dependency.reason);
    return {
      statusWord: t`Couldn’t start`,
      text: t`${ph({ name })} couldn’t start`,
      hint: reason || t`${ph({ name })} couldn’t start in the background. Retry to prepare it again.`,
      failed: true,
    };
  }
  if (dependency.state === 'retrying' || dependency.phase === 'retry') {
    const reason = preparationReasonSentence(dependency.reason);
    return {
      statusWord: t`Retrying`,
      text: t`Retrying ${ph({ name })}`,
      hint:
        reason ||
        t`Retrying ${ph({ name })} in the background. Its tools will be ready when it finishes.`,
      failed: false,
    };
  }
  if (dependency.phase === 'provision') {
    return {
      statusWord: t`Installing`,
      text: t`Installing ${ph({ name })}`,
      hint: t`Installing ${ph({ name })} in the background. Its tools will be ready when it finishes.`,
      failed: false,
    };
  }
  if (dependency.phase === 'connect') {
    return {
      statusWord: t`Connecting`,
      text: t`Connecting ${ph({ name })}`,
      hint: t`Connecting ${ph({ name })} in the background. Its tools will be ready when it finishes.`,
      failed: false,
    };
  }
  if (dependency.phase === 'launch') {
    return {
      statusWord: t`Starting`,
      text: t`Starting ${ph({ name })}`,
      hint: t`Starting ${ph({ name })} in the background. Its tools will be ready when it finishes.`,
      failed: false,
    };
  }
  return {
    statusWord: t`Loading`,
    text: t`Loading ${ph({ name })}`,
    hint: t`Preparing ${ph({ name })} in the background. Its tools will be ready when it finishes.`,
    failed: false,
  };
}

/**
 * Small, non-blocking status strip for MCP servers preparing or failed in the
 * background while the conversation keeps running.
 */
export function BackgroundMcpStatus({ sessionId }: { sessionId: string }) {
  const infrastructure = useLiveStore((state) => state.entities.infrastructure);
  const sessionState = useLiveStore((state) => state.entities.sessions[sessionId]?.state);
  const hasActiveTurn = useLiveStore((state) => Boolean(state.entities.active_turns[sessionId]));
  const sessionRunning = sessionState === 'running' || sessionState === 'queued' || hasActiveTurn;
  const repository = useRepository();

  const items = useMemo(() => {
    const list = Object.values(infrastructure).filter(
      (item) =>
        item.session_id === sessionId &&
        isBackgroundDependency(item) &&
        item.state !== 'ready' &&
        // Speculative background warmups on an idle/finished conversation stay quiet;
        // surface active spinners only while the conversation is running, and keep failures retryable.
        (sessionRunning || item.state === 'failed'),
    );
    list.sort((left, right) => {
      const leftFailed = left.state === 'failed' ? 0 : 1;
      const rightFailed = right.state === 'failed' ? 0 : 1;
      if (leftFailed !== rightFailed) return leftFailed - rightFailed;
      return left.title.localeCompare(right.title);
    });
    return list;
  }, [infrastructure, sessionId, sessionRunning]);

  const retry = useMutation({
    mutationFn: (dependency: InfrastructureDependency) =>
      repository.reconnectSessionMcpServer(sessionId, dependency.namespace),
    onSuccess: (_data, dependency) => {
      toast.success(t`Preparing ${ph({ name: dependency.title })} again`);
    },
    onError: (error) => {
      toast.error(error instanceof Error ? error.message : t`Couldn’t retry server`);
    },
  });

  if (items.length === 0) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      data-slot="background-mcp-status"
      className="mx-auto mb-1.5 flex w-full max-w-4xl flex-wrap items-center gap-x-2 gap-y-1 text-meta text-muted-foreground"
    >
      {items.map((item) => {
        const info = dependencyLabel(item);
        const retryingNow = retry.isPending && retry.variables?.id === item.id;
        return (
          <div
            key={item.id}
            data-slot="background-mcp-item"
            data-state={item.state}
            data-hint={info.hint}
            className={cn(
              'inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-md border px-2 py-0.5 transition-colors',
              info.failed
                ? 'border-destructive/30 bg-destructive/5 text-foreground'
                : 'border-border/70 bg-surface/80 text-muted-foreground',
            )}
          >
            <StatusIndicator
              display="column"
              hoverName={false}
              label={info.statusWord}
              mark="compact"
              tone={info.failed ? 'error' : 'running'}
            />
            <span className="min-w-0 break-words leading-tight">{info.text}</span>
            {info.failed ? (
              <Button
                type="button"
                size="xs"
                variant="ghost"
                disabled={retryingNow}
                data-hint={t`Retry preparing ${ph({ name: item.title })}`}
                className="h-5 shrink-0 cursor-pointer gap-1 px-1.5 text-meta text-foreground hover:bg-hover"
                onClick={() => retry.mutate(item)}
              >
                <RetryIcon aria-hidden="true" className="size-3" />
                <span>{retryingNow ? t`Retrying…` : t`Retry`}</span>
              </Button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
