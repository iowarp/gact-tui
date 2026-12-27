import { ClioRepository, type ClioTransport, type TransportFrame } from '@clio/core/v3';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Trans } from '@lingui/react/macro';
import { useState } from 'react';
import { ClioAppShell } from '@/components/clio/app-shell';
import { ClioComposer } from '@/components/clio/composer';
import { DraftWorkspaceChip } from '@/components/clio/new-conversation-chips';
import {
  NewConversationBreadcrumb,
  NewConversationDraft,
} from '@/components/clio/new-conversation-draft';
import { ClioNavigation } from '@/components/clio/navigation';
import type { ResourceActions } from '@/components/clio/resource-dialogs';
import { PracticeRouter } from '@/components/clio/school/practice-router';
import { WorkspaceStatusStrip } from '@/components/clio/workspace-route-surfaces';
import { ConnectionStateOverride } from '@/hooks/use-connection-indicator-state';
import { vocab, welcomePlaceholder } from '@/lib/brand-vocabulary';
import { connectionIdentityKey } from '@/lib/connection-scope';
import {
  LOCAL_SERVICE_SNAPSHOT,
  readLaunchSnapshot,
  seedLaunchSnapshot,
  type LaunchSnapshot,
} from '@/lib/launch-snapshot';
import { LocalStartupContext, type LocalStartup } from '@/lib/local-startup-context';
import {
  queueStartupMessage,
  setStartupMessageText,
  useStartupMessage,
} from '@/lib/startup-first-message';
import { inTauri } from '@/lib/transport/tauri-runtime';
import { DEFAULT_WORKSPACE_ID, workspaceName } from '@/lib/workspace-labels';
import { newConversationRoute } from '@/lib/workspace-route-memory';
import { useConnectionSettings } from '@/providers/connection-provider';
import { RepositoryOverride } from '@/providers/repository-override-context';
import { t, ph } from '@lingui/core/macro';

/** Requests wait until the service answers; leaving the shell aborts them. */
const waitingTransport: ClioTransport = {
  request: (request) =>
    new Promise((_, reject) => {
      request.signal?.addEventListener('abort', () => reject(request.signal?.reason), {
        once: true,
      });
    }),
  stream: (_scope, _cursor, signal) => ({
    [Symbol.asyncIterator]: () => ({
      next: () =>
        new Promise<IteratorResult<TransportFrame>>((resolve) => {
          signal?.addEventListener('abort', () => resolve({ done: true, value: undefined }), {
            once: true,
          });
        }),
    }),
  }),
};
function stillStarting(): Promise<never> {
  return Promise.reject(new Error(t`${ph({ agent: vocab.agent })} is still starting.`));
}

const startingActions: ResourceActions = {
  createWorkspace: stillStarting,
  renameWorkspace: stillStarting,
  updateWorkspace: stillStarting,
  grantWorkspaceFolder: stillStarting,
  revokeWorkspaceFolder: stillStarting,
  renameSession: stillStarting,
  setWorkspacePinned: stillStarting,
  setSessionPinned: stillStarting,
  archiveSession: stillStarting,
  restoreSession: stillStarting,
  deleteWorkspace: stillStarting,
  deleteSession: stillStarting,
  exportSession: stillStarting,
  importSession: stillStarting,
};

/**
 * The whole app window while the desktop's own service starts, on every launch.
 * The left bar lists the workspaces and conversations from the last run, the
 * composer takes the first message at once and sends it when the service is
 * ready, and the left bar's setup item says what is still starting.
 */
export function DesktopStartingShell({ startup }: { startup: LocalStartup }) {
  const { settings } = useConnectionSettings();
  const [snapshot] = useState(() =>
    readLaunchSnapshot(inTauri() ? LOCAL_SERVICE_SNAPSHOT : connectionIdentityKey(settings)),
  );
  const [client] = useState(() => {
    const queries = new QueryClient({
      defaultOptions: {
        queries: {
          retry: false,
          staleTime: Infinity,
          refetchOnWindowFocus: false,
          refetchOnReconnect: false,
        },
      },
    });
    if (snapshot) seedLaunchSnapshot(queries, settings.endpoint, snapshot);
    return queries;
  });
  const [repository] = useState(() => new ClioRepository(waitingTransport));
  const workspaceId = snapshot?.workspaceId ?? DEFAULT_WORKSPACE_ID;
  return (
    <QueryClientProvider client={client}>
      <PracticeRouter initialEntries={[newConversationRoute(workspaceId)]}>
        <RepositoryOverride.Provider value={repository}>
          <ConnectionStateOverride.Provider value="connecting">
            <LocalStartupContext.Provider value={startup}>
              <StartingShellPage
                endpoint={settings.endpoint}
                snapshot={snapshot}
                workspaceId={workspaceId}
              />
            </LocalStartupContext.Provider>
          </ConnectionStateOverride.Provider>
        </RepositoryOverride.Provider>
      </PracticeRouter>
    </QueryClientProvider>
  );
}

function StartingShellPage({
  endpoint,
  snapshot,
  workspaceId,
}: {
  endpoint: string;
  snapshot: LaunchSnapshot | undefined;
  workspaceId: string;
}) {
  const message = useStartupMessage();
  const workspaces = snapshot?.workspaces ?? [];
  const workspace = workspaces.find((item) => item.id === workspaceId);
  return (
    <ClioAppShell
      navigation={
        <ClioNavigation
          activeSessionId=""
          activeWorkspaceId={workspaceId}
          actions={startingActions}
          agents={[]}
          attentions={{}}
          endpoint={endpoint}
          sessions={snapshot?.rails[workspaceId]?.sessions ?? []}
          workspaces={workspaces}
          workspacesState={{ loading: !snapshot, retry: () => undefined }}
        />
      }
      contextBar={
        <NewConversationBreadcrumb
          workspaceId={workspace?.id}
          workspaceLabel={workspace ? workspaceName(workspace) : undefined}
        />
      }
      statusStrip={<WorkspaceStatusStrip activeWorkCount={0} stream="connecting" />}
      workbench={<div aria-label={t`Workspace canvas`} className="h-full bg-background" />}
    >
      <div className="flex h-full min-h-0 flex-col justify-center overflow-y-auto py-8">
        <NewConversationDraft
          setup={
            workspace ? (
              <Trans>
                <span>In</span>{' '}
                <DraftWorkspaceChip
                  disabled
                  onSelect={() => undefined}
                  workspaceId={workspaceId}
                  workspaces={workspaces}
                />
              </Trans>
            ) : null
          }
        >
          <ClioComposer
            attachments={false}
            autoFocus
            connecting={false}
            contextReferences={false}
            initiallyHeld={message.queued}
            modelCatalogStatus="loading"
            modelOptions={[]}
            onHeldChange={queueStartupMessage}
            onSubmit={async () => undefined}
            onValueChange={setStartupMessageText}
            placeholder={welcomePlaceholder()}
            state="completed"
            value={message.text}
            variant="welcome"
            workspaceId={workspaceId}
          />
        </NewConversationDraft>
      </div>
    </ClioAppShell>
  );
}
