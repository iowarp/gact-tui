import type { Message, SubagentRun, ToolInvocation } from '@clio/core/v3';
import type { Virtualizer } from '@tanstack/react-virtual';
import { useEffect, type RefObject } from 'react';
import { focusAttentionEvidence } from '@/lib/attention-evidence-navigation';
import { highlightSearchPassage } from '@/lib/search-passage';
import type { ConversationDisplayMode } from '@/providers/conversation-display-provider';
import { subagentsForTool } from './subagent-tool-link';
import type { TranscriptActivityReveal } from './transcript-disclosure-context';

/** Collect a targeted activity ID plus every enclosing parent tool call and delegate. */
export function buildActivityReveal(
  activityId: string,
  tools?: Readonly<Record<string, ToolInvocation>>,
  subagents?: Readonly<Record<string, SubagentRun>>,
): Omit<TranscriptActivityReveal, 'seq'> {
  const ids = new Set<string>([activityId]);
  const sessionIds = new Set<string>();
  const addToolAncestors = (startId: string) => {
    let cursor: string | undefined = startId;
    while (cursor) {
      ids.add(cursor);
      const tool: ToolInvocation | undefined = tools?.[cursor];
      if (!tool) break;
      if (tool.session_id) sessionIds.add(tool.session_id);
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
        (subagent.child_session_id && sessionIds.has(subagent.child_session_id))
      ) {
        matchedSubagents.add(subagent.id);
        ids.add(subagent.id);
        if (subagent.session_id) sessionIds.add(subagent.session_id);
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
  return { targetId: activityId, ids, sessionIds };
}

/**
 * Follows a `#message-…` search or evidence link: opens the matching turn in
 * full, reveals and highlights the passage, opens any collapsed activity group
 * holding the target call, scrolls to it and focuses its row.
 */
export function useTranscriptSearchFocus({
  messages,
  virtualizer,
  scrollRef,
  markUserScrollIntent,
  disengage,
  revealDisclosure,
  revealActivity,
  tools,
  subagents,
  activityPlacement,
  searchHash,
  searchKey,
  setTurnDisplayMode,
}: {
  messages: readonly Message[];
  virtualizer: Virtualizer<HTMLDivElement, Element>;
  scrollRef: RefObject<HTMLDivElement | null>;
  markUserScrollIntent: () => void;
  disengage: () => void;
  revealDisclosure?: (id: string, open: boolean) => void;
  revealActivity?: (reveal: Omit<TranscriptActivityReveal, 'seq'>) => void;
  tools?: Readonly<Record<string, ToolInvocation>>;
  subagents?: Readonly<Record<string, SubagentRun>>;
  activityPlacement?: ReadonlyMap<
    string,
    { iterations: readonly { tools: readonly ToolInvocation[] }[] }
  >;
  searchHash?: string;
  searchKey?: string;
  setTurnDisplayMode: (messageId: string, mode: ConversationDisplayMode) => void;
}) {
  useEffect(() => {
    let frame = 0;
    let cancelled = false;
    let clearSearch: (() => void) | undefined;
    const focusSearchResult = () => {
      window.cancelAnimationFrame(frame);
      clearSearch?.();
      clearSearch = undefined;
      if (!window.location.hash.startsWith('#message-')) return;
      const [target, query] = window.location.hash.slice('#message-'.length).split('?', 2);
      const [encodedMessageId, encodedActivityId] = target.split('/activity-', 2);
      const messageId = decodeURIComponent(encodedMessageId);
      const activityId = encodedActivityId ? decodeURIComponent(encodedActivityId) : undefined;
      const parameters = new URLSearchParams(query);
      const find = parameters.get('find');
      const part = parameters.get('part');
      const reveal = activityId ? buildActivityReveal(activityId, tools, subagents) : undefined;
      // A continued turn can place a message's tool call on its anchor message;
      // scroll to whichever message hosts the target call so its lane mounts.
      let hostMessageId = messageId;
      if (reveal && activityPlacement) {
        for (const [placedMessageId, placed] of activityPlacement.entries()) {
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
      const index = messages.findIndex((message) => message.id === hostMessageId);
      const fallbackIndex =
        index >= 0 ? index : messages.findIndex((message) => message.id === messageId);
      if (fallbackIndex < 0) return;
      if (reveal) revealActivity?.(reveal);
      if (find) {
        setTurnDisplayMode(messageId, 'full');
        if (part) {
          const message = messages[fallbackIndex];
          for (const field of ['text', 'thought'])
            revealDisclosure?.(
              `thinking:${message.session_id}:${messageId}:${part}:${field}`,
              true,
            );
        }
        if (scrollRef.current)
          clearSearch = highlightSearchPassage(scrollRef.current, messageId, part, find);
      }
      markUserScrollIntent();
      disengage();
      virtualizer.scrollToIndex(fallbackIndex, { align: 'center' });
      let attempts = 0;
      const maxAttempts = activityId ? 12 : 1;
      const attemptFocus = () => {
        if (cancelled) return;
        if (focusAttentionEvidence(messageId, new URLSearchParams(query))) return;
        // A tool call's activity row is the landmark for its deep link.
        const activity = activityId ? document.getElementById(`tool-${activityId}`) : null;
        if (activity) {
          activity.scrollIntoView({ block: 'center' });
          activity.focus({ preventScroll: true });
          return;
        }
        attempts += 1;
        if (attempts < maxAttempts) {
          frame = window.requestAnimationFrame(attemptFocus);
          return;
        }
        document.getElementById(`message-${messageId}`)?.focus({ preventScroll: true });
      };
      frame = window.requestAnimationFrame(() => {
        frame = window.requestAnimationFrame(attemptFocus);
      });
    };
    focusSearchResult();
    window.addEventListener('hashchange', focusSearchResult);
    return () => {
      cancelled = true;
      clearSearch?.();
      window.removeEventListener('hashchange', focusSearchResult);
      window.cancelAnimationFrame(frame);
    };
  }, [
    messages,
    virtualizer,
    scrollRef,
    markUserScrollIntent,
    disengage,
    revealDisclosure,
    revealActivity,
    tools,
    subagents,
    activityPlacement,
    searchHash,
    searchKey,
    setTurnDisplayMode,
  ]);
}
