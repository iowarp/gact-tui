import type { Message, ToolInvocation } from '@clio/core/v3';
import { useQuery } from '@tanstack/react-query';
import { useMemo } from 'react';
import { replyDuration } from '@/components/clio/message-reply-facts';
import { useRepository } from '@/hooks/use-repository';
import { formatDuration } from '@/lib/format';
import { queryKeys } from '@/lib/query-keys';
import { TRANSCRIPT_PAGE_SIZE } from '@/lib/runtime-limits';
import { useConnectionSettings } from '@/providers/connection-provider';
import type { RunRow } from '@/routes/runs-rows';

const RUN_POLL_MS = 2_000;

export type RunTranscript = { messages: Message[]; tools: ReadonlyMap<string, ToolInvocation> };

export function shownMessage(
  message: Message,
  tools: ReadonlyMap<string, ToolInvocation>,
): boolean {
  return message.blocks.some(
    (block) =>
      (block.type === 'text' && block.text.trim()) ||
      (block.type === 'tool' && tools.has(block.tool_id)),
  );
}

/**
 * What one conversation turn did, read from its transcript: the agent's messages
 * and calls after the user message that started it (the turn's call id), up to
 * the next one. Undefined while unread, or when that message is not on the page.
 */
export function useTurnTranscript(row: RunRow, live: boolean): RunTranscript | undefined {
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const sessionId = row.ownerSessionId ?? row.targetSessionId ?? '';
  const anchor = row.taskKind === 'Session' ? row.task?.invocation_id : undefined;
  const transcript = useQuery({
    queryKey: queryKeys.key('run-turn', settings.endpoint, sessionId),
    enabled: Boolean(sessionId && anchor),
    queryFn: ({ signal }) =>
      repository.transcript(sessionId, signal, { limit: TRANSCRIPT_PAGE_SIZE }),
    refetchInterval: live ? RUN_POLL_MS : false,
    retry: false,
  });
  return useMemo(() => {
    const page = transcript.data;
    if (!page || !anchor) return undefined;
    const start = page.messages.findIndex((message) => message.id === anchor);
    if (start < 0) return undefined;
    const after = page.messages.slice(start + 1);
    const end = after.findIndex((message) => message.role === 'user');
    const tools = new Map(page.tools.map((tool) => [tool.id, tool]));
    return {
      messages: (end < 0 ? after : after.slice(0, end)).filter((message) =>
        shownMessage(message, tools),
      ),
      tools,
    };
  }, [transcript.data, anchor]);
}

/** Single source of truth for a completed run's duration across header, Result, and Details. */
export function useRunDuration(row: RunRow, live: boolean): string | undefined {
  const turn = useTurnTranscript(row, live);
  const assistants = turn?.messages.filter((message) => message.role === 'assistant') ?? [];
  const firstAssistant = assistants[0];
  const lastAssistant = assistants[assistants.length - 1];
  const turnMessage =
    firstAssistant && lastAssistant && firstAssistant !== lastAssistant
      ? { ...lastAssistant, created_at: firstAssistant.created_at }
      : lastAssistant;
  const turnTook = turnMessage ? replyDuration(turnMessage) : undefined;
  const started = row.createdAt ? Date.parse(row.createdAt) : Number.NaN;
  const ended = row.terminalAt ? Date.parse(row.terminalAt) : Number.NaN;
  if (turnTook) return turnTook;
  if (!Number.isNaN(started) && !Number.isNaN(ended) && ended >= started) {
    const seconds = Math.round((ended - started) / 1000);
    return seconds > 0 ? formatDuration(seconds * 1000, 'short') : formatDuration(ended - started, 'short');
  }
  return undefined;
}
