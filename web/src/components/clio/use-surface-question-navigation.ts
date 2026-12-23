import type { Message, SubagentRun, ToolInvocation } from '@clio/core/v3';
import type { Virtualizer } from '@tanstack/react-virtual';
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import type { LaterMessages } from '@/hooks/use-earlier-messages';
import { a2uiSurfaceDomId } from './a2ui-presentation';
import { useQuestionAnswer } from './question-answer-context';
import type { TranscriptActivityReveal } from './transcript-disclosure-context';
import { pinJumpTargetThroughLayout } from './transcript-jump-scroll';
import { buildActivityReveal } from './use-transcript-search-focus';

const JUMP_RING_FADE_MS = 2200;

/**
 * Reveal a question's transcript landmark (its `ask_user` row or its linked
 * A2UI surface), including inside a virtualized long transcript or a newly
 * opened helper/subagent conversation. Never forces `align: 'start'` on a
 * tall enclosing message (which would strand the reader on an earlier job card).
 */
export function useSurfaceQuestionNavigation({
  messages,
  sessionId,
  scrollRef,
  virtualized,
  virtualizer,
  markUserScrollIntent,
  disengage,
  revealActivity,
  tools,
  subagents,
  later,
}: {
  messages: readonly Message[];
  sessionId?: string;
  scrollRef: RefObject<HTMLDivElement | null>;
  virtualized: boolean;
  virtualizer: Virtualizer<HTMLDivElement, Element>;
  markUserScrollIntent: () => void;
  disengage: () => void;
  revealActivity?: (reveal: Omit<TranscriptActivityReveal, 'seq'>) => void;
  tools?: Readonly<Record<string, ToolInvocation>>;
  subagents?: Readonly<Record<string, SubagentRun>>;
  later?: LaterMessages;
}): void {
  const target = useQuestionAnswer()?.surfaceTarget;
  const handled = useRef<typeof target>(undefined);
  const reloadedLatestFor = useRef<typeof target>(undefined);
  const owner = sessionId ?? messages[0]?.session_id;
  const latestRef = useRef({
    virtualized,
    virtualizer,
    markUserScrollIntent,
    disengage,
    revealActivity,
    tools,
    subagents,
    later,
  });
  useLayoutEffect(() => {
    latestRef.current = {
      virtualized,
      virtualizer,
      markUserScrollIntent,
      disengage,
      revealActivity,
      tools,
      subagents,
      later,
    };
  });

  // Track only the resolved message index so unrelated message/streaming
  // reference churn never cancels an in-flight reveal frame, while a helper
  // session finishing its initial transcript load still triggers the jump.
  const targetIndex =
    target && target.sessionId === owner
      ? messages.findIndex((message) =>
          target.invocationId
            ? message.blocks.some(
                (block) => block.type === 'tool' && block.tool_id === target.invocationId,
              )
            : Boolean(
                target.surfaceId &&
                  message.blocks.some(
                    (block) => block.type === 'a2ui' && block.surface_id === target.surfaceId,
                  ),
              ),
        )
      : -1;

  useEffect(() => {
    const root = scrollRef.current;
    if (!root || !target || target.sessionId !== owner || handled.current === target) return;
    const {
      virtualized: isVirtualized,
      virtualizer: currentVirtualizer,
      markUserScrollIntent: markIntent,
      disengage: disengageFollow,
      revealActivity: openActivity,
      tools: currentTools,
      subagents: currentSubagents,
      later: currentLater,
    } = latestRef.current;

    const findElement = (): { element: HTMLElement; isSurface: boolean } | undefined => {
      if (target.invocationId) {
        const activity = root.querySelector<HTMLElement>(
          `#${CSS.escape(`tool-${target.invocationId}`)}`,
        );
        if (activity) return { element: activity, isSurface: false };
      }
      if (target.surfaceId) {
        const surface = root.querySelector<HTMLElement>(
          `#${CSS.escape(a2uiSurfaceDomId(target.surfaceId))}`,
        );
        if (surface) {
          const actionControl = target.answerAction
            ? surface.querySelector<HTMLElement>(
                `[data-a2ui-action="${CSS.escape(target.answerAction)}"]`,
              )
            : null;
          return actionControl
            ? { element: actionControl, isSurface: false }
            : { element: surface, isSurface: true };
        }
      }
      return undefined;
    };

    if (target.invocationId) {
      openActivity?.(buildActivityReveal(target.invocationId, currentTools, currentSubagents));
    }

    const immediate = findElement();
    if (!immediate && targetIndex < 0) {
      // When scrolled far back in a long paged session, newer pages holding the
      // pending question may have been evicted. Restore the latest page once.
      if (currentLater?.hasLater && !currentLater.loading && reloadedLatestFor.current !== target) {
        reloadedLatestFor.current = target;
        currentLater.jumpToLatest();
      }
      return;
    }

    markIntent();
    disengageFollow();
    const virtualizerAlign = target.invocationId ? 'end' : 'center';
    // Only ask the virtualizer to mount the enclosing message when the target
    // element is not already in the DOM; scrolling a tall message to `start`
    // would jump up to the turn's first block (e.g. a job card).
    if (!immediate && isVirtualized && targetIndex >= 0) {
      currentVirtualizer.scrollToIndex(targetIndex, {
        align: virtualizerAlign,
      });
    }

    let frame = 0;
    let retryFrame = 0;
    let retryAttempts = 0;
    let fadeTimer = 0;
    let stopPinning: (() => void) | undefined;
    let ringTarget: HTMLElement | undefined;
    const clearRing = () => {
      window.clearTimeout(fadeTimer);
      fadeTimer = 0;
      ringTarget?.removeAttribute('data-jump-target');
      ringTarget = undefined;
    };
    const reveal = () => {
      const found = findElement();
      if (!found) return;
      window.cancelAnimationFrame(retryFrame);
      retryFrame = 0;
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        handled.current = target;
        observer.disconnect();
        stopPinning?.();
        stopPinning = pinJumpTargetThroughLayout({
          container: root,
          findElement: () => findElement()?.element ?? null,
          alignFor: (element) =>
            found.isSurface && element.offsetHeight > root.clientHeight * 0.85 ? 'start' : 'center',
          virtualized: isVirtualized,
          virtualizer: currentVirtualizer,
          targetIndex,
          fallbackAlign: virtualizerAlign,
        });
        ringTarget = found.element;
        found.element.setAttribute('data-jump-target', '');
        found.element.focus({ preventScroll: true });
        fadeTimer = window.setTimeout(clearRing, JUMP_RING_FADE_MS);
      });
    };
    const nudgeMount = () => {
      if (handled.current === target || findElement()) return;
      retryAttempts += 1;
      if (isVirtualized && targetIndex >= 0 && retryAttempts % 10 === 0) {
        currentVirtualizer.scrollToIndex(targetIndex, { align: virtualizerAlign });
      }
      if (retryAttempts < 60) {
        retryFrame = window.requestAnimationFrame(nudgeMount);
      }
    };
    // Waiting on actual DOM changes also covers virtualized mounts, folded
    // activity groups, catalogs, and nested lazy tabs.
    const observer = new MutationObserver(reveal);
    observer.observe(root, { childList: true, subtree: true });
    reveal();
    if (!immediate && isVirtualized && targetIndex >= 0) {
      retryFrame = window.requestAnimationFrame(nudgeMount);
    }
    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(frame);
      window.cancelAnimationFrame(retryFrame);
      stopPinning?.();
      clearRing();
    };
  }, [owner, scrollRef, target, targetIndex]);
}
