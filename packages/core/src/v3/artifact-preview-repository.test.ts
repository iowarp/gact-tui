import { describe, expect, it, vi } from 'vitest';
import { ArtifactPreviewRepository } from './artifact-preview-repository.js';
import type { ClioTransport, TransportRequest } from './transport.js';

describe('ArtifactPreviewRepository', () => {
  it('requests and decodes a bounded selected-column preview', async () => {
    const request = vi.fn(async (input: TransportRequest<unknown>) =>
      input.decode({
        artifact_id: 'artifact csv',
        name: 'positions.csv',
        columns: ['time', 'east', 'north'],
        rows: [{ time: '0', east: '-0.1', north: null }],
        total_rows: 250_000,
        sampled_rows: 1,
        truncated: true,
      }),
    );
    const transport = { request, stream: vi.fn() } as unknown as ClioTransport;
    const repository = new ArtifactPreviewRepository(transport);

    await expect(
      repository.artifactTablePreview('artifact csv', ['time', 'east', 'north']),
    ).resolves.toMatchObject({ artifact_id: 'artifact csv', total_rows: 250_000 });
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'GET',
        path: '/v1/artifacts/artifact%20csv/table-preview?columns=time%2Ceast%2Cnorth&limit=1000',
      }),
    );
  });

  it('refuses a preview whose artifact identity does not match the request', async () => {
    const request = vi.fn(async (input: TransportRequest<unknown>) =>
      input.decode({
        artifact_id: 'artifact_other',
        name: 'positions.csv',
        columns: ['time'],
        rows: [],
        total_rows: 0,
        sampled_rows: 0,
        truncated: false,
      }),
    );
    const transport = { request, stream: vi.fn() } as unknown as ClioTransport;
    const repository = new ArtifactPreviewRepository(transport);

    await expect(repository.artifactTablePreview('artifact_csv', ['time'])).rejects.toThrow(
      'Artifact preview identity did not match',
    );
  });

  it('posts a bounded table query and decodes the columnar result', async () => {
    const request = vi.fn(async (input: TransportRequest<unknown>) =>
      input.decode({
        artifact_id: 'artifact_runs',
        name: 'runs.parquet',
        schema: [
          { name: 't', type: 'double' },
          { name: 'run', type: 'string' },
        ],
        columns: { t: [0, 1], run: ['a', 'a'] },
        totalRows: 360_000,
        matchedRows: 1_000,
        returnedRows: 2,
        truncated: true,
        downsample: { mode: 'per_entity_lttb', inputRows: 1_000 },
        cached: false,
      }),
    );
    const transport = { request, stream: vi.fn() } as unknown as ClioTransport;
    const repository = new ArtifactPreviewRepository(transport);

    await expect(
      repository.artifactTableQuery('artifact_runs', {
        columns: ['t', 'run'],
        filter: [{ column: 'run', op: 'in', value: ['a'] }],
        limit: 50,
      }),
    ).resolves.toMatchObject({ returnedRows: 2, truncated: true, columns: { run: ['a', 'a'] } });
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        path: '/v1/artifacts/artifact_runs/table-query',
        body: {
          columns: ['t', 'run'],
          filter: [{ column: 'run', op: 'in', value: ['a'] }],
          limit: 50,
          format: 'json',
        },
      }),
    );
  });

  it("reads a study's live source through its own route, with the source in the body", async () => {
    const request = vi.fn(async (input: TransportRequest<unknown>) =>
      input.decode({
        study: 'e_1',
        source: 'measurements',
        schema: [],
        columns: {},
        totalRows: 0,
        returnedRows: 0,
        truncated: false,
        downsample: { mode: 'none' },
        empty: 'study_source_empty',
        cached: false,
      }),
    );
    const transport = { request, stream: vi.fn() } as unknown as ClioTransport;
    const repository = new ArtifactPreviewRepository(transport);

    await expect(
      repository.studyTableQuery('e_1', 'measurements', { columns: ['value'], limit: 10 }),
    ).resolves.toMatchObject({ totalRows: 0, empty: 'study_source_empty' });
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        path: '/v1/studies/e_1/table-query',
        body: { columns: ['value'], limit: 10, source: 'measurements', format: 'json' },
      }),
    );
  });

  it('refuses a table query whose columns disagree with the returned row count', async () => {
    const request = vi.fn(async (input: TransportRequest<unknown>) =>
      input.decode({
        schema: [{ name: 't', type: 'double' }],
        columns: { t: [0, 1, 2] },
        totalRows: 3,
        returnedRows: 2,
        truncated: false,
        downsample: { mode: 'none' },
      }),
    );
    const transport = { request, stream: vi.fn() } as unknown as ClioTransport;
    const repository = new ArtifactPreviewRepository(transport);

    await expect(
      repository.artifactTableQuery('artifact_runs', { columns: ['t'], limit: 10 }),
    ).rejects.toThrow('does not match the returned row count');
  });

  it('refuses a table query that returns more rows than the requested limit', async () => {
    const request = vi.fn(async (input: TransportRequest<unknown>) =>
      input.decode({
        schema: [{ name: 't', type: 'double' }],
        columns: { t: [0, 1, 2] },
        totalRows: 3,
        returnedRows: 3,
        truncated: false,
        downsample: { mode: 'none' },
      }),
    );
    const transport = { request, stream: vi.fn() } as unknown as ClioTransport;
    const repository = new ArtifactPreviewRepository(transport);

    await expect(
      repository.artifactTableQuery('artifact_runs', { columns: ['t'], limit: 2 }),
    ).rejects.toThrow('exceeded the requested row limit');
  });

  it('decodes the optional stable row key (G0: auto-linking two views of one dataUri)', async () => {
    const request = vi.fn(async (input: TransportRequest<unknown>) =>
      input.decode({
        schema: [{ name: 't', type: 'double' }],
        columns: { t: [0, 1] },
        totalRows: 2,
        returnedRows: 2,
        truncated: false,
        downsample: { mode: 'none' },
        rowKey: { column: '__row', values: [0, 1] },
      }),
    );
    const transport = { request, stream: vi.fn() } as unknown as ClioTransport;
    const repository = new ArtifactPreviewRepository(transport);

    await expect(
      repository.artifactTableQuery('artifact_runs', { columns: ['t'], limit: 10 }),
    ).resolves.toMatchObject({ rowKey: { column: '__row', values: [0, 1] } });
  });

  it('decodes a table query result with no row key (an aggregated query)', async () => {
    const request = vi.fn(async (input: TransportRequest<unknown>) =>
      input.decode({
        schema: [{ name: 't', type: 'double' }],
        columns: { t: [0, 1] },
        totalRows: 2,
        returnedRows: 2,
        truncated: false,
        downsample: { mode: 'none' },
      }),
    );
    const transport = { request, stream: vi.fn() } as unknown as ClioTransport;
    const repository = new ArtifactPreviewRepository(transport);

    const result = await repository.artifactTableQuery('artifact_runs', {
      columns: ['t'],
      limit: 10,
    });
    expect(result.rowKey).toBeUndefined();
  });

  it('exports a table as bytes through the binary transport', async () => {
    const payload = new TextEncoder().encode('sensor,value\r\na,1\r\n');
    const request = vi.fn(async (input: TransportRequest<unknown>) => input.decode(payload));
    const transport = { request, stream: vi.fn() } as unknown as ClioTransport;
    const repository = new ArtifactPreviewRepository(transport);

    const bytes = await repository.artifactTableExport('artifact_runs', {
      columns: ['sensor', 'value'],
      format: 'csv',
      scope: 'current',
    });

    expect(bytes).toEqual(payload);
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        path: '/v1/artifacts/artifact_runs/table-export',
        responseType: 'bytes',
        body: { columns: ['sensor', 'value'], format: 'csv', scope: 'current' },
      }),
    );
  });

  it('rejects an export decode when the transport does not actually return bytes', async () => {
    const request = vi.fn(async (input: TransportRequest<unknown>) => input.decode('not bytes'));
    const transport = { request, stream: vi.fn() } as unknown as ClioTransport;
    const repository = new ArtifactPreviewRepository(transport);

    await expect(
      repository.artifactTableExport('artifact_runs', { format: 'csv', scope: 'current' }),
    ).rejects.toThrow('Expected a binary response');
  });
  it('sends a raster overlay and decodes its categories, or why it is missing', async () => {
    const grid = {
      width: 2,
      height: 1,
      extent: [0, 0, 2, 1],
      sourceBounds: [0, 0, 2, 1],
      sourceShape: [1, 2],
      xLabel: 'x',
      yLabel: 'y',
      min: 1,
      max: 2,
      values: [1, 2],
    };
    const replies: unknown[] = [
      { ...grid, overlay: { variable: 'classes', values: [0, null] } },
      {
        ...grid,
        overlayError: {
          variable: 'classes',
          code: 'raster_overlay_not_integer',
          message: 'Overlay variable holds float32 values.',
        },
      },
      { ...grid, overlay: { variable: 'classes', values: [3] } },
      { ...grid, overlay: { variable: 'classes', values: [1.5, 2] } },
    ];
    const request = vi.fn(async (input: TransportRequest<unknown>) =>
      input.decode(replies.shift()),
    );
    const transport = { request, stream: vi.fn() } as unknown as ClioTransport;
    const repository = new ArtifactPreviewRepository(transport);
    const query = { width: 2, height: 1, variable: 'field', overlay: { variable: 'classes' } };

    const drawn = await repository.artifactRasterQuery('artifact_grid', query);
    expect(drawn.overlay).toEqual({ variable: 'classes', values: [0, null] });
    expect(request).toHaveBeenCalledWith(
      expect.objectContaining({
        method: 'POST',
        path: '/v1/artifacts/artifact_grid/raster-query',
        body: query,
      }),
    );
    const refused = await repository.artifactRasterQuery('artifact_grid', query);
    expect(refused.overlay).toBeUndefined();
    expect(refused.overlayError?.code).toBe('raster_overlay_not_integer');
    await expect(repository.artifactRasterQuery('artifact_grid', query)).rejects.toThrow(
      'Raster overlay count does not match its grid.',
    );
    await expect(repository.artifactRasterQuery('artifact_grid', query)).rejects.toThrow();
  });
});
