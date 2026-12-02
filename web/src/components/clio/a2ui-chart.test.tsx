import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

// jsdom has no 2D canvas: the chart falls back to Vega's SVG renderer, and
// Vega (which probes a canvas for text metrics at import) estimates quietly.
vi.hoisted(() => {
  HTMLCanvasElement.prototype.getContext = () => null;
  const measure = HTMLElement.prototype.getBoundingClientRect;
  HTMLElement.prototype.getBoundingClientRect = function () {
    if (this.getAttribute('data-slot') === 'a2ui-chart-view') {
      return new DOMRect(0, 0, 640, 320);
    }
    return measure.call(this);
  };
});

import type { View } from 'vega';
import type { Result } from 'vega-embed';

const repository = vi.hoisted(() => ({
  artifactTableExport: vi.fn(),
  artifactTableQuery: vi.fn(),
}));
const embedded = vi.hoisted(() => ({ views: [] as View[] }));

vi.mock('@/hooks/use-repository', () => ({ useRepository: () => repository }));
vi.mock('@/providers/connection-provider', () => ({
  useConnectionSettings: () => ({ settings: { endpoint: 'http://127.0.0.1:8790' } }),
}));
// The real vega-embed, with each embedded view kept for the test to inspect.
vi.mock('vega-embed', async (importOriginal) => {
  const original = await importOriginal<typeof import('vega-embed')>();
  return {
    ...original,
    default: async (...args: Parameters<typeof original.default>): Promise<Result> => {
      const result = await original.default(...args);
      embedded.views.push(result.view);
      return result;
    },
  };
});

import { ClioChart, type ClioChartProps } from './a2ui-chart';

const ROWS = [
  { t: 0, v: 1.5, run: 'a' },
  { t: 1, v: 1.2, run: 'a' },
  { t: 0, v: 2.0, run: 'b' },
  { t: 1, v: 2.4, run: 'b' },
];

const PRESET: Pick<ClioChartProps, 'preset' | 'xField' | 'yField' | 'entityField'> = {
  preset: 'trajectories',
  xField: 't',
  yField: 'v',
  entityField: 'run',
};

function wrap(children: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

async function embeddedView(): Promise<View> {
  await waitFor(() => expect(embedded.views.length).toBeGreaterThan(0));
  return embedded.views.at(-1)!;
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
  embedded.views = [];
  document.documentElement.classList.remove('dark');
});

describe('ClioChart', () => {
  it('does not lose a rows update that arrives while the chart is still embedding (#1533 #506 LOW)', async () => {
    // `embedChart` is genuinely async here (real vega-embed, just observed —
    // see the mock above); a `rows` prop change landing in the gap between
    // starting it and its promise resolving used to be silently dropped,
    // since the `[rows]` effect only pushes into an ALREADY-embedded view.
    // `rerender` runs synchronously, before that promise's `.then` gets a
    // chance to run — reliably landing in that exact gap.
    const { rerender } = render(
      wrap(<ClioChart {...PRESET} componentId="ch1" data={ROWS} title="Loss" />),
    );
    const laterRows = [...ROWS, { t: 2, v: 3.1, run: 'a' }];
    rerender(wrap(<ClioChart {...PRESET} componentId="ch1" data={laterRows} title="Loss" />));

    const view = await embeddedView();
    await waitFor(() => expect(view.data('source')).toHaveLength(laterRows.length));
  });

  const DATA_QUERY_FILTER = [
    { column: 'run', op: 'in', value: ['a'] },
    { column: 't', op: 'range', value: [0, null] },
  ] as const;
  const DATA_QUERY_DOWNSAMPLE = {
    mode: 'per_entity_lttb',
    entityColumn: 'run',
    x: 't',
    y: 'v',
    maxPerEntity: 500,
  } as const;

  it('sends the dataQuery to the table-query endpoint as written and notes a downsample', async () => {
    repository.artifactTableQuery.mockResolvedValue({
      schema: [],
      columns: { t: [0, 1], v: [1, 2], run: ['a', 'a'] },
      totalRows: 90_000,
      matchedRows: 90_000,
      returnedRows: 2,
      truncated: false,
      downsample: { mode: 'per_entity_lttb' },
    });
    render(
      wrap(
        <ClioChart
          {...PRESET}
          componentId="ch2"
          dataQuery={{
            filter: DATA_QUERY_FILTER,
            downsample: DATA_QUERY_DOWNSAMPLE,
            limit: 900_000,
          }}
          dataUri="artifact://artifact_runs01"
        />,
      ),
    );

    const view = await embeddedView();
    expect(repository.artifactTableQuery).toHaveBeenCalledWith(
      'artifact_runs01',
      {
        // Only the projection (from the preset) and the row budget are filled in.
        columns: ['t', 'v', 'run'],
        filter: DATA_QUERY_FILTER,
        downsample: DATA_QUERY_DOWNSAMPLE,
        // The producer's limit is clamped to TABLE_QUERY_ROW_LIMIT.
        limit: 50_000,
      },
      expect.anything(),
    );
    await waitFor(() =>
      expect(view.data('source')).toEqual([
        expect.objectContaining({ t: 0, v: 1, run: 'a' }),
        expect.objectContaining({ t: 1, v: 2, run: 'a' }),
      ]),
    );
    expect(
      screen.getByText('Showing 2 of 90,000 rows, downsampled (per entity lttb).'),
    ).toBeInTheDocument();
  });

  it("layers the viewer's own filter onto the producer's dataQuery, never replacing it", async () => {
    repository.artifactTableQuery.mockResolvedValue({
      columns: { run: ['b'], t: [0], v: [2] },
      downsample: { mode: 'none' },
      matchedRows: 1,
      returnedRows: 1,
      schema: [],
      totalRows: 4,
      truncated: false,
    });
    const user = userEvent.setup();
    render(
      wrap(
        <ClioChart
          {...PRESET}
          componentId="ch10"
          dataQuery={{ filter: [{ column: 'run', op: 'eq', value: 'a' }] }}
          dataUri="artifact://artifact_runs01"
        />,
      ),
    );
    await embeddedView();
    await waitFor(() => expect(repository.artifactTableQuery).toHaveBeenCalledTimes(1));

    await user.click(screen.getByRole('button', { name: /^filters/iu }));
    await user.type(screen.getByLabelText('Filter run, contains'), 'b');

    await waitFor(
      () =>
        expect(repository.artifactTableQuery).toHaveBeenLastCalledWith(
          'artifact_runs01',
          expect.objectContaining({
            filter: [
              { column: 'run', op: 'eq', value: 'a' },
              { column: 'run', op: 'contains', value: 'b' },
            ],
          }),
          expect.anything(),
        ),
      { timeout: 2000 },
    );
  });
});

describe('chart embedding restrictions', () => {
  it('makes no network request of its own for inline rows', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    render(wrap(<ClioChart {...PRESET} componentId="ch1" data={ROWS} />));
    await embeddedView();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });
});
