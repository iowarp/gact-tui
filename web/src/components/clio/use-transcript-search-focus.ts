import type { Message, SubagentRun, ToolInvocation } from '@clio/core/v3';
import type { Virtualizer } from '@tanstack/react-virtual';
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { focusAttentionEvidence } from '@/lib/attention-evidence-navigation';
import { highlightSearchPassage } from '@/lib/search-passage';
import type { EarlierMessagesControl, LaterMessagesControl } from './conversation-types';
import type { ConversationDisplayMode } from '@/providers/conversation-display-provider';
import { subagentsForTool } from './subagent-tool-link';
import type { TranscriptActivityReveal } from './transcript-disclosure-context';
import {
  pinJumpTargetThroughLayout,
  scrollElementIntoTranscriptView,
} from './transcript-jump-scroll';

/** Duration of the jump-arrival ring fade animation (matches `index.css`). */
const JUMP_RING_FADE_MS = 2200;

/** Collect a targeted activity ID plus every enclosing parent tool call and delegate. */
export function buildActivityReveal(
  activityId: string,
  tools?: Readonly<Record<string, ToolInvocation>>,
  subagents?: Readonly<Record<string, SubagentRun>>,
): Omit<TranscriptActivityReveal, 'seq'> {
  const ids = new Set<string>([activityId]);
  const candidateSessionIds = new Set<string>();
  const childSessionIds = new Set<string>();
  const addToolAncestors = (startId: string) => {
    let cursor: string | undefined = startId;
    while (cursor) {
      ids.add(cursor);
      const tool: ToolInvocation | undefined = tools?.[cursor];
      if (!tool) break;
      if (tool.session_id) candidateSessionIds.add(tool.session_id);
      const parent: string | undefined = tool.parent_call_id;
      if (!parent || ids.has(parent)) break;
      cursor = parent;
    }
  };
  addToolAncestors(activityId);
  if (subagents) {
    const matchedSubagents = new Set<string>();
    for (const subagent of Object.values(subagents)) {
      if (
        ids.has(subagent.id) ||
        (subagent.child_session_id && candidateSessionIds.has(subagent.child_session_id))
      ) {
        matchedSubagents.add(subagent.id);
        ids.add(subagent.id);
        if (subagent.child_session_id) childSessionIds.add(subagent.child_session_id);
      }
    }
    if (matchedSubagents.size > 0 && tools) {
      for (const tool of Object.values(tools)) {
        if (
          subagentsForTool(tool, subagents as Record<string, SubagentRun>).some((sub) =>
            matchedSubagents.has(sub.id),
          )
        ) {
          addToolAncestors(tool.id);
        }
      }
    }
  }
  return { targetId: activityId, ids, sessionIds: childSessionIds };
}

/** Reads the page of the transcript nearer to a message written at `at`, when one is left. */
function readToward(
  at: string | null,
  messages: readonly Message[],
  { earlier, later }: { earlier?: EarlierMessagesControl; later?: LaterMessagesControl },
): void {
  const [first] = messages;
  const last = messages.at(-1);
  if (!at || !first || !last) return;
  if (at < first.created_at && earlier?.hasEarlier && !earlier.error) earlier.load();
  else if (at > last.created_at && later?.hasLater && !later.error) later.load();
}

/**
 * Follows a `#message-…` search or evidence link once per user action: opens
 * the matching turn in full, reveals and highlights the passage, opens only
 * the collapsed activity groups holding the target call, scrolls to it, fades
 * the arrival ring, and clears the URL hash so refetches, SSE updates,
 * compactions, and reloads never pull the reader back. Once the reader moves
 * on, releases the jump-opened groups so they fold back unless opened by hand.
 */
export function useTranscriptSearchFocus({
  messages,
  virtualized = true,
  virtualizer,
  scrollRef,
  engaged,
  followingRef,
  markUserScrollIntent,
  disengage,
  revealDisclosure,
  revealActivity,
  clearActivityReveal,
  tools,
  subagents,
  activityPlacement,
  earlier,
  later,
  searchHash,
  searchKey,
  setTurnDisplayMode,
}: {
  messages: readonly Message[];
  virtualized?: boolean;
  virtualizer: Virtualizer<HTMLDivElement, Element>;
  scrollRef: RefObject<HTMLDivElement | null>;
  engaged?: boolean;
  followingRef?: RefObject<boolean>;
  markUserScrollIntent: () => void;
  disengage: () => void;
  revealDisclosure?: (id: string, open: boolean) => void;
  revealActivity?: (reveal: Omit<TranscriptActivityReveal, 'seq'>) => void;
  clearActivityReveal?: () => void;
  tools?: Readonly<Record<string, ToolInvocation>>;
  subagents?: Readonly<Record<string, SubagentRun>>;
  activityPlacement?: ReadonlyMap<
    string,
    { iterations: readonly { tools: readonly ToolInvocation[] }[] }
  >;
  /** The parts of a long transcript not loaded now, read until a dated link's message is there. */
  earlier?: EarlierMessagesControl;
  later?: LaterMessagesControl;
  searchHash?: string;
  searchKey?: string;
  setTurnDisplayMode: (messageId: string, mode: ConversationDisplayMode) => void;
}) {
  const latestRef = useRef({
    messages,
    virtualized,
    virtualizer,
    scrollRef,
    followingRef,
    markUserScrollIntent,
    disengage,
    revealDisclosure,
    revealActivity,
    clearActivityReveal,
    tools,
    subagents,
    activityPlacement,
    earlier,
    later,
    setTurnDisplayMode,
  });
  useLayoutEffect(() => {
    latestRef.current = {
      messages,
      virtualized,
      virtualizer,
      scrollRef,
      followingRef,
      markUserScrollIntent,
      disengage,
      revealDisclosure,
      revealActivity,
      clearActivityReveal,
      tools,
      subagents,
      activityPlacement,
      earlier,
      later,
      setTurnDisplayMode,
    };
  });

  // Unconsumed `#message-…` hash waiting for its target message to be present.
  const pendingHashRef = useRef<string | null>(null);
  // Tracks the last React Router (searchHash, searchKey) pair queued so stale
  // location.hash values never re-queue a consumed jump after history.replaceState.
  const lastRouterNavRef = useRef<{ hash: string; key: string | undefined } | null>(null);
  // Active jump-opened reveal; cleared once the reader scrolls past it or re-engages bottom.
  const activeRevealRef = useRef<{ activityId: string; hostMessageId: string } | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);

  const executePendingJump = useRef(() => {
    const hash = pendingHashRef.current;
    if (!hash || !hash.startsWith('#message-')) return;
    const {
      messages: currentMessages,
      virtualized: isVirtualized,
      virtualizer: currentVirtualizer,
      scrollRef: currentScrollRef,
      markUserScrollIntent: markIntent,
      disengage: disengageFollow,
      revealDisclosure: openDisclosure,
      revealActivity: openActivity,
      tools: currentTools,
      subagents: currentSubagents,
      activityPlacement: currentPlacement,
      setTurnDisplayMode: setMode,
    } = latestRef.current;

    const [target, query] = hash.slice('#message-'.length).split('?', 2);
    const [encodedMessageId, encodedActivityId] = target.split('/activity-', 2);
    const messageId = decodeURIComponent(encodedMessageId);
    const activityId = encodedActivityId ? decodeURIComponent(encodedActivityId) : undefined;
    const parameters = new URLSearchParams(query);
    const find = parameters.get('find');
    const part = parameters.get('part');
    const reveal = activityId
      ? buildActivityReveal(activityId, currentTools, currentSubagents)
      : undefined;
    // A continued turn can place a message's tool call on its anchor message;
    // scroll to whichever message hosts the target call so its lane mounts.
    let hostMessageId = messageId;
    if (reveal && currentPlacement) {
      for (const [placedMessageId, placed] of currentPlacement.entries()) {
        if (
          placed.iterations.some((iteration) =>
            iteration.tools.some((tool) => reveal.ids.has(tool.id)),
          )
        ) {
          hostMessageId = placedMessageId;
          break;
        }
      }
    }
    const index = currentMessages.findIndex((message) => message.id === hostMessageId);
    const fallbackIndex =
      index >= 0 ? index : currentMessages.findIndex((message) => message.id === messageId);
    if (fallbackIndex < 0) {
      readToward(parameters.get('at'), currentMessages, latestRef.current);
      return;
    }

    // Consume this jump once before scheduling frames so concurrent refetches
    // or SSE updates cannot re-fire it, and clear the hash so reloads never return here.
    pendingHashRef.current = null;
    if (window.location.hash === hash) {
      window.history.replaceState(
        window.history.state,
        '',
        `${window.location.pathname}${window.location.search}`,
      );
    }

    cleanupRef.current?.();
    let frame = 0;
    let fadeTimer = 0;
    let cancelled = false;
    let clearSearch: (() => void) | undefined;
    let stopPinning: (() => void) | undefined;
    let ringTarget: HTMLElement | null = null;
    let removeKeyListener: (() => void) | undefined;

    const clearRing = (allowBlur: boolean) => {
      window.clearTimeout(fadeTimer);
      fadeTimer = 0;
      removeKeyListener?.();
      removeKeyListener = undefined;
      if (ringTarget) {
        ringTarget.removeAttribute('data-jump-target');
        if (allowBlur && document.activeElement === ringTarget) ringTarget.blur();
        ringTarget = null;
      }
    };

    cleanupRef.current = () => {
      cancelled = true;
      window.cancelAnimationFrame(frame);
      stopPinning?.();
      stopPinning = undefined;
      clearRing(false);
      clearSearch?.();
      clearSearch = undefined;
    };

    if (reveal && activityId) {
      openActivity?.(reveal);
      activeRevealRef.current = { activityId, hostMessageId };
    } else {
      activeRevealRef.current = null;
    }

    if (find) {
      setMode(messageId, 'full');
      if (part) {
        const message = currentMessages[fallbackIndex];
        for (const field of ['text', 'thought'])
          openDisclosure?.(`thinking:${message.session_id}:${messageId}:${part}:${field}`, true);
      }
      if (currentScrollRef.current)
        clearSearch = highlightSearchPassage(currentScrollRef.current, messageId, part, find);
    }

    markIntent();
    disengageFollow();
    const findActivity = () =>
      activityId
        ? (currentScrollRef.current?.querySelector<HTMLElement>(
            `#${CSS.escape(`tool-${activityId}`)}`,
          ) ?? document.getElementById(`tool-${activityId}`))
        : null;
    const findMessage = () =>
      currentScrollRef.current?.querySelector<HTMLElement>(
        `#${CSS.escape(`message-${messageId}`)}`,
      ) ?? document.getElementById(`message-${messageId}`);
    // Skip jumping the whole message when the exact activity row is already in
    // the DOM — on tall turns with large widgets, centering the message pulls
    // the reader up toward the top job card instead of landing on the question.
    const virtualizerAlign = activityId ? 'end' : 'center';
    if (isVirtualized && (!activityId || !findActivity())) {
      currentVirtualizer.scrollToIndex(fallbackIndex, {
        align: virtualizerAlign,
      });
    }

    const landOn = (element: HTMLElement) => {
      ringTarget = element;
      element.setAttribute('data-jump-target', '');
      element.focus({ preventScroll: true });
      let keyboardUsed = false;
      const onKeyDown = () => {
        keyboardUsed = true;
      };
      element.addEventListener('keydown', onKeyDown, { once: true });
      removeKeyListener = () => element.removeEventListener('keydown', onKeyDown);
      fadeTimer = window.setTimeout(() => clearRing(!keyboardUsed), JUMP_RING_FADE_MS);
    };

    let attempts = 0;
    const maxAttempts = activityId ? 60 : 1;
    const attemptFocus = () => {
      if (cancelled) return;
      if (focusAttentionEvidence(messageId, new URLSearchParams(query))) return;
      const container = currentScrollRef.current;
      // A tool call's activity row is the landmark for its deep link.
      const activity = findActivity();
      if (activity) {
        if (container) {
          stopPinning?.();
          stopPinning = pinJumpTargetThroughLayout({
            container,
            findElement: findActivity,
            virtualized: isVirtualized,
            virtualizer: currentVirtualizer,
            targetIndex: fallbackIndex,
            fallbackAlign: 'end',
          });
        } else {
          if (isVirtualized) currentVirtualizer.cancelScroll();
          activity.scrollIntoView({ block: 'center' });
        }
        landOn(activity);
        return;
      }
      attempts += 1;
      if (attempts < maxAttempts) {
        // Re-nudge the virtualizer while unmeasured rows between the reader's
        // old position and the target turn finish measuring and shift offsets.
        if (isVirtualized && attempts % 10 === 0 && !findMessage()) {
          currentVirtualizer.scrollToIndex(fallbackIndex, { align: virtualizerAlign });
        }
        frame = window.requestAnimationFrame(attemptFocus);
        return;
      }
      const messageEl = findMessage();
      if (messageEl) {
        if (container) {
          if (isVirtualized) currentVirtualizer.cancelScroll();
          scrollElementIntoTranscriptView(container, messageEl, 'center');
        } else if (!isVirtualized) {
          messageEl.scrollIntoView({ block: 'center' });
        }
        landOn(messageEl);
      }
    };
    frame = window.requestAnimationFrame(() => {
      frame = window.requestAnimationFrame(attemptFocus);
    });
  });

  // Queue a jump on initial mount or a new React Router navigation to `#message-…`,
  // and on explicit `hashchange` events (including repeat clicks on the same cite).
  useEffect(() => {
    const queueHash = (hash: string) => {
      if (!hash.startsWith('#message-')) return;
      pendingHashRef.current = hash;
      executePendingJump.current();
    };

    const currentHash = window.location.hash;
    const routerHash = searchHash ?? currentHash;
    const prev = lastRouterNavRef.current;
    if (
      routerHash.startsWith('#message-') &&
      currentHash === routerHash &&
      (prev === null || prev.hash !== routerHash || prev.key !== searchKey)
    ) {
      lastRouterNavRef.current = { hash: routerHash, key: searchKey };
      queueHash(routerHash);
    }

    const onHashChange = () => {
      queueHash(window.location.hash);
    };
    window.addEventListener('hashchange', onHashChange);
    return () => {
      window.removeEventListener('hashchange', onHashChange);
    };
  }, [searchHash, searchKey]);

  // If a `#message-…` jump arrived before the session's messages finished loading,
  // complete it once the target message appears. No-op once consumed. A window that
  // trades one page for another keeps its length, so its ends are watched too.
  const firstId = messages[0]?.id;
  const lastId = messages.at(-1)?.id;
  const reading = Boolean(earlier?.loading || later?.loading);
  useEffect(() => {
    if (pendingHashRef.current && !reading) executePendingJump.current();
  }, [firstId, lastId, messages.length, reading]);

  // Release jump-opened groups when the reader re-engages follow-bottom.
  useEffect(() => {
    if (engaged && activeRevealRef.current) {
      activeRevealRef.current = null;
      latestRef.current.clearActivityReveal?.();
    }
  }, [engaged]);

  // Release jump-opened groups once the reader scrolls away so the target leaves the viewport.
  useEffect(() => {
    const log = scrollRef.current;
    if (!log) return;
    let userMovedAt = 0;
    const markMoved = () => {
      if (activeRevealRef.current) userMovedAt = Date.now();
    };
    const onScroll = () => {
      const active = activeRevealRef.current;
      if (!active || Date.now() - userMovedAt > 1200) return;
      const target =
        document.getElementById(`tool-${active.activityId}`) ??
        document.getElementById(`message-${active.hostMessageId}`);
      const logRect = log.getBoundingClientRect();
      const targetRect = target?.getBoundingClientRect();
      const outOfView =
        !targetRect || targetRect.bottom < logRect.top || targetRect.top > logRect.bottom;
      if (!outOfView) return;
      const wasAbove = Boolean(targetRect && targetRect.bottom < logRect.top);
      const prevHeight = log.scrollHeight;
      const prevTop = log.scrollTop;
      activeRevealRef.current = null;
      latestRef.current.clearActivityReveal?.();
      if (wasAbove && !latestRef.current.followingRef?.current) {
        window.requestAnimationFrame(() => {
          const delta = prevHeight - log.scrollHeight;
          if (delta > 0) log.scrollTop = Math.max(0, prevTop - delta);
        });
      }
    };
    log.addEventListener('wheel', markMoved, { passive: true });
    log.addEventListener('touchmove', markMoved, { passive: true });
    log.addEventListener('pointerdown', markMoved, { passive: true });
    log.addEventListener('keydown', markMoved);
    log.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      log.removeEventListener('wheel', markMoved);
      log.removeEventListener('touchmove', markMoved);
      log.removeEventListener('pointerdown', markMoved);
      log.removeEventListener('keydown', markMoved);
      log.removeEventListener('scroll', onScroll);
    };
  }, [scrollRef]);

  // Clean up any in-flight frame/timer on unmount.
  useEffect(() => () => cleanupRef.current?.(), []);
}
