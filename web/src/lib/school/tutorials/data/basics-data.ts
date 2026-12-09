import type { A2UISurface, Artifact, Message, ToolInvocation } from '@clio/core/v3';
import {
  BASIC_CATALOG_ROW,
  CLIO_WORKSPACE_CATALOG_ROW,
} from '@/test-fixtures/a2ui/v0_9_1/fixtures';
import type { ClioConversationProps } from '@/components/clio/conversation-types';
import { PracticeTransport } from '@/lib/school/practice/practice-transport';
import {
  SCHOOL_OFFER_CONNECTOR,
  SCHOOL_PRACTICE_SESSION_ID as SESSION,
  SCHOOL_PRACTICE_WORKSPACE_ID,
  schoolOfferConnectorRow,
} from './offer';
import { t } from '@lingui/core/macro';

export { SCHOOL_PRACTICE_SESSION_ID, SCHOOL_PRACTICE_WORKSPACE_ID } from './offer';

const SURFACE_ID = 'school_storm_tracks';
const PLOT_ARTIFACT = 'artifact_plot';
const TRACKS = 'artifact://artifact_gallery_hurricane_tracks';
const model = { provider_id: 'school', model_id: 'practice' };
const started = Date.parse('2026-10-01T09:00:00Z');
const at = (seconds: number) => new Date(started + seconds * 1000).toISOString();

const PLOT_SCRIPT = [
  'import pandas as pd, matplotlib.pyplot as plt',
  "gnss = pd.read_csv('data/BKL1.csv', parse_dates=['time'])",
  "gnss.plot(x='days', y='up_mm', title='Vertical displacement, station BKL1')",
  "plt.savefig('figures/bkl1-vertical.png', dpi=150)",
].join('\n');

export function createBasicsTransport(): PracticeTransport {
  return new PracticeTransport([
    {
      method: 'GET',
      pattern: `/v1/sessions/${SESSION}/a2ui/catalogs`,
      handle: () => ({ catalogs: [CLIO_WORKSPACE_CATALOG_ROW, BASIC_CATALOG_ROW] }),
    },
    {
      method: 'GET',
      pattern: `/v1/workspaces/${SCHOOL_PRACTICE_WORKSPACE_ID}/sources`,
      handle: () => ({ sources: [] }),
    },
    {
      method: 'GET',
      pattern: '/v1/connectors',
      handle: () => ({ connectors: [schoolOfferConnectorRow()] }),
    },
    {
      method: 'GET',
      pattern: `/v1/connectors/${SCHOOL_OFFER_CONNECTOR.id}/logo`,
      handle: () => SCHOOL_OFFER_CONNECTOR.logo_svg,
    },
    {
      method: 'GET',
      pattern: `/v1/sessions/${SESSION}/a2ui/capabilities`,
      handle: () => ({
        agent: {
          'v0.9': {
            supportedCatalogIds: [
              CLIO_WORKSPACE_CATALOG_ROW.catalogId,
              BASIC_CATALOG_ROW.catalogId,
            ],
          },
        },
        client: null,
        selection: null,
      }),
    },
  ]);
}

function user(id: string, text: string, seconds: number): Message {
  return {
    id,
    session_id: SESSION,
    role: 'user',
    created_at: at(seconds),
    model,
    blocks: [{ id: `${id}-text`, type: 'text', text }],
  };
}

function assistant(id: string, seconds: number, blocks: Message['blocks']): Message {
  return {
    id,
    run_id: `run_${id}`,
    turn_id: `turn_${id}`,
    session_id: SESSION,
    role: 'assistant',
    created_at: at(seconds),
    model,
    blocks,
  };
}

const plotTool: ToolInvocation = {
  id: 'school_plot',
  session_id: SESSION,
  name: 'run_code',
  title: t`Run script`,
  state: 'succeeded',
  input: { path: 'scripts/plot_bkl1.py', language: 'python', code: PLOT_SCRIPT },
  // i18n-ignore: what the script printed, not interface copy
  output: { exit_code: 0, stdout: 'Saved figures/bkl1-vertical.png' },
  started_at: at(3),
  completed_at: at(5),
  duration_ms: 2100,
  presentation: {
    action: t`Run script`,
    subject: 'script',
    summary: 'exit 0',
    blocks: [
      {
        id: 'script',
        type: 'link',
        target: 'file',
        uri: 'scripts/plot_bkl1.py',
        label: 'plot_bkl1.py',
      },
      { id: 'code', type: 'code', language: 'python', text: PLOT_SCRIPT },
      {
        id: 'terminal',
        type: 'terminal',
        command: 'python scripts/plot_bkl1.py',
        // i18n-ignore: what the script printed, not interface copy
        text: 'Saved figures/bkl1-vertical.png\n',
        exit_code: 0,
      },
    ],
  },
};

const plot: Artifact = {
  id: PLOT_ARTIFACT,
  session_id: SESSION,
  workspace_id: SCHOOL_PRACTICE_WORKSPACE_ID,
  name: 'bkl1-vertical.png',
  media_type: 'image/png',
  uri: `artifact://${PLOT_ARTIFACT}`,
  created_at: at(5),
};

export function practicePlot(light: boolean): Artifact {
  return { ...plot, size: light ? 53700 : 50870 };
}

export const PRACTICE_TRACKS_MAP = {
  title: t`Atlantic hurricane tracks, 2017 and 2019`,
  dataUri: TRACKS,
  latitudeField: 'lat',
  longitudeField: 'lon',
  labelField: 'label',
  idField: 'observation_id',
  trackField: 'storm',
  orderField: 'time',
  filterFields: ['storm', 'year', 'wind_kt'],
  selectionField: 'observation_id',
};

const surface: A2UISurface = {
  id: SURFACE_ID,
  session_id: SESSION,
  run_id: 'run_tracks',
  message_id: 'tracks',
  part_id: 'school_tracks_part',
  catalog_id: CLIO_WORKSPACE_CATALOG_ROW.catalogId,
  protocol_version: '0.9.1',
  revision: 1,
  state: 'ready',
  message_revisions: [1, 1],
  messages: [
    {
      version: 'v0.9.1',
      createSurface: { surfaceId: SURFACE_ID, catalogId: CLIO_WORKSPACE_CATALOG_ROW.catalogId },
    },
    {
      version: 'v0.9.1',
      updateComponents: {
        surfaceId: SURFACE_ID,
        components: [
          { id: 'root', component: 'Column', children: ['map', 'table'] },
          {
            id: 'map',
            component: 'clio.map.v1',
            ...PRACTICE_TRACKS_MAP,
            selection: { path: '/selection/tracks' },
          },
          {
            id: 'table',
            component: 'clio.data-table.v1',
            dataUri: TRACKS,
            columns: ['storm', 'time', 'wind_kt', 'lat', 'lon'],
            selection: { path: '/selection/tracks' },
            selectionField: 'observation_id',
          },
        ],
      },
    },
  ],
} as A2UISurface;

const PLOT_REPLY: Message['blocks'] = [
  { id: 'plot-tool', type: 'tool', tool_id: plotTool.id },
  {
    id: 'plot-text',
    type: 'text',
    channel: 'answer',
    text: t`BKL1 rose about 4.7 mm over 90 days, with most of the uplift between days 45 and 70.`,
  },
  { id: 'plot-artifact', type: 'artifact', artifact_id: PLOT_ARTIFACT },
];

const TRACKS_REPLY: Message['blocks'] = [
  {
    id: 'tracks-text',
    type: 'text',
    channel: 'answer',
    text: t`Harvey, Maria and Dorian, 212 observations. The map and table share one selection.`,
  },
  { id: 'tracks-surface', type: 'a2ui', surface_id: SURFACE_ID },
];

export interface PracticeProgress {
  turns: number;
  working: boolean;
  sent: readonly string[];
}

export function practiceConversation(
  progress: PracticeProgress,
  light = false,
): ClioConversationProps {
  const { turns, working, sent } = progress;
  const messages: Message[] = [];
  const tools: Record<string, ToolInvocation> = {};
  if (turns >= 1) {
    const presentation = plotTool.presentation!;
    const busy = working && turns === 1;
    messages.push(user('plot', sent[0] || t`Plot the vertical displacement at station BKL1.`, 0));
    messages.push(assistant('plot_reply', 2, busy ? PLOT_REPLY.slice(0, 1) : PLOT_REPLY));
    const {
      output: _output,
      completed_at: _completed,
      duration_ms: _duration,
      ...running
    } = plotTool;
    tools[plotTool.id] = busy
      ? {
          ...running,
          started_at: new Date().toISOString(),
          state: 'running',
          presentation: {
            ...presentation,
            summary: '',
            blocks: presentation.blocks?.filter((block) => block.type !== 'terminal'),
          },
        }
      : plotTool;
  }
  if (turns >= 2) {
    messages.push(
      user('tracks', sent[1] || t`Show the 2017 and 2019 Atlantic hurricane tracks.`, 30),
    );
    if (!working) messages.push(assistant('tracks_reply', 32, TRACKS_REPLY));
  }
  return {
    sessionId: SESSION,
    workspaceId: SCHOOL_PRACTICE_WORKSPACE_ID,
    messages,
    tools,
    tasks: {},
    subagents: {},
    artifacts: turns >= 1 && !(working && turns === 1) ? { [plot.id]: practicePlot(light) } : {},
    surfaces: turns >= 2 ? { [surface.id]: surface } : {},
  };
}
