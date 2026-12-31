import { useSyncExternalStore } from 'react';
import { MicIcon } from 'lucide-react';
import { Button } from '@clio/view-kit/react/button';
import { TooltipProvider } from '@clio/view-kit/react/tooltip';
import { vocab } from '@/lib/brand-vocabulary';
import { voiceDictationController } from '@/lib/voice/session';
import { VoiceListeningControls } from '../voice-button';
import { t } from '@lingui/core/macro';

const { agent } = vocab;

/**
 * That CLIO listens for this view, above the page: the message box's own level meter, time and
 * Discard. The view may cover the message box, and the page cannot draw here.
 */
export function PageListening({ sends }: { sends: boolean }) {
  const { bars, elapsedSeconds, phase } = useSyncExternalStore(
    voiceDictationController.subscribe,
    voiceDictationController.getSnapshot,
  );
  const finishing = phase === 'finishing';
  return (
    <div
      aria-label={t`${agent} is listening`}
      className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border bg-card px-3 py-1.5 text-xs"
      data-slot="view-listening"
      role="group"
    >
      <span className="flex min-w-40 flex-1 items-center gap-2 text-foreground" role="status">
        <MicIcon aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
        {sends
          ? t`${agent} is listening. What you say is sent when you stop.`
          : t`${agent} is listening. What you say waits in the message box.`}
      </span>
      <span className="flex shrink-0 items-center gap-1.5">
        <TooltipProvider>
          <VoiceListeningControls
            elapsedMs={elapsedSeconds * 1000}
            finishing={finishing}
            levels={bars}
            onDiscard={() => void voiceDictationController.discard()}
          />
        </TooltipProvider>
        <Button
          disabled={finishing}
          onClick={() => void voiceDictationController.finish()}
          size="xs"
        >
          {t`Done`}
        </Button>
      </span>
    </div>
  );
}
