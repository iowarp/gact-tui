import { ShieldAlertIcon, ShieldCheckIcon, SquareTerminalIcon } from 'lucide-react';
import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { useCodeTransport } from '@/hooks/use-code-transport';
import { useSessionTerminal } from '@/hooks/use-session-terminal';
import { RetryIcon } from '@/lib/icon-vocabulary';
import { cn } from '@/lib/utils';
import { t } from '@lingui/core/macro';

/** The session's server shell in the shared workbench. */
export function SessionTerminalPane({
  sessionId,
  className,
}: {
  sessionId: string;
  className?: string;
}) {
  const { transport } = useCodeTransport();
  const container = useRef<HTMLDivElement>(null);
  const [generation, setGeneration] = useState(0);
  const [failure, setFailure] = useState<string>();
  const state = useSessionTerminal(sessionId, container, generation);
  const info = state.kind === 'ready' || state.kind === 'exited' ? state.info : undefined;
  const FenceIcon = info?.confined ? ShieldCheckIcon : ShieldAlertIcon;
  const status =
    state.kind === 'connecting'
      ? state.disconnectCode
        ? t`Reconnecting`
        : t`Connecting`
      : state.kind === 'ready'
        ? t`Running`
        : state.kind === 'exited'
          ? state.exitCode === null
            ? t`Ended`
            : t`Exited ${state.exitCode}`
          : t`Unavailable`;

  return (
    <section
      aria-label={t`Terminal`}
      className={cn('flex min-h-0 flex-col bg-card', className)}
      data-session-terminal={state.kind}
    >
      <div className="flex items-center gap-2 border-b border-border px-3 py-1 text-xs">
        <SquareTerminalIcon
          aria-hidden="true"
          className="size-3.5 shrink-0 text-muted-foreground"
        />
        <span className="shrink-0 font-semibold text-foreground">{t`Terminal`}</span>
        {info ? (
          <span className="min-w-0 truncate font-mono text-[11px] text-muted-foreground">
            {info.cwd}
          </span>
        ) : null}
        {info ? (
          <span
            className={cn(
              'inline-flex shrink-0 items-center gap-1 text-[11px]',
              info.confined ? 'text-muted-foreground' : 'text-warning',
            )}
            data-hint={info.confined ? info.sandbox_mechanism : info.sandbox_reason}
          >
            <FenceIcon aria-hidden="true" className="size-3" />
            {info.confined ? t`Fenced` : t`Not fenced`}
          </span>
        ) : null}
        <span className="ml-auto shrink-0 text-[11px] text-muted-foreground">{status}</span>
        <Button
          aria-label={
            state.kind === 'ready' ? t`End shell and start a new one` : t`Start a new shell`
          }
          className="size-6 shrink-0"
          onClick={() =>
            void (async () => {
              setFailure(undefined);
              try {
                if (state.kind === 'ready')
                  await transport.request({
                    method: 'DELETE',
                    path: `/v1/sessions/${encodeURIComponent(sessionId)}/terminal`,
                    decode: () => undefined,
                  });
                setGeneration((value) => value + 1);
              } catch (err) {
                setFailure(err instanceof Error ? err.message : String(err));
              }
            })()
          }
          size="icon"
          type="button"
          variant="ghost"
        >
          <RetryIcon aria-hidden="true" className="size-3" />
        </Button>
      </div>
      {state.kind === 'failed' || failure ? (
        <p className="px-3 py-1.5 text-xs text-destructive" role="alert">
          {failure ?? (state.kind === 'failed' ? `${state.message} (${state.reason})` : '')}
        </p>
      ) : state.kind === 'ready' && state.notice ? (
        <p className="px-3 py-1.5 text-xs text-warning" role="status">
          {`${state.notice.message} (${state.notice.reason})`}
        </p>
      ) : null}
      <div className="min-h-0 flex-1 overflow-hidden px-2 pt-1" ref={container} />
    </section>
  );
}
