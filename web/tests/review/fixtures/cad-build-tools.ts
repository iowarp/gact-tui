import type { ToolInvocation, ToolPresentationBlock } from '@clio/core/v3';

// cad_build of the cad plugin: a small part, a large one as a variant, one that runs for the
// first time on a computer, a script that fails, no network, and a build the person stopped.

const block = (text: string): ToolPresentationBlock => ({ id: 'returned', type: 'markdown', text });

function build(
  id: string,
  input: Record<string, unknown>,
  text: string | undefined,
  more: Partial<ToolInvocation> = {},
): ToolInvocation {
  return {
    id,
    name: 'cad_build',
    title: 'Build 3D part',
    input,
    output: null,
    session_id: 'parent',
    state: 'succeeded',
    presentation: { summary: '', blocks: text === undefined ? [] : [block(text)] },
    ...more,
  };
}

const failed = (message: string, output: Record<string, unknown>): Partial<ToolInvocation> => ({
  state: 'failed',
  error: message,
  output: { tool: 'cad_build', message, ...output },
  presentation: {
    summary: '',
    status: 'failed',
    blocks: [
      {
        id: 'execution-error',
        type: 'text',
        label: 'Request failed',
        severity: 'error',
        text: message,
      },
    ],
  },
});

const HEAD = '| part | size\\_mm | volume\\_mm3 | closed\\_solid |\n| --- | --- | --- | --- |';

export const cadBuildTools: ToolInvocation[] = [
  build(
    'cad-built',
    { path: 'models/bracket.py' },
    `- **files:** models/bracket.step, models/bracket.stl, models/bracket.parts.json\n\n**parts**\n\n${HEAD}\n| Plate | 60 x 40 x 2 | 4558.35 | yes |\n| Pin | 8 x 8 x 20 | 1005.31 | yes |`,
  ),
  build(
    'cad-variant',
    {
      path: 'designs/2026/intercooler/manifold-with-forty-runners.py',
      values: { WALL: 3, RUNNERS: 40, INLET_DIAMETER: 63.5 },
      output: 'manifold-3mm-wide-inlet',
    },
    `- **files:** designs/2026/intercooler/manifold-3mm-wide-inlet.step, designs/2026/intercooler/manifold-3mm-wide-inlet.stl, designs/2026/intercooler/manifold-3mm-wide-inlet.parts.json\n- **with:** WALL = 3 mm, RUNNERS = 40, INLET\\_DIAMETER = 63.5 mm\n- **printed:** wall ratio 0.047, pressure drop estimate 1.3 kPa\n\n**parts**\n\n${HEAD}\n${Array.from(
      { length: 40 },
      (_, i) =>
        `| Runner ${i + 1} with its flange and gasket seat | 38 x 38 x ${120 + i} | ${41200 + i * 310} | ${i === 7 ? 'no' : 'yes'} |`,
    ).join('\n')}`,
  ),
  build('cad-first-use', { path: 'models/bracket.py' }, undefined, {
    state: 'running',
    progress_message: 'Installing 51 Python packages, 412 MB: vtk (98.7MiB) (first use only) (42 s)',
  }),
  build(
    'cad-failed',
    { path: 'models/bracket.py', values: { ROUND: 25 } },
    undefined,
    failed(
      'BuildFailed: bracket.py, line 11 (plate = plate.edges("|Z").fillet(ROUND)): this step cannot be done with these dimensions (StdFail_NotDone: BRep_API: command not done). No file was changed',
      { error: 'plugin_tool_failed', reason: 'raised' },
    ),
  ),
  build(
    'cad-no-network',
    { path: 'models/bracket.py' },
    undefined,
    failed(
      'the Python packages of cad are not there: The package index did not answer. Connect this computer to the internet, or set its package index, and try again.',
      { error: 'plugin_worker_packages' },
    ),
  ),
  build('cad-stopped', { path: 'models/lattice.py' }, undefined, {
    state: 'cancelled',
    presentation: {
      summary: '',
      status: 'cancelled',
      blocks: [
        {
          id: 'execution-outcome',
          type: 'text',
          label: 'Stopped',
          severity: 'warning',
          text: 'Stopped before it finished; no result was returned.',
        },
      ],
    },
  }),
];
