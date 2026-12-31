import {
  viewToolProgressSchema,
  ViewProtocolError,
  type ClioRepository,
  type JsonValue,
  type TransportFrame,
  type ViewOpening,
  type ViewParamsInput,
  type ViewRequestId,
} from '@clio/core/v3';
import type { PageRequests } from '../view-bridge';
import { offerDraft } from './draft';
import { asViewFailure } from './failure';

type Told = (at: Omit<ViewParamsInput<'notifications/progress'>, 'progressToken'>) => void;

/** The calls and reads that asked for their progress, by opening and the id they were given here. */
const waiting = new Map<string, Told>();
let next = 1;
const keyOf = (opening: string, call: string): string => `${opening}/${call}`;

/**
 * Run `call` with an id its progress is told under, for a page that gave a token to hear it with.
 */
export async function withProgress<T>(
  opening: string,
  meta: { progressToken: ViewRequestId } | undefined,
  tell: (at: ViewParamsInput<'notifications/progress'>) => void,
  call: (progress: string | undefined) => Promise<T>,
): Promise<T> {
  if (!meta) return call(undefined);
  const { progressToken } = meta;
  const progress = String(next++);
  const key = keyOf(opening, progress);
  waiting.set(key, (at) => tell({ progressToken, ...at }));
  try {
    return await call(progress);
  } finally {
    waiting.delete(key);
  }
}

/** Hand one frame of the app's global stream to the call whose progress it tells. */
export function dispatchToolProgress({ eventName, data }: TransportFrame): void {
  if (eventName !== 'view.tool.progress' || !waiting.size) return;
  const row = viewToolProgressSchema.safeParse((data as { payload?: unknown } | null)?.payload);
  if (!row.success) {
    console.warn("The progress of a page's tool call could not be read:", row.error);
    return;
  }
  const { opening, call, progress, total, message } = row.data;
  waiting.get(keyOf(opening, call))?.({
    progress,
    ...(total === null ? {} : { total }),
    ...(message === null ? {} : { message }),
  });
}

/**
 * `tools/call`: a tool of the page's plugin, because the person used the page. The service asks
 * the person where the agent's call would be asked about, and keeps it in the conversation.
 */
export function toolCall(
  repository: ClioRepository,
  view: ViewOpening,
  tell: (at: ViewParamsInput<'notifications/progress'>) => void,
): PageRequests['tools/call'] {
  return async ({ name, arguments: args, _meta }, { signal }) => {
    try {
      return await withProgress(view.id, _meta, tell, (progress) =>
        repository.callViewTool(
          view,
          { name, arguments: args as Record<string, JsonValue>, progress },
          signal,
        ),
      );
    } catch (error) {
      throw asViewFailure(error);
    }
  };
}

/**
 * `clio/a2ui/action`: the service runs the tool the action names. One for the agent comes back
 * as text for the message box, which only the person sends.
 */
export function a2uiAction(
  repository: ClioRepository,
  view: ViewOpening,
): PageRequests['clio/a2ui/action'] {
  return async (action, { signal }) => {
    const reply = await repository
      .deliverViewAction(view, action, signal)
      .catch((error: unknown) => {
        throw asViewFailure(error);
      });
    if (reply.state !== 'drafted') return reply;
    if (view.off.some(({ request }) => request === 'clio/draft'))
      throw new ViewProtocolError('off', 'There is no conversation here to draft a message in.');
    offerDraft(view.view, String(reply.text ?? ''));
    return reply;
  };
}
