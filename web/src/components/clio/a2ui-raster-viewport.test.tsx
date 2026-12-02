import { expect, it } from 'vitest';

it('keeps a plain object schema, so the binder resolves a bound selection', async () => {
  const { rasterViewportSchema } = await import('./a2ui-raster-viewport-catalog');
  expect(Object.keys(rasterViewportSchema.shape)).toEqual(
    expect.arrayContaining(['selection', 'selectionField']),
  );
  expect(
    rasterViewportSchema.safeParse({
      rasterUri: 'artifact://artifact_msl',
      selection: { path: '/selection/time' },
    }).success,
  ).toBe(false);
});
