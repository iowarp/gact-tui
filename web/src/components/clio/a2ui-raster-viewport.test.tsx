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

it('takes an overlay as a variable name with an opacity from 0 to 1', async () => {
  const { rasterViewportSchema } = await import('./a2ui-raster-viewport-catalog');
  const base = { rasterUri: 'artifact://artifact_volume', variable: 'field' };
  const accepts = (overlay: unknown) =>
    rasterViewportSchema.safeParse({ ...base, overlay }).success;
  expect(accepts({ variable: 'classes' })).toBe(true);
  expect(accepts({ variable: 'classes', opacity: 0 })).toBe(true);
  expect(accepts({ variable: 'classes', opacity: 1 })).toBe(true);
  expect(accepts({})).toBe(false);
  expect(accepts({ variable: '' })).toBe(false);
  expect(accepts({ variable: 'classes', opacity: 1.2 })).toBe(false);
  expect(accepts({ variable: 'classes', colormap: 'turbo' })).toBe(false);
  expect(accepts('classes')).toBe(false);
});

it('reads its frame from a shared selection or from one bound coordinate', async () => {
  const { selectedFrame } = await import('./a2ui-raster-viewport');
  expect(selectedFrame({ field: 'time', values: ['2020-01-02', '2020-01-03'] }, 'time')).toBe(
    '2020-01-02',
  );
  expect(selectedFrame(0.68, 'z')).toBe(0.68);
  expect(selectedFrame({ field: 'z', values: [] }, 'z')).toBeUndefined();
  expect(selectedFrame(0.68, undefined)).toBeUndefined();
});
