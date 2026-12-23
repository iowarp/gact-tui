import type { SubagentRun, ToolInvocation, ToolPresentationBlock } from '@clio/core/v3';
import offerPluginTools from './fixtures/offer-plugin-tools.json';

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
    [1, 2].map((i) => ({ ...viewedBlock(i, SCRIPT_SHOWN), id: `attached-${i}` })),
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
export const fixture: { tools: ToolInvocation[]; subagents: Record<string, SubagentRun> } = {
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
    ...looks,
    ...scriptTools,
    ...ownTools,
    webSearch,
    webSearchFailed,
    webFetchLocal,
    webFetchHosted,
    webFetchFailed,
    literatureSearch,
    literatureLookup,
    ...offerTools,
  ],
};
