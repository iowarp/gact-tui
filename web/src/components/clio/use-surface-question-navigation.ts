import type { Message, SubagentRun, ToolInvocation } from '@clio/core/v3';
import type { Virtualizer } from '@tanstack/react-virtual';
import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { a2uiSurfaceDomId } from './a2ui-presentation';
import { useQuestionAnswer } from './question-answer-context';
import type { TranscriptActivityReveal } from './transcript-disclosure-context';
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
}): void {
  const target = useQuestionAnswer()?.surfaceTarget;
  const handled = useRef<typeof target>(undefined);
  const owner = sessionId ?? messages[0]?.session_id;
  const latestRef = useRef({
    virtualized,
    virtualizer,
    markUserScrollIntent,
    disengage,
    revealActivity,
    tools,
    subagents,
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
    if (!immediate && targetIndex < 0) return;

    markIntent();
    disengageFollow();
    // Only ask the virtualizer to mount the enclosing message when the target
    // element is not already in the DOM; scrolling a tall message to `start`
    // would jump up to the turn's first block (e.g. a job card).
    if (!immediate && isVirtualized && targetIndex >= 0) {
      currentVirtualizer.scrollToIndex(targetIndex, {
        align: target.invocationId ? 'end' : 'center',
      });
    }

    let frame = 0;
    let fadeTimer = 0;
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
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(() => {
        handled.current = target;
        observer.disconnect();
        const tallSurface =
          found.isSurface && found.element.offsetHeight > root.clientHeight * 0.85;
        found.element.scrollIntoView({ block: tallSurface ? 'start' : 'center' });
        ringTarget = found.element;
        found.element.setAttribute('data-jump-target', '');
        found.element.focus({ preventScroll: true });
        fadeTimer = window.setTimeout(clearRing, JUMP_RING_FADE_MS);
      });
    };
    // Waiting on actual DOM changes also covers virtualized mounts, folded
    // activity groups, catalogs, and nested lazy tabs.
    const observer = new MutationObserver(reveal);
    observer.observe(root, { childList: true, subtree: true });
    reveal();
    return () => {
      observer.disconnect();
      window.cancelAnimationFrame(frame);
      clearRing();
    };
  }, [owner, scrollRef, target, targetIndex]);
}
