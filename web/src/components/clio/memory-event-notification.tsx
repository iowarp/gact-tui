import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { useRepository } from '@/hooks/use-repository';
import { STREAM_RECONNECT_BASE_MS } from '@/lib/runtime-limits';
import {
  dispatchMemoryChangeFrame,
  isSilentMemoryOrigin,
  memoryEventRoute,
  subscribeMemoryChange,
  type MemoryChangeEvent,
} from '@/lib/streaming/memory-events';
import { abortableDelay, nextReconnectDelay } from '@/lib/streaming/reconnect';
import { useConnectionSettings } from '@/providers/connection-provider';
import { ph, t } from '@lingui/core/macro';

function memoryTitle(event: MemoryChangeEvent): string {
  if (event.description) return event.description;
  const slug = event.name.split('/').at(-1) ?? '';
  return slug ? slug.replaceAll('-', ' ') : '';
}

function notificationHeading(event: MemoryChangeEvent): string {
  const title = memoryTitle(event);
  switch (event.action) {
    case 'created':
      return title ? t`Memory created: ${ph({ title })}` : t`Memory created`;
    case 'updated':
      return title ? t`Memory updated: ${ph({ title })}` : t`Memory updated`;
    case 'refined':
    case 'merged':
      return title ? t`Memory refined: ${ph({ title })}` : t`Memory refined`;
    case 'forgotten':
      return title ? t`Memory forgotten: ${ph({ title })}` : t`Memory forgotten`;
    case 'proposed':
      return title ? t`Memory ready for review: ${ph({ title })}` : t`Memory ready for review`;
  }
}

/** Refresh Memory views and notify on live `memory.changed` events. */
export function MemoryEventNotification() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const repository = useRepository();
  const { credentialsReady, settings } = useConnectionSettings();

  useEffect(() => {
    return subscribeMemoryChange((event) => {
      void queryClient.invalidateQueries({ queryKey: ['memory'] });
      if (isSilentMemoryOrigin(event.origin)) return;
      const route = memoryEventRoute(event);
      toast.message(notificationHeading(event), {
        id: `memory-event:${event.id}`,
        description: event.factText,
        action: {
          label: event.action === 'proposed' ? t`Review` : t`View`,
          onClick: () => navigate(route),
        },
        duration: 8000,
      });
    });
  }, [navigate, queryClient]);

  useEffect(() => {
    if (!credentialsReady || !settings.endpoint) return;
    const controller = new AbortController();
    let cursor: string | undefined;
    let reconnectDelay = STREAM_RECONNECT_BASE_MS;

    const consume = async () => {
      while (!controller.signal.aborted) {
        try {
          const connectedAt = Date.now();
          let streamLive = false;
          for await (const frame of repository.stream(
            { connection_id: 'active' },
            cursor,
            controller.signal,
          )) {
            if (frame.cursor) cursor = frame.cursor;
            if (frame.eventName === 'stream.live') streamLive = true;
            reconnectDelay = STREAM_RECONNECT_BASE_MS;
            dispatchMemoryChangeFrame(frame, { live: streamLive, connectedAt });
          }
        } catch {
          if (controller.signal.aborted) break;
        }
        await abortableDelay(controller, reconnectDelay);
        reconnectDelay = nextReconnectDelay(reconnectDelay);
      }
    };

    void consume();
    return () => controller.abort();
  }, [credentialsReady, repository, settings.endpoint]);

  return null;
}
