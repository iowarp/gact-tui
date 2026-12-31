import type { ReactComponentImplementation } from '@a2ui/react/v0_9';
import { Catalog, type A2uiClientAction } from '@a2ui/web_core/v0_9';
import {
  A2UI_BASIC_CATALOG_ID,
  A2UI_CLIO_WORKSPACE_CATALOG_ID,
  A2UI_VERSION,
  A2uiCatalogRegistry,
  type A2uiCatalogRow,
  type JsonValue,
} from '@clio/core/v3';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { t } from '@lingui/core/macro';
import { useCallback, useMemo, useState } from 'react';
import { Toaster } from 'sonner';
import { SurfaceBoundary, SurfaceFailure } from '../a2ui/a2ui-surface-failure.js';
import { provideA2uiHost } from '../a2ui/host.js';
import { KERNEL_COMPONENTS, KERNEL_FUNCTIONS } from '../a2ui/kernel-catalog.js';
import { wrapKernelComponentWithPresets } from '../a2ui/kernel-presets.js';
import { SurfaceBody } from '../a2ui/surface-body.js';
import { useA2uiSurfaceModel, type SurfaceMessages } from '../a2ui/surface-model.js';
import type { View } from '../client.js';
import { isDarkTheme, useThemeKey } from '../react/theme-values.js';
import { StateView } from '../react/state-view.js';
import { ClioStatus } from '../react/status.js';
import { pageA2uiHost } from './a2ui-host.js';

/** Every component and function of the renderer, under the two ids a surface names them by. */
const BUILT_IN = [A2UI_CLIO_WORKSPACE_CATALOG_ID, A2UI_BASIC_CATALOG_ID].map(
  (id) =>
    new Catalog<ReactComponentImplementation>(
      id,
      [...KERNEL_COMPONENTS.values()],
      [...KERNEL_FUNCTIONS.values()],
    ),
);

type Message = { createSurface?: { surfaceId?: string; catalogId?: string } };

const createOf = (messages: readonly unknown[]) =>
  (messages as Message[]).find((message) => message?.createSurface)?.createSurface;

/**
 * The messages as the model applies them: each keeps the revision its content came with, so a
 * function that is followed changes only what is another and what the person typed stays. Fewer
 * messages, or another surface, start anew: what a message set cannot be taken back.
 */
function nextSurface(before: SurfaceMessages | undefined, messages: unknown[]): SurfaceMessages {
  const create = createOf(messages);
  const same =
    before !== undefined &&
    before.messages.length <= messages.length &&
    JSON.stringify(createOf(before.messages)) === JSON.stringify(create);
  const revision = (before?.revision ?? 0) + 1;
  return {
    id: create?.surfaceId ?? '',
    messages,
    message_revisions: messages.map((message, index) =>
      same && JSON.stringify(before.messages[index]) === JSON.stringify(message)
        ? before.message_revisions![index]!
        : revision,
    ),
    part_id: same ? before.part_id : `part_${revision}`,
    protocol_version: A2UI_VERSION,
    revision,
    session_id: 'view',
  } as SurfaceMessages;
}

type Sent = { state: 'sending' } | { state: 'drafted' } | { state: 'failed'; message: string };

/** The text of a tool's own failure. */
const failureText = (result: unknown) =>
  ((result as { content?: { text?: string }[] })?.content ?? [])
    .map((part) => part.text ?? '')
    .join('\n')
    .trim();

function Surface({
  view,
  messages,
  catalogs,
}: {
  view: View;
  messages: unknown[];
  catalogs: Catalog<ReactComponentImplementation>[];
}) {
  const text = JSON.stringify(messages);
  const [shown, setShown] = useState(() => ({ text, surface: nextSurface(undefined, messages) }));
  if (shown.text !== text) setShown({ text, surface: nextSurface(shown.surface, messages) });
  const { surface } = shown;
  const catalogId = createOf(surface.messages)?.catalogId ?? '';
  const [sent, setSent] = useState<Sent>();
  const [notice, setNotice] = useState<string>();
  const send = useCallback(
    async (action: A2uiClientAction) => {
      setSent({ state: 'sending' });
      try {
        const reply = await view.request('clio/a2ui/action', {
          catalogId,
          message: JSON.parse(
            JSON.stringify({ version: `v${A2UI_VERSION}`, action }),
          ) as Record<string, JsonValue>,
        });
        const { destination, outcome, result } = reply as Record<string, unknown>;
        if (outcome === 'tool_error')
          setSent({
            state: 'failed',
            message: failureText(result) || t`The action could not be completed.`,
          });
        else setSent(destination === 'agent' ? { state: 'drafted' } : undefined);
      } catch (error) {
        setSent({ state: 'failed', message: error instanceof Error ? error.message : String(error) });
      }
    },
    [catalogId, view],
  );
  const refused = useCallback((problem: { message: string }) => setNotice(problem.message), []);
  const { model, failure } = useA2uiSurfaceModel(surface, catalogs, false, send, refused);
  if (failure) return <SurfaceFailure message={failure.message} />;
  if (!model) return null;
  return (
    <div className="min-w-0" data-slot="a2ui-surface-root">
      <SurfaceBody model={model} sessionId={surface.session_id} />
      {notice ? <p className="py-2 text-xs text-destructive">{notice}</p> : null}
      {sent?.state === 'failed' ? (
        <StateView className="py-1" kind="error" size="row" title={sent.message} />
      ) : sent ? (
        <div aria-live="polite" className="py-2 text-xs">
          <ClioStatus
            label={sent.state === 'sending' ? t`Sending action` : t`Put in the message box`}
            value={sent.state === 'sending' ? 'running' : 'waiting_user'}
          />
        </div>
      ) : null}
    </div>
  );
}

/**
 * An A2UI surface in a plugin's page, drawn as CLIO draws one in a conversation. `messages` are
 * the A2UI 0.9.1 messages, usually from a data function; give the new list when it changes, and
 * what the person typed stays. An action runs the plugin's tool of its name, with the action's
 * context as its arguments; any other becomes a draft in the message box. `catalogs` adds the
 * plugin's own.
 *
 * Render it inside `ViewKitProvider`, and link `view-kit-a2ui.css`.
 */
export function A2uiView({
  view,
  messages,
  catalogs: rows,
}: {
  view: View;
  messages: unknown[];
  catalogs?: A2uiCatalogRow[];
}) {
  const [queries] = useState(() => {
    provideA2uiHost(pageA2uiHost(view));
    return new QueryClient();
  });
  const catalogs = useMemo(() => {
    if (!rows?.length) return BUILT_IN;
    const registry = new A2uiCatalogRegistry<ReactComponentImplementation>(
      { components: KERNEL_COMPONENTS, functions: KERNEL_FUNCTIONS },
      wrapKernelComponentWithPresets,
    );
    registry.load(rows);
    return [...BUILT_IN, ...registry.catalogs()];
  }, [rows]);
  useThemeKey();
  return (
    <QueryClientProvider client={queries}>
      <SurfaceBoundary>
        <Surface catalogs={catalogs} messages={messages} view={view} />
      </SurfaceBoundary>
      <Toaster position="bottom-right" theme={isDarkTheme() ? 'dark' : 'light'} />
    </QueryClientProvider>
  );
}
