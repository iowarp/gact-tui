import { useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ClioRepository, Message, Workspace } from '@clio/core/v3';
import '../../src/index.css';
import '../../src/lib/shortcuts/view-kit';
import { HarnessInjection } from '../../src/components/clio/conversation-harness-injection';
import { TranscriptNotice } from '../../src/components/clio/conversation-summarization';
import { ChangedMessageNote } from '../../src/components/clio/behavior-notice';
import { MyPluginPane } from '../../src/components/clio/my-plugin-pane';
import { MyPluginStartDialog } from '../../src/components/clio/my-plugin-start-dialog';
import { MyPluginList } from '../../src/components/clio/my-plugins';
import { PluginActivityWindow } from '../../src/components/clio/plugin-activity';
import { TurnTimelineWindow } from '../../src/components/clio/turn-timeline';
import { TooltipProvider } from '@clio/view-kit/react/tooltip';
import { ArchiveConnectionProvider } from '../../src/providers/connection-provider';
import { RepositoryOverride } from '../../src/providers/repository-override-context';
import { ForcedTheme } from '../../src/theme/forced-theme';
import {
  ACTIVITY,
  BEHAVIORS,
  EXAMPLES,
  MY_PLUGINS,
  NO_ACTIVITY,
  NO_PLUGINS,
  NOTICES,
  PLUGIN_SETTINGS,
  SESSION,
  settings,
  TIMELINE,
} from './plugin-surfaces-data';

/*
 * The surfaces of plugins at every state, with large synthetic data: My plugins, one of them,
 * starting one, what behaviors may do and did, where the time of a turn went, and what the
 * conversation says of behaviors. `?state=` picks one, `&theme=light` the theme.
 */
const params = new URLSearchParams(location.search);
const state = params.get('state') ?? 'mine';
const theme = params.get('theme') === 'light' ? 'light' : 'dark';

const never = () => new Promise<never>(() => undefined);
const fails = () => Promise.reject(new Error('The service answered 503: arc_unavailable'));
/** A read in the state asked for: what it holds, nothing, still reading, or failed. */
const read = <T,>(full: T, empty: T) =>
  state.endsWith('-pending')
    ? never
    : state.endsWith('-failed')
      ? fails
      : async () => (state.endsWith('-empty') ? empty : full);

const modes =
  state === 'activity-watch'
    ? { conversation: 'watch' }
    : {
        conversation: 'on',
        plugins: { 'instrument-helper': 'watch' },
        behaviors: { 'lab-safety.confirm_delete': 'watch' },
      };
const reading = new Set(['pane-waiting', 'pane-running', 'pane-change']);
const repository = {
  behaviors: read(BEHAVIORS, []),
  pluginActivity: read(ACTIVITY, NO_ACTIVITY),
  sessionSettings: read(
    settings(modes, state === 'activity-locked' ? 'managed' : 'session'),
    settings(modes),
  ),
  updateSessionSettings: async (_id: string, change: Record<string, object>) =>
    settings(change['hooks.mode'] ?? { conversation: 'on' }),
  sessionTimeline: read(TIMELINE, { ...TIMELINE, turns: [] }),
  pluginExamples: read(EXAMPLES, []),
  pluginSettings: read(PLUGIN_SETTINGS, []),
  setPluginSetting: async () => PLUGIN_SETTINGS,
  startPluginFile: () =>
    Promise.reject(new Error('lab-notes.py is there already. Choose another name.')),
  pluginReview: async () => ({
    cards: MY_PLUGINS.plugins.filter(({ card }) => card).map((file) => ({ ...file, sign_ins: [] })),
  }),
  pluginFiles: async () => MY_PLUGINS.plugins,
  pluginConversations: async () => [
    { id: 'a', title: 'Beamline notes', workspace_id: '', made_here: true },
  ],
  sessionPage: async () => ({ sessions: [] }),
  sessions: async () => [],
  workspaces: async () => [],
  connectors: async () => [],
  plugins: async () => ({ plugins: [], default_marketplace_error: null }),
} as unknown as ClioRepository;

const PROJECTS = [
  {
    id: 'ws_beam',
    name: 'beamline-2026',
    path: '/home/ana/projects/beamline-2026',
    connection_id: 'local',
  },
] as unknown as Workspace[];
const nothing = () => undefined;

function Mine() {
  const [selected, setSelected] = useState('');
  return (
    <MyPluginList
      compact={false}
      data={
        state.endsWith('-pending') || state.endsWith('-failed')
          ? undefined
          : state.endsWith('-empty')
            ? NO_PLUGINS
            : MY_PLUGINS
      }
      error={state.endsWith('-failed') ? new Error('The service answered 503') : null}
      onAsk={nothing}
      onExample={nothing}
      onOpen={({ ref }) => setSelected(ref)}
      onProject={nothing}
      onRetry={nothing}
      project="ws_beam"
      projects={PROJECTS}
      selected={selected}
      term={state === 'mine-search' ? 'zzz' : ''}
    />
  );
}

const PANES: Record<string, string> = {
  'pane-problem': 'lab-safety',
  'pane-broken': 'broken',
  'pane-change': 'run-notes',
  'pane-waiting': 'scan-viewer',
  'pane-running': 'unit-guard',
  'pane-declined': 'old-idea',
  'pane-back': 'went-back',
};

const message = (metadata: object) =>
  ({ id: 'm', session_id: SESSION, role: 'user', created_at: '', blocks: [], metadata }) as Message;

function Conversation() {
  const injection = (behaviors: object[], text: string) => (
    <HarnessInjection
      block={{
        id: text,
        type: 'injection',
        source: 'hook',
        text,
        metadata: { behaviors } as never,
      }}
    />
  );
  return (
    <div className="grid max-w-3xl gap-3">
      <div className="ml-auto grid max-w-[70%] justify-items-end gap-1">
        <p className="rounded-2xl bg-muted px-4 py-2">Compare run [id] with [id].</p>
        <ChangedMessageNote
          message={message({
            hook_prompt: { typed: 'Compare run P1234-0091 with P1234-0107.', by: ['Hide run ids'] },
          })}
        />
      </div>
      {NOTICES.map((block) => (
        <TranscriptNotice block={block as never} key={block.id} />
      ))}
      {injection(
        [{ id: 'lab-safety.units', title: 'Write units out', plugin: 'lab-safety' }],
        '[clio: hook] The energies are in keV.',
      )}
      {injection(
        [
          { id: 'lab-safety.units', title: 'Write units out', plugin: 'lab-safety' },
          { id: 'secret-scanner', title: '', plugin: '' },
        ],
        '[clio: hook] The energies are in keV.\nNo secret was found.',
      )}
      {injection([], '[clio: hook] Recorded before behaviors were named.')}
    </div>
  );
}

function surface(): ReactNode {
  if (state.startsWith('mine')) return <Mine />;
  if (state.startsWith('start'))
    return (
      <MyPluginStartDialog
        onClose={nothing}
        onStarted={nothing}
        project="ws_beam"
        projects={PROJECTS}
      />
    );
  if (state.startsWith('activity'))
    return <PluginActivityWindow onOpenChange={nothing} open sessionId={SESSION} />;
  if (state.startsWith('timeline'))
    return (
      <TurnTimelineWindow
        messageId={state === 'timeline-short' ? 'message_short' : 'message_long'}
        onOpenChange={nothing}
        open
        sessionId={SESSION}
      />
    );
  if (state === 'conversation') return <Conversation />;
  const file = MY_PLUGINS.plugins.find(({ plugin }) => plugin === PANES[state]);
  return file ? (
    <MyPluginPane
      className="mx-auto max-w-xl"
      file={file}
      onAskFix={nothing}
      onClose={nothing}
      onOpenFolder={reading.has(state) ? nothing : undefined}
      workspaceId="ws_beam"
    />
  ) : null;
}

createRoot(document.getElementById('root')!).render(
  <ForcedTheme theme={theme}>
    <ArchiveConnectionProvider>
      <RepositoryOverride.Provider value={repository}>
        <QueryClientProvider
          client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
        >
          <MemoryRouter>
            <TooltipProvider>
              <main className="@container/ext min-h-dvh bg-background p-4 text-foreground sm:p-6">
                {surface()}
              </main>
            </TooltipProvider>
          </MemoryRouter>
        </QueryClientProvider>
      </RepositoryOverride.Provider>
    </ArchiveConnectionProvider>
  </ForcedTheme>,
);
