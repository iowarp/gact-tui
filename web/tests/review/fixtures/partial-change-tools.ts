import type { ToolInvocation, ToolPresentationBlock } from '@clio/core/v3';

// Labelled synthetic calls that change a part of what the agent wrote earlier: a widget, a
// linked file, a note. The shapes are those clio-agent records.

const call = (
  id: string,
  name: string,
  input: unknown,
  presentation: ToolInvocation['presentation'],
  state: ToolInvocation['state'] = 'succeeded',
): ToolInvocation => ({ id, name, input, session_id: 'parent', state, presentation });

const widget = (label: string): ToolPresentationBlock => ({
  id: 'surface',
  type: 'link',
  target: 'surface',
  uri: 'habitat_map',
  label,
});
const diff = (text: string): ToolPresentationBlock => ({ id: 'diff', type: 'diff', text });
const place = (path: string, before: string, after: string) =>
  [
    `--- a/${path.split('/')[0]}`,
    `+++ b/${path.split('/')[0]}`,
    '@@ -1,2 +1,2 @@',
    ` ${path.replace('/', ' /')}`,
    ...before.split('\n').map((line) => `-${line}`),
    ...after.split('\n').map((line) => `+${line}`),
    '',
  ].join('\n');
const grids = Array.from({ length: 24 }, (_, i) => ({
  id: 'map',
  path: `/layers/${i}/gridUri`,
  value: `artifact://artifact_${String(i + 1).padStart(32, '0')}`,
}));
const written = (path: string, original: boolean, change: string) => ({
  summary: original ? 'Source updated' : 'Changes staged',
  subject: 'source-path',
  blocks: [
    { id: 'source-path', type: 'text' as const, label: path, text: path },
    {
      id: 'destination',
      type: 'text' as const,
      label: 'Saved to',
      text: original ? 'Original source' : 'Workspace staging; publication is still required',
    },
    ...(change ? [diff(change)] : []),
  ],
});
const note =
  'field-notes/2026/diffraction/calibration-of-the-powder-diffractometer-with-the-LaB6-standard.md';

export const partialChangeTools: ToolInvocation[] = [
  call(
    'widget-title',
    'update_a2ui_components',
    {
      surface_id: 'habitat_map',
      changes: [{ id: 'title', path: '/text', old_string: '2000–2024', new_string: '2000–2025' }],
    },
    {
      action: 'Update widget',
      subject: 'surface',
      status: 'succeeded',
      summary: '',
      blocks: [widget('Text'), diff(place('title/text', '2000–2024', '2000–2025'))],
    },
  ),
  call(
    'widget-grids',
    'update_a2ui_components',
    { surface_id: 'habitat_map', changes: grids },
    {
      action: 'Update widget',
      subject: 'surface',
      status: 'succeeded',
      summary: '',
      blocks: [
        widget('Map'),
        diff(
          grids
            .map(({ path, value }, i) =>
              place(`map${path}`, `/data/lake-tahoe/terrain/layer-${i + 1}-30m-utm10.vrt`, value),
            )
            .join(''),
        ),
      ],
    },
  ),
  call(
    'widget-refused',
    'update_a2ui_components',
    { surface_id: 'habitat_map', changes: [{ id: 'map', path: '/layers/9/name', value: 'Fuel' }] },
    {
      action: 'Update widget',
      subject: 'surface',
      status: 'failed',
      summary: '',
      blocks: [
        widget('Interface'),
        {
          id: 'error',
          type: 'text',
          severity: 'error',
          text: "changes[0]: '9' is no index of the 4 entries at /layers",
        },
      ],
    },
    'failed',
  ),
  call(
    'widget-running',
    'update_a2ui_components',
    { surface_id: 'habitat_map', changes: [{ id: 'map', path: '/height', value: 460 }] },
    undefined,
    'running',
  ),
  call(
    'note-passage',
    'knowledge_edit',
    {
      source_id: 'source_1',
      path: note,
      revision: 'a'.repeat(64),
      old_string: 'is 4.15 A',
      new_string: 'is 4.157 A',
    },
    written(
      note,
      true,
      place('# Calibration', 'The lattice constant is 4.15 A.', 'The lattice constant is 4.157 A.'),
    ),
  ),
  call(
    'note-new',
    'knowledge_create',
    { source_id: 'source_1', path: 'summary.md', content_path: 'reports/summary.md' },
    written('summary.md', false, ''),
  ),
  call(
    'linked-passage',
    'connected_data_write',
    {
      source_id: 'source_2',
      path: 'scan.yaml',
      revision: 'link_1',
      old_string: 'step_deg: 0.02',
      new_string: 'step_deg: 0.01',
    },
    written('scan.yaml', false, place('scan', 'step_deg: 0.02', 'step_deg: 0.01')),
  ),
  call(
    'linked-missing',
    'connected_data_write',
    {
      source_id: 'source_2',
      path: 'scan.yaml',
      revision: 'link_2',
      old_string: 'step_deg: 0.05',
      new_string: 'step_deg: 0.01',
    },
    undefined,
    'failed',
  ),
];
partialChangeTools[partialChangeTools.length - 1]!.error = 'old_string was not found in scan.yaml';
