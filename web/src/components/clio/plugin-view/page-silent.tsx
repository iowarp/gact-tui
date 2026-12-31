import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { VolumeXIcon } from 'lucide-react';
import { Button } from '@clio/view-kit/react/button';
import { vocab } from '@/lib/brand-vocabulary';
import { inTauri } from '@/lib/transport/tauri-runtime';
import { t } from '@lingui/core/macro';

const { agent } = vocab;

/** Once it was read, no view says it again until the app starts anew. */
let read = false;

async function mediaMissing(): Promise<boolean> {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke<boolean>('view_media_missing');
}

/**
 * That the desktop app on this computer plays no sound or video: a Linux system without the
 * GStreamer plugins its web engine needs. A page only reads that its sound could not play.
 */
export function PageSilent() {
  const [dismissed, setDismissed] = useState(read);
  const missing = useQuery({
    queryKey: ['desktop-media-missing'],
    queryFn: mediaMissing,
    enabled: inTauri() && !dismissed,
    staleTime: Infinity,
    retry: false,
  });
  if (dismissed || !missing.data) return null;
  return (
    <div
      className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1.5 border-b border-border bg-card px-3 py-1.5 text-xs text-muted-foreground"
      data-slot="view-silent"
      role="status"
    >
      <span className="flex min-w-56 flex-1 items-start gap-2">
        <VolumeXIcon aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
        {t`Views play no sound or video on this computer: it lacks GStreamer’s “good” plugins. Install the package gst-plugins-good (gstreamer1.0-plugins-good on Debian and Ubuntu), then start ${agent} again.`}
      </span>
      <Button
        onClick={() => {
          read = true;
          setDismissed(true);
        }}
        size="xs"
        variant="outline"
      >
        {t`Dismiss`}
      </Button>
    </div>
  );
}
