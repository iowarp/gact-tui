import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { createEntityState, reduceTransportFrame, type EntityState } from '@clio/core/v3';
import { ForcedTheme } from '../../src/theme/forced-theme';
import '../../src/index.css';
import '../../src/lib/shortcuts/view-kit';
import { ArchiveConnectionProvider } from '../../src/providers/connection-provider';
import { AppearanceProvider } from '../../src/providers/appearance-provider';
import { ConversationDisplayProvider } from '../../src/providers/conversation-display-provider';
import { ClioConversation } from '../../src/components/clio/conversation';
import { TranscriptDisclosures } from '../../src/components/clio/transcript-disclosures';
import { ClioMotionProvider } from '../../src/components/clio/motion';
import { Button } from '@clio/view-kit/react/button';
import { TooltipProvider } from '@clio/view-kit/react/tooltip';

/*
 * A call whose arguments are being written, from synthetic frames of the event stream that go
 * through the production reducer into the production conversation. No model and no agent.
 * `?case=plugin&at=60` stands still after 60 percent; without `at` it plays.
 */

const SESSION = 'writing-fixture';
const view = Array.from(
  { length: 340 },
  (_, n) =>
    `  // Frame ${n}: the detector moves ${(n * 0.25).toFixed(2)}° and the plot follows.\n` +
    `  frames.push({ index: ${n}, angle: ${n * 0.25}, label: "scan ${n} of 340" });\n`,
).join('');
const files = {
  'plugin.py':
    '"""Shows a diffraction scan."""\n\nfrom clio import Plugin, tool, view\n\n\n' +
    '@tool(read_only=True)\ndef peaks(path: str) -> list[float]:\n    """The peaks of a scan."""\n    return [28.4, 47.3, 56.1]\n',
  'views/scan.js': `export function scan(frames) {\n${view}  return frames;\n}\n`,
};
const components = [
  { id: 'root', component: 'Column', children: ['title', 'plot'] },
  { id: 'title', component: 'Text', text: 'Beam current, last night' },
  ...Array.from({ length: 12 }, (_, n) => ({
    id: `plot-${n}`,
    component: 'LineChart',
    title: `Detector ${n + 1}`,
    encoding: { x: 'time', y: 'current', color: 'run' },
  })),
];

type Field = { path: string[]; form: 'text' | 'json'; text: string };
interface Case {
  tool: string;
  fields: Field[];
  input: Record<string, unknown>;
  /** What becomes of the call when the last piece is there. */
  end: 'runs' | 'stopped' | 'invalid' | 'whole';
}
const text = (value: string, ...path: string[]): Field => ({ path, form: 'text', text: value });
const file = (end: Case['end']): Case => ({
  tool: 'fs_write_file',
  fields: [text('views/scan.js', 'path'), text(files['views/scan.js'], 'content')],
  input: { path: 'views/scan.js', content: files['views/scan.js'] },
  end,
});
const CASES: Record<string, Case> = {
  plugin: {
    tool: 'make_plugin',
    fields: [
      text('diffraction-scan', 'name'),
      ...Object.entries(files).map(([name, body]) => text(body, 'files', name)),
    ],
    input: { name: 'diffraction-scan', files },
    end: 'runs',
  },
  file: file('runs'),
  stopped: file('stopped'),
  invalid: file('invalid'),
  whole: file('whole'),
  widget: {
    tool: 'create_a2ui_surface',
    fields: [
      text('beam-current', 'surface_id'),
      { path: ['components'], form: 'json', text: JSON.stringify(components) },
    ],
    input: { surface_id: 'beam-current', components },
    end: 'runs',
  },
  undeclared: {
    tool: 'lab_submit_protocol',
    fields: [
      text('Overnight scan', 'title'),
      text('Cool the stage to 80 K.\nWait ten minutes.\n'.repeat(60), 'protocol'),
    ],
    input: { title: 'Overnight scan' },
    end: 'runs',
  },
};
/** What the server shows of a file that was written. */
const DIFF = {
  action: 'Write',
  summary: '',
  subject: 'file',
  blocks: [
    { id: 'file', type: 'link', target: 'file', uri: 'views/scan.js', label: 'views/scan.js' },
    {
      id: 'diff',
      type: 'diff',
      text: `--- /dev/null\n+++ b/views/scan.js\n@@ -0,0 +1,683 @@\n${files['views/scan.js']
        .trimEnd()
        .split('\n')
        .map((line) => `+${line}`)
        .join('\n')}`,
    },
  ],
};
const chosen = new URLSearchParams(location.search);
const name = chosen.get('case') ?? 'plugin';
const still = chosen.get('at') === null ? undefined : Number(chosen.get('at'));
const scenario = CASES[name] ?? CASES.plugin!;
const total = scenario.fields.reduce((sum, field) => sum + field.text.length, 0);
const PIECE = 90;
const LAST = Math.ceil(total / PIECE);

let sequence = 0;
function frame(state: EntityState, type: string, payload: unknown, entity?: string): EntityState {
  sequence += 1;
  return reduceTransportFrame(state, {
    cursor: '',
    data: {
      protocol_version: '0.3',
      type,
      occurred_at: new Date().toISOString(),
      scope: { connection_id: 'fixture', session_id: SESSION },
      entity_id: entity,
      entity_revision: sequence,
      payload,
    },
  } as Parameters<typeof reduceTransportFrame>[1]);
}

const began = Date.now();
/** The new text of each argument between two amounts written. */
function delta(from: number, to: number, state: string, reason?: string) {
  let before = 0;
  const fields = scenario.fields.flatMap((field) => {
    const start = Math.max(0, from - before);
    const end = Math.min(field.text.length, to - before);
    before += field.text.length;
    if (end <= start) return [];
    const written = field.text.slice(0, end);
    return [
      {
        path: field.path,
        form: field.form,
        offset: start,
        text: field.text.slice(start, end),
        lines: written.split('\n').length - (written.endsWith('\n') ? 1 : 0),
        done: end === field.text.length,
      },
    ];
  });
  return {
    call_id: 'call_1',
    block_id: 'live_call_1_call',
    message_id: 'reply',
    agent_id: 'main',
    tool: scenario.tool,
    state,
    ...(reason ? { reason } : {}),
    started_at: new Date(began).toISOString(),
    elapsed_ms: Date.now() - began,
    fields,
  };
}

function initial(): EntityState {
  const state = frame(
    createEntityState(),
    'message.upserted',
    {
      id: 'reply',
      session_id: SESSION,
      role: 'assistant',
      created_at: new Date(began).toISOString(),
      blocks: [
        { id: 'said', type: 'text', channel: 'answer', text: 'I’ll write it now.', sequence: 1 },
      ],
    },
    'reply',
  );
  return scenario.end === 'whole'
    ? state
    : frame(state, 'tool.input.delta', delta(0, 0, 'writing'));
}

function call(state: string, more: Record<string, unknown> = {}) {
  return {
    id: 'call_1',
    session_id: SESSION,
    name: scenario.tool,
    state,
    input: scenario.input,
    started_at: new Date().toISOString(),
    ...more,
  };
}

function finish(state: EntityState): EntityState {
  if (scenario.end === 'stopped')
    return frame(state, 'tool.input.delta', delta(0, 0, 'stopped', 'cancelled'));
  const block = { id: 'live_call_1_call', type: 'tool', tool_id: 'call_1', sequence: 2 };
  const invalid = scenario.end === 'invalid';
  const reason =
    'The arguments are not valid JSON (Unterminated string starting at: line 1 column 39), so the call did not run.';
  let next = frame(state, 'tool.upserted', call('running'), 'call_1');
  next = frame(next, 'message.block.upserted', { message_id: 'reply', block }, block.id);
  return frame(
    next,
    'tool.upserted',
    call(invalid ? 'failed' : 'succeeded', {
      completed_at: new Date().toISOString(),
      duration_ms: 40,
      ...(invalid
        ? {
            error: reason,
            input: { ...scenario.input, content: files['views/scan.js'].slice(0, total * 0.6) },
          }
        : { output: { saved: true } }),
      ...(scenario.tool === 'fs_write_file' && !invalid ? { presentation: DIFF } : {}),
    }),
    'call_1',
  );
}

function at(amount: number): EntityState {
  let state = initial();
  for (let piece = 0; piece < amount; piece += 1)
    state = frame(
      state,
      'tool.input.delta',
      delta(piece * PIECE, (piece + 1) * PIECE, piece + 1 === LAST ? 'written' : 'writing'),
    );
  return state;
}

function Review() {
  const [run, setRun] = useState(0);
  const [state, setState] = useState(() =>
    still === undefined ? initial() : at(Math.round((LAST * Math.min(still, 100)) / 100)),
  );
  useEffect(() => {
    if (still !== undefined) {
      if (still > 100) setState((known) => finish(known));
      return;
    }
    let piece = 0;
    const until = { runs: LAST, whole: 40 }[scenario.end as string] ?? Math.round(LAST * 0.6);
    const timer = window.setInterval(() => {
      piece += 1;
      if (piece > until) {
        window.clearInterval(timer);
        setState(finish);
      } else if (scenario.end !== 'whole') {
        const next = delta(
          (piece - 1) * PIECE,
          piece * PIECE,
          piece === LAST ? 'written' : 'writing',
        );
        setState((known) => frame(known, 'tool.input.delta', next));
      }
    }, 50);
    return () => window.clearInterval(timer);
  }, [run]);
  return (
    <TranscriptDisclosures sessionId={SESSION}>
      <div className="flex h-dvh min-w-0 flex-col bg-background text-foreground">
        <header className="flex shrink-0 flex-wrap items-center gap-2 border-b px-5 py-2 text-xs text-muted-foreground">
          <p>Synthetic frames through the production reducer and conversation.</p>
          {Object.keys(CASES).map((key) => (
            <a
              className={key === name ? 'font-medium text-foreground' : ''}
              href={`?case=${key}`}
              key={key}
            >
              {key}
            </a>
          ))}
          <Button
            onClick={() => {
              setState(initial());
              setRun(run + 1);
            }}
            size="sm"
            variant="outline"
          >
            Play again
          </Button>
        </header>
        <main className="min-h-0 min-w-0 flex-1">
          <ClioConversation
            sessionId={SESSION}
            messages={Object.values(state.messages)}
            tools={state.tools}
            tasks={{}}
            subagents={{}}
            artifacts={{}}
            surfaces={{}}
            preparation={{
              sessionState: Object.values(state.tools).some((tool) => tool.state === 'cancelled')
                ? 'idle'
                : 'running',
              activeTurnId: 'live-run',
            }}
          />
        </main>
      </div>
    </TranscriptDisclosures>
  );
}

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
createRoot(document.getElementById('root')!).render(
  <QueryClientProvider client={client}>
    <ArchiveConnectionProvider>
      <ForcedTheme theme={chosen.get('theme') === 'dark' ? 'dark' : 'light'}>
        <AppearanceProvider>
          <ClioMotionProvider>
            <ConversationDisplayProvider>
              <TooltipProvider>
                <Review />
              </TooltipProvider>
            </ConversationDisplayProvider>
          </ClioMotionProvider>
        </AppearanceProvider>
      </ForcedTheme>
    </ArchiveConnectionProvider>
  </QueryClientProvider>,
);
