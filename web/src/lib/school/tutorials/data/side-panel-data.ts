import type { Artifact, ToolInvocation, WorkspaceFileEntry } from '@clio/core/v3';
import type { ObservabilityActivityItem } from '@/components/clio/observability-activity';
import type { WorkbenchActivitySource } from '@/components/clio/workbench-activity-source';
import { PracticeTransport } from '@/lib/school/practice/practice-transport';
import { practicePlot } from './basics-data';
import { t } from '@lingui/core/macro';

export const SIDE_PANEL_SESSION_ID = 'school_side_panel';
export const SIDE_PANEL_WORKSPACE_ID = 'school_side_panel';

const started = Date.parse('2026-10-01T09:00:00Z');
const at = (seconds: number) => new Date(started + seconds * 1000).toISOString();

const PLOT_SCRIPT = [
  'import pandas as pd',
  'import matplotlib.pyplot as plt',
  '',
  "gnss = pd.read_csv('data/BKL1.csv', parse_dates=['time'])",
  "ax = gnss.plot(x='days', y='up_mm', title='Vertical displacement, station BKL1')",
  "ax.set_ylabel('Up (mm)')",
  "plt.savefig('figures/bkl1-vertical.png', dpi=150)",
  "print('Saved figures/bkl1-vertical.png')",
  '',
].join('\n');

const BKL1_CSV = [
  'time,days,up_mm',
  '2026-07-03,0,0.0',
  '2026-07-18,15,0.4',
  '2026-08-02,30,0.9',
  '2026-08-17,45,1.2',
  '2026-09-01,60,3.5',
  '2026-09-11,70,4.5',
  '2026-10-01,90,4.7',
  '',
].join('\n');

const FILE_CONTENTS: Record<string, string> = {
  'scripts/plot_bkl1.py': PLOT_SCRIPT,
  'data/BKL1.csv': BKL1_CSV,
  'README.md': '# Station BKL1\n\nVertical displacement series (90 days).\n',
};

export const SIDE_PANEL_FILES: readonly WorkspaceFileEntry[] = [
  { path: 'scripts', type: 'dir', internal: false },
  {
    path: 'scripts/plot_bkl1.py',
    type: 'file',
    size: PLOT_SCRIPT.length,
    modified: at(5),
    internal: false,
  },
  { path: 'data', type: 'dir', internal: false },
  {
    path: 'data/BKL1.csv',
    type: 'file',
    size: BKL1_CSV.length,
    modified: at(0),
    internal: false,
  },
  {
    path: 'README.md',
    type: 'file',
    size: FILE_CONTENTS['README.md'].length,
    modified: at(0),
    internal: false,
  },
];

export function sidePanelArtifacts(light: boolean): readonly Artifact[] {
  return [
    {
      ...practicePlot(light),
      session_id: SIDE_PANEL_SESSION_ID,
      workspace_id: SIDE_PANEL_WORKSPACE_ID,
    },
  ];
}

const plotTool: ToolInvocation = {
  id: 'school_side_panel_plot',
  session_id: SIDE_PANEL_SESSION_ID,
  name: 'run_code',
  title: t`Run script`,
  state: 'succeeded',
  input: { path: 'scripts/plot_bkl1.py', language: 'python', code: PLOT_SCRIPT },
  // i18n-ignore: script output
  output: { exit_code: 0, stdout: 'Saved figures/bkl1-vertical.png' },
  started_at: at(3),
  completed_at: at(5),
  duration_ms: 2100,
  presentation: {
    action: t`Run script`,
    subject: 'script',
    summary: 'exit 0',
    blocks: [
      { id: 'code', type: 'code', language: 'python', text: PLOT_SCRIPT },
      {
        id: 'terminal',
        type: 'terminal',
        command: 'python scripts/plot_bkl1.py',
        // i18n-ignore: script output
        text: 'Saved figures/bkl1-vertical.png\n',
        exit_code: 0,
      },
    ],
  },
};

export function sidePanelActivitySource(light: boolean): WorkbenchActivitySource {
  return {
    sessionId: SIDE_PANEL_SESSION_ID,
    tools: [plotTool],
    processes: [],
    subagents: [],
    runs: [],
    tasks: [],
    interactions: [],
    diffs: [],
    artifacts: sidePanelArtifacts(light),
    resources: [],
  };
}

export function sidePanelTimelineItems(
  onOpenFile?: (path: string) => void,
  onOpenArtifact?: () => void,
): readonly ObservabilityActivityItem[] {
  return [
    {
      id: 'school_sp_artifact',
      kind: 'artifact',
      label: 'bkl1-vertical.png',
      detail: t`Image artifact`,
      state: 'succeeded',
      at: at(5),
      timing: 'event',
      onOpen: onOpenArtifact,
    },
    {
      id: 'school_sp_run',
      kind: 'tool',
      label: t`Run script`,
      detail: 'scripts/plot_bkl1.py · 2.1s',
      state: 'succeeded',
      at: at(3),
      timing: 'event',
      onOpen: onOpenFile ? () => onOpenFile('scripts/plot_bkl1.py') : undefined,
    },
    {
      id: 'school_sp_read',
      kind: 'tool',
      label: t`Read file`,
      detail: 'data/BKL1.csv · 7 rows',
      state: 'succeeded',
      at: at(1),
      timing: 'event',
      onOpen: onOpenFile ? () => onOpenFile('data/BKL1.csv') : undefined,
    },
  ];
}

export function createSidePanelTransport(): PracticeTransport {
  const encoder = new TextEncoder();
  return new PracticeTransport([
    {
      method: 'GET',
      pattern: new RegExp(`^/v1/workspaces/${SIDE_PANEL_WORKSPACE_ID}/files/read\\?`),
      handle: (request) => {
        const query = request.path.split('?')[1] ?? '';
        const params = new URLSearchParams(query);
        const filePath = params.get('path') ?? '';
        const content = FILE_CONTENTS[filePath] ?? '';
        if (request.responseType === 'bytes') return encoder.encode(content);
        return content;
      },
    },
    {
      method: 'GET',
      pattern: new RegExp(`^/v1/workspaces/${SIDE_PANEL_WORKSPACE_ID}/files(\\?|$)`),
      handle: () => ({
        entries: SIDE_PANEL_FILES,
        truncated: false,
        next_offset: null,
      }),
    },
    {
      method: 'GET',
      pattern: `/v1/workspaces/${SIDE_PANEL_WORKSPACE_ID}/sources`,
      handle: () => ({ sources: [] }),
    },
    {
      method: 'GET',
      pattern: `/v1/sessions/${SIDE_PANEL_SESSION_ID}/runs`,
      handle: () => ({ runs: [] }),
    },
  ]);
}
