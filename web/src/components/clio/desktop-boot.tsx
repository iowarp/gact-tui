import { brand } from '@brand';
import { ArrowUpIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { vocab, welcomePlaceholder } from '@/lib/brand-vocabulary';
import { STARTUP_STEP_OF, type DesktopBootStage } from '@/lib/desktop-boot-stage';
import {
  describeInstallProgress,
  type RuntimeInstallProgress,
} from '@/lib/runtime-install-progress';
import { inTauri } from '@/lib/transport/tauri-runtime';
import {
  queueStartupMessage,
  setStartupMessageText,
  useStartupMessage,
} from '@/lib/startup-first-message';
import { NewConversationDraft } from './new-conversation-draft';
import { IconButton } from './primitives/icon-button';
import { LocalStartupSteps } from './local-startup-steps';
import { useStartupLog } from './use-startup-log';
import { t, ph } from '@lingui/core/macro';

const STAGE_DETAIL: Record<DesktopBootStage, string> = {
  checking_existing: t`Looking for a local ${ph({ agent: vocab.agent })} service`,
  installing_runtime: t`Preparing ${ph({ agent: vocab.agent })} for first use`,
  starting_service: t`Loading the bundled scientific workspace`,
  opening_workspace: t`Restoring your local workspace`,
};

/**
 * The local startup page. It opens like a new conversation: the greeting and a composer
 * that takes the first message at once and sends it when the local service is ready.
 * Below it, what is starting, as status lines, with the tool output in Startup details.
 */
export function DesktopBoot({
  detail,
  failure,
  install,
  stage,
}: {
  /** What the service says it is still loading, in place of the stage's own detail. */
  detail?: string;
  /** The local service stopped at `stage`; the typed message stays in the composer. */
  failure?: { message: string; onConnectElsewhere: () => void; onRetry?: () => void };
  /** A first-use install's progress (download MB, unpacking, packages), under its step. */
  install?: RuntimeInstallProgress;
  stage: DesktopBootStage;
}) {
  const log = useStartupLog(inTauri(), true);
  const installing = !failure && stage === 'installing_runtime' && install !== undefined;
  const now = useSecondClock(installing);
  const progress = installing ? describeInstallProgress(install, now) : undefined;
  return (
    <main className="relative grid h-full min-h-0 overflow-y-auto bg-background text-foreground">
      <div className="flex min-h-0 flex-col items-center justify-center px-4 py-12">
        <NewConversationDraft
          setup={
            <span>
              {failure
                ? t`${ph({ agent: vocab.agent })} could not start on this computer. Your message is kept.`
                : t`${ph({ agent: vocab.agent })} is starting on this computer. You can type now.`}
            </span>
          }
        >
          <StartupComposer failed={Boolean(failure)} />
        </NewConversationDraft>
        <section className="mt-8 flex w-full max-w-[420px] flex-col">
          <h2 className="m-0 mb-2 font-heading text-menu font-medium text-muted-foreground">
            {failure
              ? t`Local ${ph({ agent: vocab.agent })} could not start`
              : t`Starting local ${ph({ agent: vocab.agent })}`}
          </h2>
          <LocalStartupSteps
            current={STARTUP_STEP_OF[stage]}
            detail={failure ? undefined : (detail ?? STAGE_DETAIL[stage])}
            failed={Boolean(failure)}
            log={log}
            progress={progress}
            running={!failure}
          />
          {failure ? (
            <div className="mt-3 flex flex-col gap-3">
              <p role="alert" className="m-0 text-menu break-words text-destructive">
                {failure.message}
              </p>
              <div className="flex flex-wrap gap-2">
                {failure.onRetry ? (
                  <Button onClick={failure.onRetry} size="sm" type="button">
                    {t`Try again`}
                  </Button>
                ) : null}
                <Button onClick={failure.onConnectElsewhere} size="sm" type="button" variant="ghost">
                  {t`Connect by address`}
                </Button>
              </div>
            </div>
          ) : null}
        </section>
      </div>
    </main>
  );
}

/**
 * The first message, typed before the service is ready. Send (or Enter) keeps it to
 * send once the service answers; the status says so in words, and "Don't send" takes
 * it back. Nothing here waits on the service, so typing works from the first frame.
 */
function StartupComposer({ failed = false }: { failed?: boolean }) {
  const message = useStartupMessage();
  const sendable = message.text.trim().length > 0;
  return (
    <form
      className="mx-auto flex w-full flex-col rounded-[12px] border border-input bg-background pt-[14px] pr-[10px] pb-[8px] pl-[14px] focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50"
      onSubmit={(event) => {
        event.preventDefault();
        if (sendable) queueStartupMessage(true);
      }}
    >
      <textarea
        aria-label={t`Ask ${ph({ name: brand.name })}`}
        // The startup page opens with the cursor in the composer.
        // eslint-disable-next-line jsx-a11y/no-autofocus
        autoFocus
        className="field-sizing-content max-h-48 min-h-6 w-full resize-none border-0 bg-transparent p-0 text-ui leading-6 outline-none placeholder:text-muted-foreground"
        onChange={(event) => setStartupMessageText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
          event.preventDefault();
          if (sendable) queueStartupMessage(true);
        }}
        placeholder={welcomePlaceholder()}
        rows={1}
        value={message.text}
      />
      <div className="mt-3 flex min-h-[30px] items-center gap-2">
        <p role="status" className="m-0 min-w-0 flex-1 truncate text-menu text-muted-foreground">
          {failed
            ? message.queued
              ? t`Sends once ${ph({ agent: vocab.agent })} starts`
              : t`Not started`
            : message.queued
              ? t`Sends when ${ph({ agent: vocab.agent })} is ready`
              : t`Starting…`}
        </p>
        {message.queued ? (
          <Button
            onClick={() => queueStartupMessage(false)}
            size="sm"
            type="button"
            variant="ghost"
          >
            {t`Don't send`}
          </Button>
        ) : null}
        <IconButton
          className="size-7 shrink-0 rounded-[8px] border-0 bg-foreground/10 text-foreground hover:bg-foreground/15 hover:text-foreground disabled:bg-foreground/5 disabled:text-muted-foreground disabled:opacity-100 [&_svg:not([class*=size-])]:size-3.5"
          disabled={!sendable || message.queued}
          icon={<ArrowUpIcon />}
          label={t`Send when ready`}
          tooltipSide="top"
          type="submit"
        />
      </div>
    </form>
  );
}
/** The time, re-read every second while `running`. */
function useSecondClock(running: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);
  return now;
}
