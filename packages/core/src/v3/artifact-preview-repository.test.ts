import { describe, expect, it, vi } from 'vitest';
import { ArtifactPreviewRepository } from './artifact-preview-repository.js';
import type { ClioTransport, TransportRequest } from './transport.js';

describe('ArtifactPreviewRepository', () => {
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
