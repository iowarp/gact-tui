import { useAttentionDraft } from './attention-drafts';
import type {
  A2UIActionLifecycle,
  A2UISurface,
  Artifact,
  PendingInteraction,
  PendingInteractionResponse,
} from '@clio/core/v3';
import { memo, useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { lazyExport } from '@/lib/lazy-export';
import { PermissionResponse } from './permission-response';
import { permissionTitle } from './permission-operation-labels';
import { AskPagerContext } from './ask-card-keys';
import { ScrollArea } from '@/components/ui/scroll-area';
import { useStableCallback } from '@/hooks/use-stable-callback';
import { handleScrollableRegionKeys } from '@/lib/scrollable-region-keys';
import { cn } from '@/lib/utils';
import {
  ATTENTION_REVEAL_EVENT,
  focusLost,
  isEmptyComposer,
  isInformationalInteraction,
  pendingInteractionDomId,
} from './interaction-control';
import { embedsQuestionSurface } from '@/lib/a2ui/question-navigation';
import { PendingSurfaceNotices } from './pending-interaction-notices';
import { SubagentAskSignpost } from './subagent-ask-signpost';
import { useScrollClipped } from './use-scroll-clipped';
import { planArtifact } from './plan-artifact';
import { plainQuestionText, questionPrompt } from './question-card-model';
import { plural, t } from '@lingui/core/macro';

const ConnectorSetupResponse = lazyExport(() => import('./connector-setup-response'), 'ConnectorSetupResponse');
const SurfaceQuestionNotice = lazyExport(() => import('./surface-question-notice'), 'SurfaceQuestionNotice');
const PendingA2UIResponse = lazyExport(() => import('./pending-a2ui-response'), 'PendingA2UIResponse');
const QuestionResponse = lazyExport(() => import('./pending-interaction-question-response'), 'QuestionResponse');
const PlanExitResponse = lazyExport(() => import('./plan-exit-interaction'), 'PlanExitResponse');

/** An element's height with its vertical margins, as the composer stack lays it out. */
function outerHeight(element: HTMLElement, height = element.offsetHeight) {
  const style = getComputedStyle(element);
  return height + Number.parseFloat(style.marginTop) + Number.parseFloat(style.marginBottom);
}

/** The "N more" line under the queue's rows: 22px and its 2px margin. */
const QUEUE_MORE_LINE_PX = 24;

function queueViewport(queue: Element) {
  return queue.querySelector<HTMLElement>('[data-slot=scroll-area-viewport]');
}

/** The queue yields to a card down to its count line, one row and its "N more" line. */
function queueFloor(queue: HTMLElement) {
  const viewport = queueViewport(queue);
  const row = viewport?.querySelector<HTMLElement>('li');
  if (!viewport || !row) return queue.offsetHeight;
  // The queue mounts the "more" line only after measuring its rows, so leave out whatever is
  // there now: at the floor any row past the first puts it under that row.
  const shown = queue.querySelector<HTMLElement>(':scope > [data-queue-more]');
  const chrome = queue.offsetHeight - viewport.offsetHeight - (shown ? outerHeight(shown) : 0);
  const more = viewport.scrollHeight - row.offsetHeight > 1 ? QUEUE_MORE_LINE_PX : 0;
  return chrome + Math.min(viewport.scrollHeight, row.offsetHeight) + more;
}

/**
 * The height a docked card may take above the composer: the composer column, less the stack's
 * padding, the composer box and a queue at its floor. Neither the card nor the queue's current
 * height enters it, so capping a card to it never shrinks it again, and the queue gives up its
 * rows before the card gives up its options.
 */
function dockRoom(dock: HTMLElement, stack: HTMLElement, column: HTMLElement) {
  const style = getComputedStyle(stack);
  let room =
    column.clientHeight -
    Number.parseFloat(style.paddingTop) -
    Number.parseFloat(style.paddingBottom) -
    outerHeight(dock, 0);
  for (const child of stack.children) {
    if (child === dock || !(child instanceof HTMLElement)) continue;
    const position = getComputedStyle(child).position;
    if (position === 'absolute' || position === 'fixed' || !child.offsetParent) continue;
    room -= child.matches('[data-slot=composer-queue]')
      ? outerHeight(child, queueFloor(child))
      : outerHeight(child);
  }
  return Math.max(0, room);
}

export interface ClioPendingInteractionsProps {
  interactions: readonly PendingInteraction[];
  surfaces?: Readonly<Record<string, A2UISurface>>;
  /**
   * Server-truth footer state per surface id (`EntityState.a2ui_action_lifecycles`,
   * dispatcher slice S5) — the same map the main transcript and subagent canvas
   * already read from the live store. A cross-session surface with no open
   * stream simply has no entry here yet, which the footer already renders as
   * "no lifecycle known" (nothing), not an error.
   */
  actionLifecycles?: Readonly<Record<string, A2UIActionLifecycle>>;
  ownerLabels?: Readonly<Record<string, string>>;
  /** The session on screen; every other owner gets attributed. */
  viewedSessionId: string;
  disabled?: boolean;
  error?: Error;
  /** Failed capability negotiation; legacy responses may remain available. */
  capabilityError?: Error;
  onResponse: (
    interaction: PendingInteraction,
    response: PendingInteractionResponse,
  ) => Promise<void>;
  onRefetchSurfaces?: () => void;
  onOpenSurfaceQuestion?: (interaction: PendingInteraction) => void;
  /** Opens the script a permission was asked from as a tab (its tool call's detail). */
  onOpenScript?: (interaction: PendingInteraction, callId: string) => void;
  /** The session's artifacts, so a plan card can open its saved plan. */
  artifacts?: Readonly<Record<string, Artifact>>;
  onOpenArtifact?: (artifact: Artifact) => void;
  /** Puts the caret back in the composer once the last card a person was in is answered. */
  onFocusComposer?: () => void;
  /** Opens the conversation that asks; a named subagent's ask is then signposted, not answered here. */
  onOpenOwner?: (ownerSessionId: string) => void;
  /** The asks come from a Code thread, so a session scope reads as that thread. */
  thread?: boolean;
}

/** Renders pending interactions immediately above the composer. */
export function ClioPendingInteractions({
  interactions,
  surfaces = {},
  actionLifecycles = {},
  ownerLabels = {},
  viewedSessionId,
  disabled,
  error,
  capabilityError,
  onResponse,
  onRefetchSurfaces,
  onOpenSurfaceQuestion,
  onOpenScript,
  artifacts = {},
  onOpenArtifact,
  onFocusComposer,
  onOpenOwner,
  thread,
}: ClioPendingInteractionsProps) {
  const responseInFlight = useRef(new Set<string>());
  const [respondingIds, setRespondingIds] = useAttentionDraft<ReadonlySet<string>>(
    '$panel:responding',
    () => new Set(),
  );
  // Keyed per interaction, never a single shared field: a card that failed to
  // answer must not have its error read as belonging to whichever card the
  // reader tries next, and a failure on one card must never disable or blank
  // out every other card's own error.
  const [responseErrors, setResponseErrors] = useAttentionDraft<ReadonlyMap<string, Error>>(
    '$panel:errors',
    () => new Map(),
  );
  const pending = interactions
    .filter(
      (interaction) =>
        interaction.status === 'pending' && interaction.requires_human_response !== false,
    )
    .sort((left, right) => {
      const leftInfo = isInformationalInteraction(left) ? 1 : 0;
      const rightInfo = isInformationalInteraction(right) ? 1 : 0;
      return leftInfo - rightInfo;
    });
  const [selection, setSelection] = useAttentionDraft('$panel:selection', () => ({
    id: '',
    index: 0,
    pinnedByUser: false,
  }));
  const foundIndex = pending.findIndex((row) => row.id === selection.id);
  const firstBlockingIndex = pending.findIndex((row) => !isInformationalInteraction(row));
  const selectedIsInformational =
    foundIndex >= 0 && isInformationalInteraction(pending[foundIndex]!);
  // An answered card leaves its place to the one after it; only an informational card there
  // gives way to a blocking one.
  const keptIndex = Math.min(selection.index, Math.max(0, pending.length - 1));
  const index =
    foundIndex < 0
      ? pending[keptIndex] &&
        isInformationalInteraction(pending[keptIndex]) &&
        firstBlockingIndex >= 0
        ? firstBlockingIndex
        : keptIndex
      : selectedIsInformational && !selection.pinnedByUser && firstBlockingIndex >= 0
        ? firstBlockingIndex
        : foundIndex;
  const selected = pending[index];
  const selectedId = selected?.id;
  const viewportRef = useRef<HTMLDivElement>(null);
  const dockRef = useRef<HTMLElement>(null);
  const docked = pending.length > 0 || Boolean(error) || Boolean(capabilityError);
  useScrollClipped(viewportRef, docked);
  useLayoutEffect(() => {
    // The cap is 45% of the conversation, not of the window: publish its height to the dock.
    const dock = dockRef.current;
    const conversation = dock?.closest<HTMLElement>('[data-slot=session-transcript]');
    if (!dock || !conversation) return;
    // Above the composer the dock also gets only the room the composer's column leaves it (see
    // dockRoom), so a card capped to it never makes the dock scroll its header away, and the cap
    // grows back with the window. The welcome's column only wraps its content, so it gives no room
    // to measure: there the card keeps the conversation's own caps.
    const stack =
      dock.parentElement?.matches('[data-slot=clio-composer-stack]') &&
      dock.parentElement.classList.contains('clio-composer-docked')
        ? dock.parentElement
        : null;
    const column = stack?.parentElement;
    const update = () => {
      const conversationHeight = conversation.clientHeight;
      dock.style.setProperty('--conversation-h', `${conversationHeight}px`);
      const room = stack && column ? dockRoom(dock, stack, column) : Infinity;
      if (Number.isFinite(room)) dock.style.setProperty('--dock-room', `${room}px`);
      else dock.style.removeProperty('--dock-room');
      // The ceiling in pixels, so a card can fit its parts to it (see AskCard).
      dock.style.setProperty('--dock-ceiling', `${Math.min(conversationHeight * 0.75, room)}px`);
    };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    // A squeezed queue keeps its height as rows come and go, so watch its rows too. Its list
    // remounts when it folds open, so look for it again on every change.
    let rows: Element | null = null;
    const watchRows = () => {
      const queue = stack?.querySelector(':scope > [data-slot=composer-queue]');
      const next = (queue && queueViewport(queue)?.firstElementChild) ?? null;
      if (next === rows) return;
      if (rows) observer.unobserve(rows);
      rows = next;
      if (rows) observer.observe(rows);
    };
    const observer = new ResizeObserver(() => {
      watchRows();
      update();
    });
    const observe = () => {
      observer.disconnect();
      rows = null;
      for (const element of [conversation, dock, column, ...(stack?.children ?? [])])
        if (element) observer.observe(element);
      watchRows();
      update();
    };
    observe();
    // A queue or picker mounting beside the dock changes the room.
    const siblings = new MutationObserver(observe);
    if (stack) siblings.observe(stack, { childList: true });
    return () => {
      observer.disconnect();
      siblings.disconnect();
    };
  }, [docked]);
  useEffect(() => {
    // Synchronize the conversation-owned draft store with server removals.
    if (selectedId && (selection.id !== selectedId || selection.index !== index)) {
      setSelection({
        id: selectedId,
        index,
        pinnedByUser: selection.id === selectedId ? Boolean(selection.pinnedByUser) : false,
      });
    }
    if (viewportRef.current) viewportRef.current.scrollTop = 0;
  }, [selectedId, index, selection.id, selection.index, selection.pinnedByUser, setSelection]);
  // A new card takes focus when the composer is empty or nothing holds focus; while a person
  // types, Shift Tab from the composer reaches it instead. When the card they were in is
  // answered, focus moves to the next card, else back to the composer.
  const seenIds = useRef<ReadonlySet<string>>(new Set(pending.map((row) => row.id)));
  const pendingKey = pending.map((row) => row.id).join('\n');
  const focusInDock = useRef(false);
  const focusComposer = useStableCallback(() => onFocusComposer?.());
  const promoteArrivedBlocking = useStableCallback((arrivedIds: readonly string[]) => {
    if (!selected || !isInformationalInteraction(selected) || arrivedIds.length === 0) return;
    const nextBlockingIndex = pending.findIndex(
      (row) => arrivedIds.includes(row.id) && !isInformationalInteraction(row),
    );
    if (nextBlockingIndex >= 0) {
      setSelection({
        id: pending[nextBlockingIndex]!.id,
        index: nextBlockingIndex,
        pinnedByUser: false,
      });
    }
  });
  useEffect(() => {
    const track = (event: FocusEvent) => {
      focusInDock.current = Boolean(
        event.target instanceof Node && dockRef.current?.contains(event.target),
      );
    };
    document.addEventListener('focusin', track);
    return () => document.removeEventListener('focusin', track);
  }, []);
  useEffect(() => {
    const ids = pendingKey ? pendingKey.split('\n') : [];
    const arrivedIds = ids.filter((id) => !seenIds.current.has(id));
    const arrived = arrivedIds.length > 0;
    const departed = [...seenIds.current].some((id) => !ids.includes(id));
    seenIds.current = new Set(ids);
    // If the bundle is showing an informational notice (e.g. "enabled") and a new
    // blocking ask/permission arrives, switch straight to the blocking card so the
    // person sees that the turn is waiting on their answer.
    promoteArrivedBlocking(arrivedIds);
    const active = document.activeElement;
    const lost = !active || active === document.body || !active.isConnected;
    const card = selectedId
      ? document
          .getElementById(pendingInteractionDomId(selectedId))
          ?.closest<HTMLElement>('[data-slot="ask-card"]')
      : undefined;
    if (departed && focusInDock.current && (lost || !dockRef.current?.contains(active))) {
      focusInDock.current = false;
      if (card) card.focus({ preventScroll: true });
      else focusComposer();
      return;
    }
    if (!arrived || !card || !(lost || isEmptyComposer(active))) return;
    // Programmatic focus is not keyboard focus; Chromium would otherwise draw the focus edge.
    card.focus({ preventScroll: true, focusVisible: false });
  }, [pendingKey, selectedId, focusComposer, promoteArrivedBlocking]);
  useEffect(() => {
    const reveal = (event: Event) => {
      const id: unknown = (event as CustomEvent).detail;
      const next = pending.findIndex((row) => row.id === id);
      if (next >= 0) setSelection({ id: pending[next]!.id, index: next, pinnedByUser: true });
    };
    window.addEventListener(ATTENTION_REVEAL_EVENT, reveal);
    return () => window.removeEventListener(ATTENTION_REVEAL_EVENT, reveal);
  }, [pending, setSelection]);
  const navigate = (next: number) => {
    if (!pending[next]) return;
    setSelection({ id: pending[next]!.id, index: next, pinnedByUser: true });
  };
  const hasInteractiveSurface = selected?.kind === 'a2ui' || Boolean(selected?.source.surface_id);
  // The control that answered each card, so a failed answer hands focus back to
  // it once the card is enabled again rather than leaving focus on the page.
  const answeredFrom = useRef(new Map<string, HTMLElement>());
  useEffect(() => {
    for (const [id, control] of answeredFrom.current) {
      if (respondingIds.has(id)) continue;
      answeredFrom.current.delete(id);
      if (!responseErrors.has(id) || !focusLost()) continue;
      const usable =
        control.isConnected && !(control instanceof HTMLButtonElement && control.disabled);
      const card = document
        .getElementById(pendingInteractionDomId(id))
        ?.closest<HTMLElement>('[data-slot="ask-card"]');
      (usable ? control : card)?.focus({ preventScroll: true });
    }
  }, [respondingIds, responseErrors]);
  const handleResponse = useCallback(
    async (interaction: PendingInteraction, response: PendingInteractionResponse) => {
      if (responseInFlight.current.has(interaction.id)) return;
      responseInFlight.current.add(interaction.id);
      const active = document.activeElement;
      if (active instanceof HTMLElement && dockRef.current?.contains(active))
        answeredFrom.current.set(interaction.id, active);
      setRespondingIds(new Set(responseInFlight.current));
      setResponseErrors((current) => dropEntry(current, interaction.id));
      try {
        await onResponse(interaction, response);
      } catch (thrown) {
        const responseError = thrown instanceof Error ? thrown : new Error(String(thrown));
        setResponseErrors((current) => new Map(current).set(interaction.id, responseError));
        throw thrown;
      } finally {
        responseInFlight.current.delete(interaction.id);
        setRespondingIds(new Set(responseInFlight.current));
      }
    },
    [onResponse, setResponseErrors, setRespondingIds],
  );
  // A failed read still owns this surface: the reader is told which responses
  // could not be listed instead of being shown an empty, silently-degraded stack.
  if (pending.length === 0 && !error && !capabilityError) return null;
  const pager = {
    index,
    total: pending.length,
    onPrevious: () => navigate(index - 1),
    onNext: () => navigate(index + 1),
  };

  return (
    <section
      ref={dockRef}
      aria-label={t`Agent needs your attention`}
      // A separate card docked 8px above the composer. It keeps the message column's width
      // (95% of the column, as the cards in the transcript above it), so its right edge
      // lines up with theirs (#66). Above the composer it keeps its height and a queue
      // beside it shrinks instead (see dockRoom).
      className="relative z-10 mx-auto mb-2 flex min-h-0 w-full max-w-4xl shrink flex-col [[data-slot=clio-composer-stack]>&]:shrink-0"
      data-slot="pending-interactions"
      role="region"
    >
      <p aria-atomic="true" aria-live="polite" className="sr-only">
        {selected ? announcement(selected, index, pending.length) : ''}
      </p>
      <ScrollArea
        className={cn(
          'min-h-0 w-full shrink [&_[data-orientation=vertical]]:w-1.5 [&_[data-slot=scroll-area-scrollbar]]:opacity-50',
          // A card stops at 45% of the conversation's height (see --ask-card-max), but one whose
          // kept parts need more grows to the ceiling: 75% of the conversation, within the dock's
          // room. The stack holds a card up to that ceiling. A visual answer gets more.
          hasInteractiveSurface
            ? 'max-h-[calc(100dvh-12rem)]'
            : 'max-h-(--ask-card-ceiling) [--ask-card-ceiling:var(--dock-ceiling,min(calc(var(--conversation-h,100dvh)*0.75),var(--dock-room,100dvh)))]',
        )}
        scrollHideDelay={500}
        // No scrollbar chrome at rest; it shows only while the card scrolls.
        type="scroll"
        viewportProps={{
          ref: viewportRef,
          'aria-label': plural(pending.length, {
            one: '# pending response',
            other: '# pending responses',
          }),
          // The scrollbar hides at rest, so the bottom edge fades while the card continues.
          className:
            'pending-interactions-viewport overscroll-contain data-clipped:[mask-image:linear-gradient(#000_calc(100%-24px),transparent)]',
          onKeyDown: handleScrollableRegionKeys,
          // The sticky card header draws its hairline only while content is under it.
          onScroll: (event) =>
            event.currentTarget.toggleAttribute(
              'data-ask-scrolled',
              event.currentTarget.scrollTop > 0,
            ),
          role: 'region',
          tabIndex: -1,
        }}
      >
        <AskPagerContext.Provider value={pager}>
          <div
            data-ask-capped={hasInteractiveSurface ? undefined : ''}
            className={cn(
              '@container/dock flex min-w-0 flex-col gap-2',
              // A card past the cap scrolls its body; its options stay in view. Above the
              // composer it also stops at the dock's room, so the dock itself never scrolls it.
              !hasInteractiveSurface &&
                '[--ask-card-max:min(max(calc(var(--conversation-h,100dvh)*0.45),20rem),calc(var(--conversation-h,100dvh)*0.75),var(--dock-room,100dvh))]',
            )}
          >
            <PendingSurfaceNotices capabilityError={capabilityError} error={error} />
            {pending.map((interaction) => (
              <div
                key={interaction.id}
                hidden={interaction.id !== selected?.id}
                data-attention-item={interaction.id}
              >
                {(() => {
                  const ownerLabel = ownerLabels[interaction.owner_session_id];
                  const showOwner = interaction.owner_session_id !== viewedSessionId;
                  // A subagent's ask is answered in its own conversation; this one signposts it.
                  // An owner not listed yet keeps the whole card, so nothing waits unanswerable.
                  if (showOwner && ownerLabel && onOpenOwner) {
                    return (
                      <SubagentAskSignpost
                        interaction={interaction}
                        onOpen={onOpenOwner}
                        ownerLabel={ownerLabel}
                      />
                    );
                  }
                  // The card that is actually in flight is the only one that disables —
                  // a caller-supplied `disabled` is for a genuinely surface-wide reason,
                  // never a stand-in for "some other card's response is in flight."
                  const interactionDisabled = disabled || respondingIds.has(interaction.id);
                  const responseError = responseErrors.get(interaction.id);
                  if (interaction.kind === 'permission') {
                    return (
                      <PermissionResponse
                        disabled={interactionDisabled}
                        interaction={interaction}
                        key={interaction.id}
                        onOpenScript={onOpenScript}
                        onResponse={handleResponse}
                        ownerLabel={ownerLabel}
                        responseError={responseError}
                        showOwner={showOwner}
                        thread={thread}
                      />
                    );
                  }
                  if (interaction.kind === 'connector_setup') {
                    return (
                      <ConnectorSetupResponse
                        disabled={interactionDisabled}
                        interaction={interaction}
                        key={interaction.id}
                        onResponse={handleResponse}
                        responseError={responseError}
                      />
                    );
                  }
                  if (interaction.kind === 'a2ui') {
                    const surfaceId = interaction.source.surface_id;
                    // Looked up by id alone, WITHOUT the owner-session filter: the
                    // component below distinguishes "not found yet" from "found, but
                    // it belongs to a different session" instead of collapsing both
                    // into the same "loading" message.
                    const rawSurface = surfaceId
                      ? (surfaces[`${interaction.owner_session_id}:${surfaceId}`] ??
                        surfaces[surfaceId])
                      : undefined;
                    if (embedsQuestionSurface(interaction)) {
                      return (
                        <PendingA2UIResponse
                          key={interaction.id}
                          interaction={interaction}
                          rawSurface={rawSurface}
                          disabled={interactionDisabled}
                          onResponse={handleResponse}
                          onRefetchSurface={onRefetchSurfaces}
                          ownerLabel={ownerLabel}
                          showOwner={showOwner}
                          responseError={responseError}
                          actionLifecycle={rawSurface ? actionLifecycles[rawSurface.id] : undefined}
                        />
                      );
                    }
                    return (
                      <SurfaceQuestionNotice
                        disabled={interactionDisabled}
                        interaction={interaction}
                        key={interaction.id}
                        onRefetch={onRefetchSurfaces}
                        onOpen={onOpenSurfaceQuestion}
                        onResponse={handleResponse}
                        ownerLabel={ownerLabel}
                        showOwner={showOwner}
                        rawSurface={rawSurface}
                      />
                    );
                  }
                  if (interaction.source.tool_name === 'plan_exit') {
                    return (
                      <PlanExitResponse
                        artifact={planArtifact(interaction, artifacts)}
                        disabled={interactionDisabled}
                        interaction={interaction}
                        key={interaction.id}
                        onOpenArtifact={onOpenArtifact}
                        onResponse={handleResponse}
                        ownerLabel={ownerLabel}
                        responseError={responseError}
                        showOwner={showOwner}
                      />
                    );
                  }
                  return (
                    <QuestionResponse
                      disabled={interactionDisabled}
                      interaction={interaction}
                      key={interaction.id}
                      onResponse={handleResponse}
                      ownerLabel={ownerLabel}
                      responseError={responseError}
                      showOwner={showOwner}
                    />
                  );
                })()}
              </div>
            ))}
          </div>
        </AskPagerContext.Provider>
      </ScrollArea>
    </section>
  );
}

const KIND_NAMES: Record<string, string> = {
  permission: t`Permission`,
  question: t`Question`,
  a2ui: t`Question`,
  mcp_task_input: t`Input`,
  connector_setup: t`Setup`,
};

/** The dock as the workspace mounts it: it renders again only when its props change. */
export const ClioPendingInteractionsDock = memo(ClioPendingInteractions);

/** Read once, politely: kind, title, why, place in the queue. */
function announcement(interaction: PendingInteraction, index: number, total: number): string {
  const kind =
    interaction.source.tool_name === 'plan_exit'
      ? t`Plan`
      : (KIND_NAMES[interaction.kind] ?? t`Request`);
  const why = interaction.payload?.access?.reason;
  // A question is announced by its words, not a generic "Question" title.
  const words =
    interaction.kind === 'question'
      ? plainQuestionText(questionPrompt(interaction))
      : interaction.kind === 'permission'
        ? permissionTitle(interaction)
        : interaction.title;
  const position = index + 1;
  return [
    t({
      message: `${kind}: ${words}`,
      comment: 'Screen-reader announcement: request kind, then its title',
    }),
    why,
    total > 1 ? t`${position} of ${total}` : undefined,
  ]
    .filter((sentence): sentence is string => Boolean(sentence))
    .reduce((text, sentence) =>
      // A title that already ends a sentence ("…flat-ndp?") takes no second stop. Half-width
      // punctuation still needs a gap before the next sentence, even in Japanese.
      LATIN_SENTENCE_END.test(text)
        ? t({
            message: `${text} ${sentence}`,
            context: 'after half-width sentence punctuation',
            comment:
              'Joins sentences of a screen-reader announcement when the first already ends in half-width ? ! . ; or …',
          })
        : WIDE_SENTENCE_END.test(text)
          ? t({
              message: `${text} ${sentence}`,
              comment:
                'Joins sentences of a screen-reader announcement when the first already ends in full-width 。 ？ or ！',
            })
          : t({
              message: `${text}. ${sentence}`,
              comment: 'Joins sentences of a screen-reader announcement',
            }),
    );
}

// ";" and U+037E are the Greek question mark.
const LATIN_SENTENCE_END = /[?!.;\u037e…]\s*$/u;
const WIDE_SENTENCE_END = /[。？！]\s*$/u;

function dropEntry<K, V>(map: ReadonlyMap<K, V>, key: K): ReadonlyMap<K, V> {
  if (!map.has(key)) return map;
  const next = new Map(map);
  next.delete(key);
  return next;
}
