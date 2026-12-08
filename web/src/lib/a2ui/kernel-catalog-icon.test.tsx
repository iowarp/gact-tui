import { Catalog, MessageProcessor, type A2uiMessage } from '@a2ui/web_core/v0_9';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { A2uiSurface, KERNEL_COMPONENTS, KERNEL_FUNCTIONS } from './kernel-catalog';

afterEach(() => {
  cleanup();
});

const TEST_CATALOG_ID = 'test://kernel-catalog-icon';
const testCatalog = new Catalog(
  TEST_CATALOG_ID,
  [...KERNEL_COMPONENTS.values()],
  [...KERNEL_FUNCTIONS.values()],
);
const SURFACE_ID = 'icon-surface';

function buildIconSurface(extraMessages: A2uiMessage[]) {
  const processor = new MessageProcessor([testCatalog], async () => undefined, {
    version: 'v0.9.1',
  });
  processor.processMessages([
    { version: 'v0.9.1', createSurface: { surfaceId: SURFACE_ID, catalogId: TEST_CATALOG_ID } },
    ...extraMessages,
  ] as A2uiMessage[]);
  const surface = processor.model.getSurface(SURFACE_ID);
  if (!surface) throw new Error('Expected the test surface to exist');
  return surface;
}

/**
 * Adversarial review of #514, finding #1: `KERNEL_ICON_MAP` was a plain
 * object read with bracket access (`map[rawName]`). A bound name equal to a
 * property every plain object inherits from `Object.prototype` --
 * `constructor`, `__proto__`, `hasOwnProperty`, or `valueOf` (what
 * `value-of` normalizes to) -- read that inherited member (a function, for
 * all of these) instead of `undefined`, which the component then tried to
 * render as a React element and crashed the whole surface into the failure
 * card. A `Map` has no prototype-chain lookup to collide with.
 */
describe('kernel Icon prototype-safe lookup (adversarial review #514 finding 1)', () => {
  it.each(['constructor', '__proto__', 'hasOwnProperty', 'value-of'])(
    'renders the visible fallback instead of crashing for the bound name %j',
    (name) => {
      const surface = buildIconSurface([
        {
          version: 'v0.9.1',
          updateComponents: {
            surfaceId: SURFACE_ID,
            components: [{ id: 'root', component: 'Icon', name: { path: '/severityIcon' } }],
          },
        },
        { version: 'v0.9.1', updateDataModel: { surfaceId: SURFACE_ID, path: '/severityIcon', value: name } },
      ] as A2uiMessage[]);

      expect(() => render(<A2uiSurface surface={surface} />)).not.toThrow();
      expect(screen.getByLabelText('Icon')).toBeInTheDocument();
      expect(screen.queryByText(/unknown component/iu)).not.toBeInTheDocument();
    },
  );
});

/**
 * Adversarial review of #514, finding #2: `KernelIcon` reused `IconApi`'s own
 * `z.enum(ICON_NAMES)` schema, but the clio-schemas catalog JSON declares
 * `Icon.name` as `oneOf [string, IconSvgPath, DataBinding]` -- any string is
 * a valid literal server-side. A literal name outside the enum therefore
 * failed `componentApi.schema.safeParse` and `MessageProcessor` THREW
 * (surfaced upstream as a whole-surface failure card), so the fallback this
 * component renders for an unmapped name never even ran.
 */
describe('kernel Icon literal names accept any string (adversarial review #514 finding 2)', () => {
  it('accepts an arbitrary literal string against the Icon schema directly', () => {
    const schema = KERNEL_COMPONENTS.get('Icon')!.schema;
    expect(schema.safeParse({ name: 'alert-circle' }).success).toBe(true);
    expect(schema.safeParse({ name: 'definitely-not-an-icon' }).success).toBe(true);
  });
});
