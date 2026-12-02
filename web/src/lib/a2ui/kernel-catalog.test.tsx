import { Catalog, MessageProcessor, type A2uiMessage } from '@a2ui/web_core/v0_9';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { A2uiSurface, KERNEL_COMPONENTS, KERNEL_FUNCTIONS } from './kernel-catalog';
import { resolvedCardAction, type CardActionDispatchContext } from './kernel-catalog-card-actions';

vi.mock('@/components/clio/scientific-map-view', () => ({
  ClioScientificMapView: () => <div data-testid="professional-map-renderer" />,
}));

vi.mock('@/components/clio/mermaid-diagram', () => ({
  ClioMermaidDiagram: ({
    accessibilityDescription,
    accessibilityLabel,
  }: {
    accessibilityDescription?: string;
    accessibilityLabel?: string;
  }) => <section aria-description={accessibilityDescription} aria-label={accessibilityLabel} />,
}));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const TEST_CATALOG_ID = 'test://kernel-catalog';
const testCatalog = new Catalog(
  TEST_CATALOG_ID,
  [...KERNEL_COMPONENTS.values()],
  [...KERNEL_FUNCTIONS.values()],
);

const TEST_SURFACE_ID = 'scientific-view';

function buildSurface(components: Record<string, unknown>[], extraMessages: A2uiMessage[] = []) {
  const surfaceId = TEST_SURFACE_ID;
  const processor = new MessageProcessor([testCatalog], async () => undefined, {
    version: 'v0.9.1',
  });
  processor.processMessages([
    {
      version: 'v0.9.1',
      createSurface: { surfaceId, catalogId: TEST_CATALOG_ID },
    },
    ...extraMessages,
    {
      version: 'v0.9.1',
      updateComponents: { surfaceId, components },
    },
  ] as A2uiMessage[]);
  const surface = processor.model.getSurface(surfaceId);
  if (!surface) throw new Error('Expected the test surface to exist');
  return surface;
}

describe('CLIO A2UI kernel catalog', () => {
  it('dispatches action-card and approval button actions instead of dropping them (#1549 G1)', async () => {
    // The generic binder already resolves `item.action` into a zero-arg
    // closure (`GenericBinder.bindAction`) before these components ever see
    // it, so re-wrapping it in `context.dispatchAction(...)` hands
    // `SurfaceModel.dispatchAction` a function instead of an `{ event }`
    // payload, which it drops with no `event` key and no error. Calling the
    // closure directly is the same path `Button`'s own `onClick: props.action`
    // and this file's `Callout` already use.
    //
    // The closure's dispatch runs through `ComponentContext._actionDispatcher`
    // (`surface.dispatchAction(action, this.componentModel.id)`), so the
    // emitted event also carries `sourceComponentId` -- the id of the
    // action-card/approval component itself, not the button -- and the
    // binder resolves any `{ path }` context value against the live data
    // model before dispatch. Both are asserted here, not only `name`.
    const continueAction = {
      event: { name: 'card.continue', context: { reportId: { path: '/report/id' } } },
    };
    const approveAction = { event: { name: 'approval.approve' } };
    const surface = buildSurface(
      [
        { id: 'root', component: 'Column', children: ['action', 'approval'] },
        {
          id: 'action',
          component: 'clio.action-card.v1',
          title: 'Continue analysis',
          body: 'Review the result',
          severity: 'info',
          actions: [{ label: 'Continue', action: continueAction }],
        },
        {
          id: 'approval',
          component: 'clio.approval.v1',
          title: 'Approve export',
          reason: 'Write the report',
          risk: 'low',
          actions: [{ label: 'Approve', action: approveAction }],
        },
      ],
      [
        {
          version: 'v0.9.1',
          updateDataModel: { surfaceId: TEST_SURFACE_ID, path: '/report/id', value: 'RPT-42' },
        },
      ] as A2uiMessage[],
    );
    const onAction = vi.fn();
    surface.onAction.subscribe(onAction);

    render(<A2uiSurface surface={surface} />);

    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));

    await vi.waitFor(() => {
      expect(onAction).toHaveBeenCalledWith(
        expect.objectContaining({
          name: 'card.continue',
          sourceComponentId: 'action',
          context: { reportId: 'RPT-42' },
        }),
      );
      expect(onAction).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'approval.approve', sourceComponentId: 'approval' }),
      );
    });
  });

  describe('resolvedCardAction guards a non-function action (adversarial review #514 finding 5)', () => {
    // The binder contract `resolvedCardAction`'s own doc comment describes
    // (`CommonSchemas.Action` always classifies as `ACTION` and gets
    // wrapped) means a real `MessageProcessor` render can't produce a
    // non-function `item.action` without first failing schema validation --
    // there is no live reproduction that doesn't also break the surface a
    // different way. This calls the guard directly, the same way the
    // action-card/approval click handlers do, to prove the defensive branch
    // itself: it must never call a non-function, and it must report through
    // `dispatchError` rather than silently doing nothing.
    function fakeContext(): CardActionDispatchContext & {
      dispatchError: ReturnType<typeof vi.fn>;
    } {
      const dispatchError = vi.fn().mockResolvedValue(undefined);
      return { dataContext: { surface: { dispatchError } }, dispatchError };
    }

    it('calls a resolved function action directly, with no dispatchError', () => {
      const context = fakeContext();
      const action = vi.fn();
      const boundAction = action as unknown as Parameters<typeof resolvedCardAction>[0];

      resolvedCardAction(boundAction, context)();

      expect(action).toHaveBeenCalledTimes(1);
      expect(context.dispatchError).not.toHaveBeenCalled();
    });

    it('reports a local, unposted resolution problem instead of calling a non-function action', () => {
      const context = fakeContext();
      const unresolvedAction = { event: { name: 'card.continue' } } as unknown as Parameters<
        typeof resolvedCardAction
      >[0];

      expect(() => resolvedCardAction(unresolvedAction, context)()).not.toThrow();

      expect(context.dispatchError).toHaveBeenCalledTimes(1);
      const [reported] = context.dispatchError.mock.calls[0] as [{ code: string; message: string }];
      // A real `VALIDATION_FAILED` belongs on the wire (owner decision 11);
      // this is a local resolution problem, so it must use a different code
      // -- that's what routes it to the visible, unposted `localNotice` card
      // in `a2ui-surface.tsx`'s `handleValidationFailed` instead of a POST.
      expect(reported.code).not.toBe('VALIDATION_FAILED');
      expect(reported.message.length).toBeGreaterThan(0);
    });
  });

  describe('"exactly one of X or dataUri" exclusivity checks (#1533 LOW)', () => {
    // `Boolean('')` reads the same as `Boolean(undefined)` — an inline field
    // provided as an explicit empty string must still count as "provided",
    // or an old surface sending one deliberately fails validation outright.
    it.each([
      ['clio.code.v1', { code: '', language: 'python' }],
      ['clio.diff.v1', { path: 'a/b.py', diff: '' }],
      ['clio.mermaid.v1', { source: '' }],
    ] as const)('accepts an empty-string inline value for %s', (name, props) => {
      const schema = KERNEL_COMPONENTS.get(name)!.schema;
      expect(schema.safeParse(props).success).toBe(true);
    });

    it.each([
      ['clio.code.v1', { language: 'python' }],
      ['clio.diff.v1', { path: 'a/b.py' }],
      ['clio.mermaid.v1', {}],
    ] as const)(
      'still rejects %s when neither the inline value nor dataUri is given',
      (name, props) => {
        const schema = KERNEL_COMPONENTS.get(name)!.schema;
        expect(schema.safeParse(props).success).toBe(false);
      },
    );

    it.each([
      ['clio.code.v1', { code: 'x', dataUri: 'artifact://artifact_1', language: 'python' }],
      ['clio.diff.v1', { path: 'a/b.py', diff: 'x', dataUri: 'artifact://artifact_1' }],
      ['clio.mermaid.v1', { source: 'x', dataUri: 'artifact://artifact_1' }],
    ] as const)(
      'still rejects %s when both the inline value and dataUri are given',
      (name, props) => {
        const schema = KERNEL_COMPONENTS.get(name)!.schema;
        expect(schema.safeParse(props).success).toBe(false);
      },
    );
  });
});
