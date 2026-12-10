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
