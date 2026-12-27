import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { connectionScope } from '@/lib/connection-scope';
import { memoryQueryKeys } from '@/lib/memory-cache';
import {
  isSilentMemoryOrigin,
  memoryEventRoute,
  subscribeMemoryChange,
  type MemoryChangeEvent,
} from '@/lib/streaming/memory-events';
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

/**
 * Refresh Memory views and notify on live `memory.changed` events dispatched
 * by the single app-wide `/v1/events` stream (`AuthLiveStreamSubscriber`).
 */
export function MemoryEventNotification() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { getCurrentSettings } = useConnectionSettings();

  useEffect(() => {
    return subscribeMemoryChange((event) => {
      const currentScope = connectionScope(getCurrentSettings());
      const targetScope = event.scope ?? currentScope;
      void queryClient.invalidateQueries({ queryKey: memoryQueryKeys.root(targetScope) });
      if (event.scope && event.scope !== currentScope) return;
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
  }, [getCurrentSettings, navigate, queryClient]);

  return null;
}
