import type { Artifact, SubagentRun, ToolInvocation, ToolPresentationBlock } from '@clio/core/v3';
import modernCopyTools from './fixtures/modern-copy-tools.json';
import offerPluginTools from './fixtures/offer-plugin-tools.json';
import { cadBuildTools } from './fixtures/cad-build-tools';
import {
  documentLookArtifacts,
  documentLookArtifactUrls,
  documentLookTools,
} from './fixtures/document-look-tools';
import { partialChangeTools } from './fixtures/partial-change-tools';

// Labelled synthetic tool calls for the tool-operations review page.

const report = (name: string) =>
  `# ${name}\n\n${'Verified the retained observations against the supplied rules. '.repeat(300)}`;
const tool = (id: string, name: string, input: unknown, output: unknown): ToolInvocation => ({
  id,
  name,
  input,
  output,
  session_id: 'parent',
  state: 'succeeded',
});
// A batch of installed skill files: they live with the app, outside every workspace.
const skillRoot =
  '/Applications/CLIO Desktop.app/Contents/Resources/gact-runtime/clio_schemas/skills/work-with-ndp';
const skillFiles = Array.from({ length: 12 }, (_, i) =>
  i % 3 === 2
    ? `catalog.json#/components/Widget${i + 1}`
    : `references/observation-guide-${i + 1}.md`,
);
const skillBatch: ToolInvocation = {
  id: 'skill',
  name: 'load_skill',
  session_id: 'parent',
  state: 'succeeded',
  input: { skill_id: 'work-with-ndp', files: skillFiles },
  presentation: {
    action: 'Read skill references',
    subject: 'skill-reference',
    summary: 'Work with NDP',
    blocks: [
      { id: 'skill-reference', type: 'text', text: `${skillFiles.length} reference files` },
      { id: 'skill-identity', type: 'text', label: 'Skill', text: 'work-with-ndp' },
      { id: 'skill-directory', type: 'text', label: 'Skill directory', text: skillRoot },
      ...skillFiles.map((file, i) => ({
        id: `skill-file-${i}`,
        type: 'link' as const,
        target: 'file' as const,
        uri: `${skillRoot}/${file.split('#')[0]}`,
        label: file,
      })),
      {
        id: 'content',
        type: 'markdown',
        text: skillFiles
          .map(
            (file, i) =>
              `=== File ${i + 1}/${skillFiles.length}: ${file} ===\n` +
              (file.startsWith('catalog')
                ? JSON.stringify({ title: `Widget ${i + 1}`, properties: { data: 'ref' } }, null, 2)
                : `# Observation guide ${i + 1}\n\n${'Compare each station window with its calibration record. '.repeat(40)}`),
          )
          .join('\n\n'),
      },
    ],
  },
};
// The agent looks at an app view (CM1): the image it saw, the view's last report, the gaps.
const viewReport = [
  'ParaView view of /data/runs/2026-11/ocean-heat/wave_series_with_a_long_descriptive_name.pvd',
  'Time step 6 of 6 (time 0.5), following the latest step.',
  ...Array.from(
    { length: 40 },
    (_, i) => `probe_${i + 1}: ${(0.1 * i).toFixed(2)} K at depth ${i * 25} m`,
  ),
];
const modelState = [
  'Model: whistle_assembly.step, 2 parts (body, plug); Z is up; lengths in millimetres',
  'Size of the shown parts, as modelled: 74.0 × 20.0 × 16.0 mm',
  'Camera: looking from the front (camera on the −Y side), orthographic projection',
  'Section: plane across Y at Y = 0.0 mm, keeping the side above (+Y); cut faces are filled solid',
  'Selected part: plug, 23.0 × 20.0 × 16.0 mm, 28 triangles',
  ...Array.from(
    { length: 36 },
    (_, i) =>
      `Measurement ${i + 1}: distance ${(1.6 + i * 0.25).toFixed(2)} mm (ΔX 0.00, ΔY 0.00, ΔZ ${(1.6 + i * 0.25).toFixed(2)}), edge to edge, on body`,
  ),
];
const lookPresented = (
  id: string,
  presentation: ToolInvocation['presentation'],
  state: ToolInvocation['state'] = 'succeeded',
  view = 'Open a ParaView view',
): ToolInvocation => ({
  ...tool(id, 'look_at_view', { view }, { ok: state === 'succeeded' }),
  state,
  presentation,
});
const looks: ToolInvocation[] = [
  lookPresented('look', {
    action: 'Look at view',
    subject: 'Open a ParaView view',
    summary: '1331×804 image, shown to the model',
    blocks: [
      {
        id: 'image',
        type: 'link',
        target: 'artifact',
        uri: 'art_look_1',
        label: 'What Open a ParaView view showed',
      },
      {
        id: 'view',
        type: 'text',
        label: 'View',
        text: 'Open a ParaView view, paraview view opened by paraview_open_view',
      },
      { id: 'context', type: 'code', label: 'Last reported', text: viewReport.join('\n') },
      {
        id: 'gaps',
        type: 'text',
        label: 'Snapshot gaps',
        severity: 'warning',
        text: 'Not in the image: a frame from another origin (frame_cross_origin).',
      },
    ],
  }),
  // A look at a client-rendered file view (FV-D3): the 3D view's composite and its state.
  lookPresented(
    'look-file',
    {
      action: 'Look at view',
      subject: 'whistle_assembly.step',
      summary: '1339×818 image, shown to the model',
      blocks: [
        {
          id: 'image',
          type: 'link',
          target: 'artifact',
          uri: 'art_look_2',
          label: 'What whistle_assembly.step showed',
        },
        {
          id: 'view',
          type: 'text',
          label: 'View',
          text: '3D model view of out/whistle_assembly.step',
        },
        { id: 'context', type: 'code', label: 'View state', text: modelState.join('\n') },
      ],
    },
    'succeeded',
    'whistle',
  ),
  { ...tool('look-running', 'look_at_view', { view: '' }, null), state: 'running' },
  lookPresented(
    'look-refused',
    {
      action: 'Look at view',
      subject: 'Preview a PDB structure',
      summary: 'The view is not on screen',
      status: 'failed',
      blocks: [
        {
          id: 'outcome',
          type: 'text',
          label: 'Not looked at',
          severity: 'warning',
          text: 'The view “Preview a PDB structure” is not on screen, so it cannot be looked at.',
        },
      ],
    },
    'failed',
  ),
];

// offer_plugin finding what the session facts do not list (clio-agent OL-D11): presentations
// produced by the agent's own presenter from synthetic candidates.
const offerTools = offerPluginTools as unknown as ToolInvocation[];
// Size and digest of tests/fixtures/gallery-sample.png, the page image the review recorded.
// Recorded from the service's own presenter, on answers of real files.
const modernCopies = modernCopyTools as unknown as ToolInvocation[];

const pageBytes = 50870;
const pageSha = '66dc0f645301503ee9296571bb966c04b0a1b97fdc5b7ba6742ff9d339ab578c';
const pagePath = (i: number) => `tmp/pdfs/page-${i}.png`;
const descriptor = (i: number) =>
  `{'type': 'clio.workspace_image.v1', 'path': '${pagePath(i)}', 'media_type': 'image/png', 'size_bytes': ${pageBytes}, 'sha256': '${pageSha}'}`;
const viewedBlock = (i: number, shown?: string) => ({
  id: 'workspace-file',
  type: 'workspace_file' as const,
  media_type: 'image/png',
  workspace_id: 'ws_review',
  path: pagePath(i),
  sha256: pageSha,
  ...(shown ? { status: 'attached_to_model', detail: shown } : {}),
});
const SCRIPT_SHOWN = "Shown to the model on its next step, with the run_code script's result.";
/** A script's run as clio-agent records it: its label, source and returned value. */
const scriptRun = (
  id: string,
  label: string,
  code: string,
  value: string,
  extra: ToolPresentationBlock[] = [],
): ToolInvocation => ({
  ...tool(id, 'run_code', { code, background: false, label }, `Value: ${value}`),
  title: 'Run code',
  presentation: {
    subject: 'target',
    summary: '',
    blocks: [
      { id: 'target', type: 'text', text: label, label },
      { id: 'script', type: 'code', text: code, label: 'Script', language: 'python' },
      { id: 'value', type: 'text', text: value, label: 'Value' },
      ...extra,
    ],
  },
});
const viewFromScript = (parent: string, i: number, overrides: Partial<ToolInvocation> = {}) => ({
  ...tool(`${parent}-view-${i}`, 'view_image', { path: pagePath(i) }, null),
  title: 'View image',
  parent_call_id: parent,
  started_at: `2026-11-01T00:00:0${i}Z`,
  duration_ms: 120,
  output: { type: 'clio.workspace_image.v1', path: pagePath(i), media_type: 'image/png' },
  presentation: { summary: '', blocks: [viewedBlock(i)] },
  ...overrides,
});
const PAGES_CODE =
  "import asyncio\nawait asyncio.gather(*(tools.view_image(path=f'tmp/pdfs/page-{i}.png') for i in range(1, 5)))";
const SHOWN_CODE = [
  'pages = []',
  'for i in (1, 2, 3):',
  '    try:',
  "        pages.append(await tools.view_image(path=f'tmp/pdfs/page-{i}.png'))",
  '    except ToolError as error:',
  '        print(error)',
  'pages',
].join('\n');
const LARGE_CODE = [
  'import json, statistics',
  'from pathlib import Path',
  '',
  "rows = json.loads(Path('data/stations.json').read_text())",
  'summary = {}',
  ...Array.from(
    { length: 30 },
    (_, i) => `summary['station_${i + 1}'] = statistics.mean(rows[${i}]['values'])`,
  ),
  'summary',
].join('\n');
const LARGE_VALUE = `{${Array.from(
  { length: 60 },
  (_, i) =>
    `'station_${i + 1}': {'mean': ${(i * 0.37).toFixed(2)}, 'flagged': ${i % 7 === 0 ? 'True' : 'False'}, 'note': None}`,
).join(', ')}}`;
// Functions of the person's own script (clio-agent's Python SDK): the calls carry the
// function's title, and what it returned as the server words it: fields, a table or text.
const returned = (
  text: string,
  type: 'text' | 'markdown' = 'text',
  summary = '',
): Partial<ToolInvocation> => ({
  presentation: { summary, blocks: [{ id: 'returned', type, text }] },
});
const ownTool = (
  id: string,
  name: string,
  title: string,
  input: unknown,
  output: unknown,
  overrides: Partial<ToolInvocation> = {},
): ToolInvocation => ({
  ...tool(id, name, input, output),
  title,
  presentation: { summary: '', blocks: [] },
  ...overrides,
});
const ownFailure = (error: Record<string, unknown> & { message: string }) => ({
  state: 'failed' as const,
  error: JSON.stringify(error),
  output: error,
  presentation: {
    summary: '',
    status: 'failed',
    blocks: [
      {
        id: 'execution-error',
        type: 'text' as const,
        label: 'Request failed',
        severity: 'error' as const,
        text: error.message,
      },
    ],
  },
});
const ownTools: ToolInvocation[] = [
  ownTool(
    'own-one',
    'find_customer',
    'Find customer',
    { name: 'Ada Park' },
    {
      id: 'c-17',
      plan: 'team',
      export_limit_mb: 50,
    },
    returned('- **id:** c-17\n- **plan:** team\n- **export\\_limit\\_mb:** 50', 'markdown'),
  ),
  ownTool(
    'own-many',
    'tickets',
    'Search tickets',
    { query: 'export stops', state: 'open', limit: 60 },
    Array.from({ length: 60 }, (_, i) => ({
      id: `T-${i}`,
      title: `Export stops at ${i} percent for a customer with a long description of the trouble`,
      state: 'open',
    })),
    returned(
      [
        '| id | title | state |',
        '| --- | --- | --- |',
        ...Array.from(
          { length: 60 },
          (_, i) =>
            `| T-${i} | Export stops at ${i} percent for a customer with a long story | open |`,
        ),
      ].join('\n'),
      'markdown',
      '60 results',
    ),
  ),
  ownTool(
    'own-none',
    'tickets',
    'Search tickets',
    { query: 'no such thing', limit: 50 },
    [],
    returned('The function returned an empty list.', 'text', 'No results'),
  ),
  ownTool(
    'own-note',
    'add_note',
    'Add note',
    {
      customer_id: 'c-17',
      note: `Her team plan exports at most 50 MB.\n\n${'Split the export by year, or move to a larger plan. '.repeat(20)}`,
    },
    'The note is on c-17.',
    returned('The note is on c-17.'),
  ),
  ownTool('own-running', 'sync_everything', 'sync_everything', { region: 'eu-west' }, null, {
    state: 'running',
  }),
  ownTool(
    'own-raised',
    'find_customer',
    'Find customer',
    { name: 'Ada' },
    null,
    ownFailure({
      error: 'script_tool_failed',
      tool: 'find_customer',
      reason: 'raised',
      message: "LookupError: no customer is named 'Ada'; try one of ['Ada Park', 'Bo Lind']",
    }),
  ),
  ownTool(
    'own-offline',
    'find_customer',
    'Find customer',
    { name: 'Ada Park' },
    null,
    ownFailure({
      error: 'script_tools_offline',
      tool: 'find_customer',
      started: false,
      message:
        'find_customer runs in the script that started this conversation, and that script is not running any more. The call was not made. Go on without this tool.',
    }),
  ),
  ownTool('own-stopped', 'sync_everything', 'sync_everything', { region: 'eu-west' }, null, {
    state: 'cancelled',
    error: 'turn cancelled by client',
  }),
];
const scriptTools: ToolInvocation[] = [
  // An agent that predates the "shown to the model" report (clio-agent #2272).
  scriptRun(
    'script-pages',
    'Inspect all four rendered pages',
    PAGES_CODE,
    `[${[1, 2, 3, 4].map(descriptor).join(', ')}]`,
  ),
  ...[1, 2, 3, 4].map((i) => viewFromScript('script-pages', i)),
  // An agent that attaches what a script viewed to the script's result.
  scriptRun(
    'script-shown',
    'Check the first three pages',
    SHOWN_CODE,
    `[${[1, 2].map(descriptor).join(', ')}]`,
    [
      ...[1, 2].map((i) => ({ ...viewedBlock(i, SCRIPT_SHOWN), id: `attached-${i}` })),
      // A picture from the conversation's scratch folder, as the server sends it: a text block
      // whose `path` is empty, not absent, with where the copy the model saw is read.
      {
        id: 'attached-3',
        type: 'text' as const,
        label: 'Viewed',
        text: '/home/review/.local/state/clio-agent/scratch/vm/sess_review/zoom.png',
        path: '',
        media_type: 'image/png',
        sha256: 'c'.repeat(64),
        uri: `/v1/sessions/sess_review/shown/${'c'.repeat(64)}`,
        status: 'attached_to_model',
        detail: SCRIPT_SHOWN,
      },
    ],
  ),
  ...[1, 2].map((i) =>
    viewFromScript('script-shown', i, {
      output: {
        attached_to_model: true,
        delivery: 'script_result',
        parent_call_id: 'script-shown',
      },
      presentation: { summary: 'Shown to the model', blocks: [viewedBlock(i, SCRIPT_SHOWN)] },
    }),
  ),
  viewFromScript('script-shown', 3, {
    state: 'failed',
    output: { error: { reason: 'view_image_script_limit' } },
    error:
      'The script already attached the most files one result may carry; page-3.png was NOT shown to the model.',
    presentation: { summary: '', blocks: [] },
  }),
  // A direct view the model saw, and one whose file has since gone.
  {
    ...tool(
      'view-direct',
      'view_image',
      { path: pagePath(1) },
      { attached_to_model: true, delivery: 'tool_result' },
    ),
    title: 'View image',
    presentation: {
      summary: 'Shown to the model',
      blocks: [viewedBlock(1, 'Shown to the model on its next step.')],
    },
  },
  {
    ...tool('view-gone', 'view_image', { path: 'tmp/pdfs/draft.png' }, null),
    title: 'View image',
    presentation: {
      summary: '',
      blocks: [{ ...viewedBlock(1), path: 'tmp/pdfs/draft.png' }],
    },
  },
  scriptRun('script-large', 'Summarise station means', LARGE_CODE, LARGE_VALUE),
  {
    ...scriptRun(
      'script-failed',
      'Render the cover',
      "await tools.view_image(path='cover.png')",
      '',
    ),
    presentation: {
      subject: 'target',
      summary: '',
      blocks: [
        { id: 'target', type: 'text', text: 'Render the cover', label: 'Render the cover' },
        {
          id: 'script',
          type: 'code',
          text: "await tools.view_image(path='cover.png')",
          label: 'Script',
          language: 'python',
        },
      ],
    },
    state: 'failed',
    error:
      'Traceback (most recent call last):\n  File "<script>", line 1\nFileNotFoundError: cover.png',
  },
];
// Search showcases: the producer's own blocks for web and literature search, as the
// agent records them (synthetic values, real shapes).
const searched = (
  id: string,
  name: string,
  input: Record<string, unknown>,
  output: Record<string, unknown>,
  presentation: ToolInvocation['presentation'],
): ToolInvocation => ({
  ...tool(id, name, input, { structuredContent: output }),
  presentation,
});
const webHits = Array.from({ length: 24 }, (_, i) => ({
  title: `Station drift study ${i + 1}: GNSS velocities across the Basin and Range`,
  url: `https://research.example.org/drift/${i + 1}`,
  date: `2026-0${(i % 9) + 1}-1${i % 10}`,
  snippet: `Velocity residuals for station ${i + 1} after removing seasonal terms. `.repeat(3),
}));
const rotatedNote = {
  id: 'note-0',
  type: 'text' as const,
  severity: 'warning' as const,
  text: 'Keenable: The search moved to the next source in the person’s order. (allowance used up) Until 18:00.',
};
const webSearch = searched(
  'web-search',
  'web_search',
  { query: 'GNSS station drift Basin and Range', limit: 24 },
  { ok: true, query: 'GNSS station drift Basin and Range', source: 'exa', results: webHits },
  {
    action: 'Search',
    subject: 'subject',
    summary: '24 results from Exa',
    blocks: [
      { id: 'subject', type: 'text', text: 'GNSS station drift Basin and Range' },
      rotatedNote,
      ...webHits.flatMap((hit, i) => [
        {
          id: `result-${i}`,
          type: 'link' as const,
          target: 'url' as const,
          uri: hit.url,
          label: hit.title,
        },
        { id: `result-${i}-snippet`, type: 'text' as const, text: `${hit.date} ${hit.snippet}` },
      ]),
      {
        id: 'payload',
        type: 'link',
        target: 'resource',
        uri: '/workspace/.clio/search/exa-answer.json',
        label: 'Full answer from the search source',
      },
    ],
  },
);
const webSearchFailed = searched(
  'web-search-failed',
  'web_search',
  { query: 'tide gauge datum change 2026' },
  {
    ok: false,
    error: {
      code: 'search_all_sources_unavailable',
      message: 'Every enabled source is cooling down or failed.',
    },
    notes: [{ code: 'search_source_allowance_used', source: 'keenable', until: '18:00' }],
  },
  {
    summary: '',
    blocks: [
      {
        id: 'content-0',
        type: 'text',
        label: 'Request failed',
        severity: 'error',
        text: 'Every enabled source is cooling down or failed.',
      },
    ],
  },
);
const pageText = `# Basin and Range GNSS network\n\n${'The network records daily positions for 412 stations. '.repeat(80)}`;
const fetchSubject = (uri: string, label: string) => ({
  id: 'subject',
  type: 'link' as const,
  target: 'url' as const,
  uri,
  label,
});
const webFetchLocal = searched(
  'fetch-local',
  'web_fetch',
  { url: 'https://network.example.org/basin' },
  {
    ok: true,
    url: 'https://network.example.org/basin',
    title: 'Basin and Range GNSS network',
    reader: 'local',
    content: pageText,
  },
  {
    action: 'Read',
    subject: 'subject',
    summary: 'Read on this computer',
    blocks: [
      fetchSubject('https://network.example.org/basin', 'Basin and Range GNSS network'),
      { id: 'content', type: 'markdown', text: pageText },
    ],
  },
);
const webFetchHosted = searched(
  'fetch-hosted',
  'web_fetch',
  { url: 'https://journal.example.org/article/88' },
  {
    ok: true,
    url: 'https://journal.example.org/article/88',
    title: 'Crustal strain from dense GNSS',
    reader: 'jina',
    content: 'Strain rates exceed 20 nanostrain per year.',
  },
  {
    action: 'Read',
    subject: 'subject',
    summary: 'Read through Jina Reader',
    blocks: [
      fetchSubject('https://journal.example.org/article/88', 'Crustal strain from dense GNSS'),
      {
        id: 'note-0',
        type: 'text',
        severity: 'warning',
        text: 'Jina Reader: The page was read through a hosted reader after a local fetch failed. (HTTP 403)',
      },
      { id: 'content', type: 'markdown', text: 'Strain rates exceed 20 nanostrain per year.' },
    ],
  },
);
const webFetchFailed = searched(
  'fetch-failed',
  'web_fetch',
  { url: 'https://archive.example.org/scan.pdf' },
  {
    ok: false,
    url: 'https://archive.example.org/scan.pdf',
    pdf_path: '/workspace/.clio/downloads/scan.pdf',
    error: {
      code: 'fetch_failed',
      message: 'The page could not be read.',
      detail: 'PDF saved; read it with view_pdf',
    },
  },
  {
    subject: 'subject',
    summary: '',
    blocks: [
      fetchSubject('https://archive.example.org/scan.pdf', 'https://archive.example.org/scan.pdf'),
      {
        id: 'content-0',
        type: 'text',
        label: 'Request failed',
        severity: 'error',
        text: 'The page could not be read. (PDF saved; read it with view_pdf)',
      },
      {
        id: 'pdf',
        type: 'link',
        target: 'resource',
        uri: '/workspace/.clio/downloads/scan.pdf',
        label: 'Saved PDF',
      },
    ],
  },
);
const work = (prefix: string, i: number, found = false) => [
  {
    id: `${prefix}-${i}`,
    type: 'link' as const,
    target: 'url' as const,
    uri: `https://doi.org/10.5555/${prefix}.${i}`,
    label: `${prefix === 'work' ? 'Interseismic' : prefix === 'references' ? 'Referenced' : 'Citing'} strain accumulation study ${i + 1}`,
  },
  {
    id: `${prefix}-${i}-cite`,
    type: 'text' as const,
    text: `Rivera et al., Journal of Geophysical Research, ${2010 + (i % 15)}, doi:10.5555/${prefix}.${i}${found ? ', found in OpenAlex, Crossref' : ''}`,
  },
];
const literatureSearch = searched(
  'literature-search',
  'literature_search',
  { query: 'interseismic strain GNSS', limit: 30 },
  {
    ok: true,
    query: 'interseismic strain GNSS',
    sources: ['openalex', 'crossref', 'arxiv'],
    works: Array.from({ length: 30 }, (_, i) => ({
      title: `Interseismic strain accumulation study ${i + 1}`,
    })),
  },
  {
    action: 'Search literature',
    subject: 'subject',
    summary: '30 works from OpenAlex, Crossref, arXiv',
    blocks: [
      { id: 'subject', type: 'text', text: 'interseismic strain GNSS' },
      {
        id: 'note-0',
        type: 'text',
        severity: 'warning',
        text: 'Semantic Scholar: A literature source failed; the others answered. (no key saved)',
      },
      ...Array.from({ length: 30 }, (_, i) => work('work', i, i % 2 === 0)).flat(),
      {
        id: 'payload',
        type: 'link',
        target: 'resource',
        uri: '/workspace/.clio/search/literature.json',
        label: 'Every work found, with full abstracts',
      },
    ],
  },
);
const literatureLookup = searched(
  'literature-lookup',
  'literature_lookup',
  { id: '10.5555/work.0', include: ['references', 'cited_by', 'versions'] },
  {
    ok: true,
    work: { title: 'Interseismic strain accumulation study 1' },
    references: [],
    cited_by: [],
    versions: [],
  },
  {
    action: 'Look up',
    subject: 'subject',
    summary: '40 references, 12 cited by, 2 other versions',
    blocks: [
      { ...work('work', 0)[0], id: 'subject' },
      work('work', 0)[1],
      {
        id: 'abstract',
        type: 'markdown',
        text: 'We estimate interseismic strain from 412 continuous stations.',
      },
      { id: 'references-heading', type: 'text', text: 'References (40)' },
      ...Array.from({ length: 40 }, (_, i) => work('references', i)).flat(),
      { id: 'cited_by-heading', type: 'text', text: 'Cited by (12)' },
      ...Array.from({ length: 12 }, (_, i) => work('cited_by', i)).flat(),
      { id: 'versions-heading', type: 'text', text: 'Other versions (2)' },
      {
        id: 'version-0',
        type: 'link',
        target: 'url',
        uri: 'https://doi.org/10.48550/arXiv.2601.0001',
        label: 'is preprint of: 10.48550/arXiv.2601.0001',
      },
      {
        id: 'version-1',
        type: 'link',
        target: 'url',
        uri: 'https://doi.org/10.5555/dataset.9',
        label: 'is supplemented by: 10.5555/dataset.9',
      },
    ],
  },
);
const BROWSER_APP_DESKTOP_PNG =
  'data:image/png;base64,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';

const BROWSER_APP_MOBILE_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAIIAAADcCAIAAAAz5e4tAAAEPElEQVR42u3dP4sTQRiA8cle+hSKFqJWFgqHjYhY2OonsBCxslIQC7urr7MQQT+AiIWfQFsLOcRGBBvBf3CNnIVgIeKpReAIcbPJ5nY3M7O/pzrMnrnMk/d9Z2ff3RmMDp8KWDWFIaABNNAAGmjADIazXnj75mUfPv/66fOiATTQABpoAA00gIYUGLjeIBpAAw2ggQbQEPWE9eev30ZBNIAGGkADDaAhpNcg837b6DTO+okj9TSEEM6cOmbgGuT1uy+SktoAGmgADTSAhrxO32Zx6fKNFD/ns6cPRQNooAE00IC2Z0qRTzlEAzqMhoRY29wa/7C7cU40rNjB1M80rMZBEiZqJ6XRk6+RO/jx8cMsN5+un+zmbzh6eCQazJRAAw2goYenb9+vHIr+Qx0qnZ7GfBKXZzT8P+KRn0hnm5Qmxz3+xYyc15TiH30lmgbQQANooAE9ap5MuldBNNAAGmgADZonQw8av7KNhrQav/LUkFzjV4btYjE0fgXtYmZKoIEG0OD0LcTZLpZe41ee0ZBc41e2SSmtxq+c28VyHX0lOp1oqHhgJYL9GyQl0EADaKABNDhvsH9DsH9DsH8D1AYaQAMNoAE00IBGNDx4/NzYiQYaQAMNoIGGUPPeNHStYeyAiRVryL61NJmkNDYhIJRoGhCPBnlJNNCA2DSYuUYUDcqDpEQD4tGgPEQUDcpDyOD29P8t9iTIipgd9Ce8hs0+UmHpUSt9xGd/UlzRzZd6uTrfn9WqIp50VFoG1IYQzzNisg+IYZyVuamSU/EWUcVZ0caXuo0v7/6Lf8wRNoy2KjQSELOesT7ZUxJDWKS0GeXa5latIat4zv2k17r/bXUwLSe1yHWDz7l7DexunNt7qVaorW1uNZ7QZj7W6u377Yrb06vvb7j1eXT/+Pe5733r8yiEsMiRdY8fH9nqwdXH37x6MZTdnj7rKQHLayh9p1oZv25qXnAzjSX23FjkVyYjYLnMU6GhyHXj4eUOLk04U//YRkkfRj5HKi2tFUV16cnPVNHu+JpKkdNm3PusnJNFe/GX4o2Gud/ZNiavTW3DtJLTiCKhjLTI1kuJLgUOU/yj9/L4VBZKdzk21c6MzJ5kX7Q6TBXXNfc/antls+36KRr60pijXSx3DaV5KZ61ZdGAbjX0+Sp/dNEwd60GRWczGQ5WXxuy33c7pRLNQVjhmpLRN2GlATTQABpoAA00gIZea6hoYIVooAE00AAaaAANNCB0exG0YmNdhG5uyIWkRANooAE00GAIoj5veLEzMDqNc+Hg39qnb2cPiJUmefXtj6SkNoAGGkADDaChH/e+Hbj9qA/j8u3eNdEgKYEGGkCDmVLkUwjRABpoQAK14c7G3fg/1d3NO6IBNNAAGmhAaO3+hhc7A31Koek+pVntYgZaUgINNCDUWMyoaH2FO0ElJdBAA2igATT0iH9n3YpZRD4FVgAAAABJRU5ErkJggg==';

const browserAppArtifacts: Record<string, Artifact> = {
  art_shot_desktop: {
    id: 'art_shot_desktop',
    session_id: 'parent',
    workspace_id: 'ws_review',
    name: 'oscillator-decay-1440.png',
    media_type: 'image/png',
    uri: 'artifact://art_shot_desktop',
    size: 49152,
    created_at: '2026-12-18T23:40:02Z',
    session_relation: 'produced',
  },
  art_shot_mobile: {
    id: 'art_shot_mobile',
    session_id: 'parent',
    workspace_id: 'ws_review',
    name: 'oscillator-decay-390.png',
    media_type: 'image/png',
    uri: 'artifact://art_shot_mobile',
    size: 31744,
    created_at: '2026-12-18T23:40:03Z',
    session_relation: 'produced',
  },
};

const browserAppArtifactUrls: Record<string, string> = {
  art_shot_desktop: BROWSER_APP_DESKTOP_PNG,
  art_shot_mobile: BROWSER_APP_MOBILE_PNG,
};

const BROWSER_APP_CODE = [
  'page = await browser.open(',
  '    f"http://127.0.0.1:18815/?access_token={token}",',
  '    label="Oscillator decay explorer",',
  '    presentation="app",',
  ')',
  'desktop = await page.screenshot(width=1440)',
  'mobile = await page.screenshot(width=390)',
  '{"page": page.id, "desktop": desktop, "mobile": mobile}',
].join('\n');

const browserAppTools: ToolInvocation[] = [
  {
    ...tool(
      'call_browser_app_check',
      'run_python',
      {
        code: BROWSER_APP_CODE,
        background: false,
        label: 'Open local app and inspect desktop & phone layouts',
      },
      "Value: {'page': 'p2', 'desktop': 'scratch/browser/p2-1440.png', 'mobile': 'scratch/browser/p2-390.png'}",
    ),
    title: 'Run Python',
    started_at: '2026-12-18T23:40:00Z',
    duration_ms: 1920,
    presentation: {
      subject: 'target',
      summary: '',
      blocks: [
        {
          id: 'target',
          type: 'text',
          text: 'Open local app and inspect desktop & phone layouts',
          label: 'Open local app and inspect desktop & phone layouts',
        },
        {
          id: 'script',
          type: 'code',
          text: BROWSER_APP_CODE,
          label: 'Script',
          language: 'python',
        },
        {
          id: 'value',
          type: 'text',
          text: "{'page': 'p2', 'desktop': 'scratch/browser/p2-1440.png', 'mobile': 'scratch/browser/p2-390.png'}",
          label: 'Value',
        },
      ],
    },
  },
  {
    ...tool(
      'call_browser_open_app',
      'browser_open',
      {
        url: 'http://127.0.0.1:18815/?access_token=[redacted]',
        label: 'Oscillator decay explorer',
        presentation: 'app',
      },
      {
        page: {
          id: 'p2',
          url: 'http://127.0.0.1:18815/?access_token=[redacted]',
          title: 'Oscillator decay explorer',
          host: '127.0.0.1',
        },
        opened: true,
        label: 'Oscillator decay explorer',
        presentation: 'app',
      },
    ),
    title: 'Open page',
    parent_call_id: 'call_browser_app_check',
    started_at: '2026-12-18T23:40:01Z',
    duration_ms: 420,
    presentation: {
      subject: 'subject',
      summary: 'Opened p2 as an app',
      blocks: [
        {
          id: 'subject',
          type: 'text',
          label: 'http://127.0.0.1:18815/?access_token=[redacted]',
          text: 'http://127.0.0.1:18815/?access_token=[redacted]',
        },
        {
          id: 'presentation',
          type: 'text',
          text: 'Opened as an app (address hidden)',
        },
        {
          id: 'page',
          type: 'link',
          target: 'url',
          uri: 'http://127.0.0.1:18815/?access_token=[redacted]',
          label: 'Oscillator decay explorer',
        },
      ],
    },
  },
  {
    ...tool(
      'call_browser_shot_desktop',
      'browser_screenshot',
      { page: 'p2', width: 1440 },
      {
        page: {
          id: 'p2',
          url: 'http://127.0.0.1:18815/?access_token=[redacted]',
          title: 'Oscillator decay explorer',
          host: '127.0.0.1',
        },
        screenshot: {
          path: 'scratch/browser/p2-1440.png',
          media_type: 'image/png',
          size_bytes: 49152,
          width: 1440,
          artifact_id: 'art_shot_desktop',
        },
      },
    ),
    title: 'Screenshot page',
    parent_call_id: 'call_browser_app_check',
    started_at: '2026-12-18T23:40:02Z',
    duration_ms: 610,
    presentation: {
      subject: 'subject',
      summary: 'PNG, 48 KB at 1440 px wide',
      blocks: [
        {
          id: 'subject',
          type: 'text',
          label: '127.0.0.1 at 1440 px wide',
          text: '127.0.0.1 at 1440 px wide',
        },
        {
          id: 'screenshot',
          type: 'link',
          target: 'artifact',
          uri: 'art_shot_desktop',
          label: 'Screenshot of Oscillator decay explorer at 1440 px wide (48 KB PNG)',
          media_type: 'image/png',
        },
      ],
    },
  },
  {
    ...tool(
      'call_browser_shot_mobile',
      'browser_screenshot',
      { page: 'p2', width: 390 },
      {
        page: {
          id: 'p2',
          url: 'http://127.0.0.1:18815/?access_token=[redacted]',
          title: 'Oscillator decay explorer',
          host: '127.0.0.1',
        },
        screenshot: {
          path: 'scratch/browser/p2-390.png',
          media_type: 'image/png',
          size_bytes: 31744,
          width: 390,
          artifact_id: 'art_shot_mobile',
        },
      },
    ),
    title: 'Screenshot page',
    parent_call_id: 'call_browser_app_check',
    started_at: '2026-12-18T23:40:03Z',
    duration_ms: 740,
    presentation: {
      subject: 'subject',
      summary: 'PNG, 31 KB at 390 px wide',
      blocks: [
        {
          id: 'subject',
          type: 'text',
          label: '127.0.0.1 at 390 px wide',
          text: '127.0.0.1 at 390 px wide',
        },
        {
          id: 'screenshot',
          type: 'link',
          target: 'artifact',
          uri: 'art_shot_mobile',
          label: 'Screenshot of Oscillator decay explorer at 390 px wide (31 KB PNG)',
          media_type: 'image/png',
        },
      ],
    },
  },
  {
    ...tool('browser-shot-running', 'browser_screenshot', { page: 'p2', width: 390 }, null),
    title: 'Screenshot page',
    state: 'running',
    presentation: {
      subject: 'subject',
      summary: '',
      blocks: [
        {
          id: 'subject',
          type: 'text',
          label: 'p2 at 390 px wide',
          text: 'p2 at 390 px wide',
        },
      ],
    },
  },
  {
    ...tool(
      'browser-shot-failed',
      'browser_screenshot',
      { page: 'p2', width: 120 },
      {
        error: {
          code: 'browser_argument_invalid',
          message: 'width is between 240 and 3840 pixels',
        },
      },
    ),
    title: 'Screenshot page',
    state: 'failed',
    error: 'browser_argument_invalid: width is between 240 and 3840 pixels',
    presentation: {
      subject: 'subject',
      summary: '',
      status: 'failed',
      blocks: [
        {
          id: 'subject',
          type: 'text',
          label: 'p2 at 120 px wide',
          text: 'p2 at 120 px wide',
        },
        {
          id: 'error',
          type: 'text',
          label: 'Request failed',
          severity: 'error',
          text: 'browser_argument_invalid: width is between 240 and 3840 pixels',
        },
      ],
    },
  },
  {
    ...tool('browser-shot-interrupted', 'browser_screenshot', { page: 'p2', width: 390 }, null),
    title: 'Screenshot page',
    state: 'interrupted',
    error: 'Stopped while resizing viewport to 390 px',
    presentation: {
      subject: 'subject',
      summary: 'Stopped while resizing viewport to 390 px',
      status: 'interrupted',
      blocks: [
        {
          id: 'subject',
          type: 'text',
          label: 'p2 at 390 px wide',
          text: 'p2 at 390 px wide',
        },
        {
          id: 'interrupted',
          type: 'text',
          severity: 'warning',
          text: 'Stopped while resizing viewport to 390 px.',
        },
      ],
    },
  },
];

export const fixture: {
  tools: ToolInvocation[];
  subagents: Record<string, SubagentRun>;
  artifacts: Record<string, Artifact>;
  artifactUrls: Record<string, string>;
} = {
  artifacts: { ...browserAppArtifacts, ...documentLookArtifacts },
  artifactUrls: { ...browserAppArtifactUrls, ...documentLookArtifactUrls },
  subagents: {
    build: {
      id: 'build',
      session_id: 'parent',
      child_session_id: 'child-build',
      title: 'Build package',
      state: 'completed',
    },
    audit: {
      id: 'audit',
      session_id: 'parent',
      child_session_id: 'child-audit',
      title: 'Independent audit',
      state: 'completed',
    },
  },
  tools: [
    tool(
      'delegate',
      'spawn_agent_task',
      {
        name: 'Independent audit',
        agent: 'standard',
        model: 'model-review',
        task: 'Check the package against the original observations.\n'.repeat(200),
      },
      { handle: 'audit', session_id: 'child-audit' },
    ),
    tool(
      'waiting',
      'wait_tasks',
      { tasks: ['build', 'audit'] },
      { outcomes: [], pending: ['build', 'audit'] },
    ),
    tool(
      'returned',
      'wait_tasks',
      { tasks: ['build', 'audit'] },
      {
        outcomes: [
          { handle: 'build', result: { answer: report('Build package report') } },
          { handle: 'audit', result: { answer: report('Independent audit report') } },
        ],
        pending: [],
      },
    ),
    tool(
      'search',
      'query_tasks',
      { query: 'calibration', scope: 'conversation', status: 'completed' },
      {
        matches: Array.from({ length: 96 }, (_, i) => ({
          name: `Calibration review ${i + 1}`,
          excerpt: `Station ${i + 1} calibration window was checked against the recorded observations.`,
        })),
      },
    ),
    tool(
      'models',
      'list_models',
      {},
      {
        models: Array.from({ length: 128 }, (_, i) => ({
          name: `Model ${i + 1}`,
          context: 32000,
          vision: i % 2 === 0,
          tools: true,
          notes: 'Recorded provider capabilities',
        })),
      },
    ),
    skillBatch,
    {
      ...tool('skill-running', 'load_skill', { skill_id: 'work-with-ndp' }, null),
      state: 'running',
    },
    {
      ...tool(
        'skill-failed',
        'load_skill',
        { skill_id: 'work-with-ndp', file: 'missing.md' },
        null,
      ),
      state: 'failed',
      error: "bundled file 'missing.md' not found in skill 'work-with-ndp'",
    },
    ...partialChangeTools,
    ...looks,
    ...documentLookTools,
    ...scriptTools,
    ...ownTools,
    ...cadBuildTools,
    ...browserAppTools,
    webSearch,
    webSearchFailed,
    webFetchLocal,
    webFetchHosted,
    webFetchFailed,
    literatureSearch,
    literatureLookup,
    ...offerTools,
    ...modernCopies,
  ],
};
