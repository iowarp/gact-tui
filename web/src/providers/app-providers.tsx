import '@/lib/shortcuts/view-kit';
import { SESSION_CACHE_POLICY } from '@/lib/session-cache-retention';
import { resetA2uiClientCapabilities, setA2uiClientMetadataResolver } from '@clio/core/v3';
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type PropsWithChildren } from 'react';
import { AccessKeyDialog } from '@/components/clio/access-key-dialog';
import { ClioMotionProvider } from '@/components/clio/motion';
import { PendingDelegationGate } from '@/components/clio/auth-delegations-panel';
import { ShortcutSheetLauncher } from '@/components/clio/primitives/shortcut-sheet';
import { ProviderInstallMonitor } from '@/components/clio/provider-install-jobs';
import { TooltipProvider } from '@clio/view-kit/react/tooltip';
import { readRetryDelayMs, retryRead } from '@/lib/connection-attempt';
import { connectionScope } from '@/lib/connection-scope';
import { QUERY_STALE_TIME_MS } from '@/lib/runtime-limits';
import { useRepository } from '@/hooks/use-repository';
import { InteractiveReadinessBootstrap } from '@/hooks/use-interactive-readiness';
import { ConnectionProvider, useConnectionSettings } from './connection-provider';
import { AuthLiveStreamSubscriber } from './auth-live-stream-provider';
import { AppearanceProvider } from './appearance-provider';
import { ConversationDisplayProvider } from './conversation-display-provider';
import { NotificationPreferencesProvider } from './notification-preferences-provider';
import { VoiceSettingsProvider } from './voice-settings-provider';
import { HostThemePublisher } from '@/theme/host-theme-publisher';

function A2uiClientMetadataRegistrar() {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const scope = connectionScope(settings);
  const queryClient = useQueryClient();
  useEffect(() => {
    const dispose = setA2uiClientMetadataResolver(async (sessionId, signal) => {
      const { firstMessageMetadata } = await import('@/lib/a2ui/first-message-metadata');
      return firstMessageMetadata(repository, queryClient, sessionId, scope, signal);
    }, scope);
    return () => {
      dispose();
      resetA2uiClientCapabilities(undefined, scope);
    };
  }, [repository, queryClient, scope]);
  return null;
}

export function AppProviders({ children }: PropsWithChildren) {
  const [queryClient] = useState(
    () =>
      new QueryClient({
        defaultOptions: {
          queries: {
            retry: retryRead,
            retryDelay: readRetryDelayMs,
            staleTime: QUERY_STALE_TIME_MS,
            gcTime: SESSION_CACHE_POLICY.idleMs,
          },
          mutations: { retry: false },
        },
      }),
  );

  return (
    <QueryClientProvider client={queryClient}>
      <ConnectionProvider>
        <InteractiveReadinessBootstrap />
        <A2uiClientMetadataRegistrar />
        <AuthLiveStreamSubscriber />
        <AppearanceProvider>
          <HostThemePublisher />
          <NotificationPreferencesProvider>
            <VoiceSettingsProvider>
              <ConversationDisplayProvider>
                <ClioMotionProvider>
                  <TooltipProvider>
                    {children}
                    <ShortcutSheetLauncher />
                    <ProviderInstallMonitor />
                    <PendingDelegationGate />
                    <AccessKeyDialog />
                  </TooltipProvider>
                </ClioMotionProvider>
              </ConversationDisplayProvider>
            </VoiceSettingsProvider>
          </NotificationPreferencesProvider>
        </AppearanceProvider>
      </ConnectionProvider>
    </QueryClientProvider>
  );
}
