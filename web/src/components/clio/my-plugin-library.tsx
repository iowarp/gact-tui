import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { startConversationDraft } from '@/hooks/use-composer-draft';
import { wordsPrompt } from '@/lib/composer-prompt';
import { useMyPlugins } from '@/hooks/use-my-plugins';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { isLoopbackAddress } from '@/lib/local-servers';
import { queryKeys } from '@/lib/query-keys';
import { inTauri } from '@/lib/transport/tauri-runtime';
import { DEFAULT_WORKSPACE_ID } from '@/lib/workspace-labels';
import { newConversationRoute } from '@/lib/workspace-route-memory';
import { useConnectionSettings } from '@/providers/connection-provider';
import { openWorkspaceFolder } from '@/tauri/workspace-terminal';
import { MyPluginPane } from './my-plugin-pane';
import { MyPluginStartDialog } from './my-plugin-start-dialog';
import { MyPluginList } from './my-plugins';
import { t } from '@lingui/core/macro';

function openFolder(path: string) {
  void openWorkspaceFolder(path).catch((error: unknown) =>
    toast.error(t`Could not open the folder`, {
      description: error instanceof Error ? error.message : String(error),
    }),
  );
}

/** My plugins as Settings shows it: the list, the one that is open, and starting another. */
export function useMyPluginLibrary({
  active,
  workspaceId,
  selected,
  term,
  compact,
  paneClassName,
  onOpen,
  onClose,
}: {
  /** The list is the one shown. */
  active: boolean;
  /** The workspace Settings was opened from: its project comes first. */
  workspaceId: string;
  /** The reference of the open plugin. */
  selected: string;
  term: string;
  compact: boolean;
  paneClassName: string;
  onOpen: (ref: string) => void;
  onClose: () => void;
}): { list: ReactNode; pane: ReactNode; dialog: ReactNode; ask: () => void; start: () => void } {
  const repository = useRepository();
  const navigate = useNavigate();
  const { settings } = useConnectionSettings();
  const [starting, setStarting] = useState(false);
  const [picked, setPicked] = useState('');
  const workspaces = useQuery({
    queryKey: queryKeys.key('workspaces', settings.endpoint),
    queryFn: ({ signal }) => repository.workspaces(signal),
    enabled: active,
  });
  // A project's plugins are read on the computer the service runs on, and the workspace of
  // conversations without a folder is no project.
  const projects = (workspaces.data ?? []).filter(
    ({ connection_id: at, id }) => at === 'local' && id !== DEFAULT_WORKSPACE_ID,
  );
  const project =
    picked || (projects.find(({ id }) => id === workspaceId) ?? projects[0])?.id || '';
  const mine = useMyPlugins(project, active && !workspaces.isPending);
  // The message box of a new conversation, with a request the person reads and sends.
  const askAgent = (text: string) => {
    const scope = connectionScope(settings);
    const target = project || DEFAULT_WORKSPACE_ID;
    startConversationDraft(scope, target, wordsPrompt(text));
    void navigate(newConversationRoute(target), { state: { movedDraft: { scope } } });
  };
  // i18n-ignore: text for the agent, which the person completes and sends
  const ask = () => askAgent('Make me a plugin that ');
  const start = () => setStarting(true);
  // Only an app beside the service sees its files.
  const reveal = inTauri() && isLoopbackAddress(settings.endpoint) ? openFolder : undefined;
  const file = mine.data?.plugins.find(({ ref }) => ref === selected);
  return {
    ask,
    start,
    list: (
      <MyPluginList
        compact={compact && Boolean(file)}
        data={mine.data}
        error={workspaces.error ?? mine.error}
        onAsk={ask}
        onExample={start}
        onOpen={({ ref }) => onOpen(ref)}
        onOpenFolder={reveal}
        onProject={setPicked}
        onRetry={() => {
          void workspaces.refetch();
          void mine.refetch();
        }}
        project={project}
        projects={projects}
        selected={selected}
        term={term}
      />
    ),
    pane: file ? (
      <MyPluginPane
        className={paneClassName}
        file={file}
        key={file.ref}
        onAskFix={askAgent}
        onClose={onClose}
        onOpenFolder={reveal}
        workspaceId={project}
      />
    ) : null,
    dialog: starting ? (
      <MyPluginStartDialog
        onClose={() => setStarting(false)}
        onStarted={({ ref }, within) => {
          setStarting(false);
          if (within) setPicked(within);
          onOpen(ref);
        }}
        project={project}
        projects={projects}
      />
    ) : null,
  };
}
