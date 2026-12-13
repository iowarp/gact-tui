import type { Message, ToolInvocation, TranscriptSnapshot } from '@clio/core/v3';
import { ChevronRightIcon } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { ContentMarkdown } from './content-markdown';
import { isQuestionWaitTool } from './question-tool-presentation';
import { ClioToolInvocation } from './tool-invocation';
import { TranscriptReasoningPassage } from './transcript-reasoning-passage';
import { plural, t } from '@lingui/core/macro';

function messageText(message: Message): string {
  return message.blocks
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('\n\n')
    .trim();
}

const INITIAL_BLOCKS_PER_TURN = 8;

/**
 * Full inline member transcript rendered inside the Flow Explorer using the
 * main transcript's shared tool-call and reasoning components, with head+fold
 * instead of nested scroll boxes.
 */
export function FlowMemberTranscript({
  snapshot,
  sessionId,
  isLoading,
}: {
  snapshot?: TranscriptSnapshot;
  sessionId?: string;
  isLoading: boolean;
}) {
  const [expandedTurns, setExpandedTurns] = useState<Record<string, boolean>>({});

  if (isLoading) {
    return (
      <p className="py-3 text-xs text-muted-foreground">{t`Loading member transcript…`}</p>
    );
  }
  if (!snapshot || snapshot.messages.length === 0) {
    return (
      <p className="py-3 text-xs text-muted-foreground">
        {t`No transcript messages are recorded for this participant yet.`}
      </p>
    );
  }

  const toolsById = new Map<string, ToolInvocation>(
    (snapshot.tools ?? []).map((tool) => [tool.id, tool]),
  );
  const visibleMessages = snapshot.messages.filter(
    (message) => message.role === 'user' || message.role === 'assistant',
  );
  const assistantTurnById = new Map<string, number>();
  let seenAssistants = 0;
  for (const message of visibleMessages) {
    if (message.role === 'assistant') {
      seenAssistants += 1;
      assistantTurnById.set(message.id, seenAssistants);
    }
  }
  const assistantCount = seenAssistants;

  return (
    <div className="grid min-w-0 gap-2.5" data-slot="flow-member-transcript">
      {visibleMessages.map((message, index) => {
        if (message.role === 'user') {
          const text = messageText(message);
          if (!text) return null;
          return (
            <details
              className="group rounded-md border bg-muted/25 text-xs"
              key={message.id}
              open={index === 0 && visibleMessages.length <= 2}
            >
              <summary className="flex cursor-pointer list-none items-center gap-1.5 px-2 py-1.5 font-medium text-muted-foreground hover:text-foreground [&::-webkit-details-marker]:hidden">
                <ChevronRightIcon
                  aria-hidden="true"
                  className="size-3 shrink-0 transition-transform group-open:rotate-90"
                />
                <span>{t`Prompt`}</span>
                <span className="min-w-0 flex-1 truncate font-normal opacity-80">
                  {text.split(/\r?\n/u)[0]}
                </span>
              </summary>
              <div className="border-t px-2.5 py-2 text-xs leading-relaxed">
                <ContentMarkdown>{text}</ContentMarkdown>
              </div>
            </details>
          );
        }

        const turnNumber = assistantTurnById.get(message.id) ?? 1;
        const turnToolBlocks = message.blocks.filter((block) => block.type === 'tool');
        const renderableBlocks = message.blocks.filter(
          (block) =>
            block.type === 'reasoning' ||
            block.type === 'tool' ||
            (block.type === 'text' && block.text.trim().length > 0),
        );
        const isTurnExpanded = Boolean(expandedTurns[message.id]);
        const hiddenCount =
          !isTurnExpanded && renderableBlocks.length > INITIAL_BLOCKS_PER_TURN
            ? renderableBlocks.length - INITIAL_BLOCKS_PER_TURN
            : 0;
        const shownBlocks = hiddenCount
          ? renderableBlocks.slice(0, INITIAL_BLOCKS_PER_TURN)
          : renderableBlocks;

        return (
          <div className="grid min-w-0 gap-1.5 rounded-md border bg-background/60 p-2" key={message.id}>
            {assistantCount > 1 || turnToolBlocks.length > 0 ? (
              <div className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground">
                <span className="font-medium">
                  {assistantCount > 1 ? t`Turn ${turnNumber}` : t`Response`}
                </span>
                {turnToolBlocks.length > 0 ? (
                  <span>
                    {plural(turnToolBlocks.length, { one: '# tool call', other: '# tool calls' })}
                  </span>
                ) : null}
              </div>
            ) : null}

            <div className="grid min-w-0 gap-1">
              {shownBlocks.map((block) => {
                if (block.type === 'reasoning') {
                  return (
                    <TranscriptReasoningPassage
                      durationMs={block.duration_ms}
                      id={`flow-${message.id}-${block.id}`}
                      key={block.id}
                      text={block.text}
                    />
                  );
                }
                if (block.type === 'tool') {
                  const tool = toolsById.get(block.tool_id);
                  if (!tool || isQuestionWaitTool(tool, [...toolsById.values()])) return null;
                  return (
                    <ClioToolInvocation
                      compact
                      key={block.id}
                      sessionId={sessionId}
                      tool={tool}
                    />
                  );
                }
                if (block.type === 'text' && block.text.trim()) {
                  return (
                    <div className="pt-1 text-xs leading-relaxed text-foreground" key={block.id}>
                      <ContentMarkdown>{block.text}</ContentMarkdown>
                    </div>
                  );
                }
                return null;
              })}
            </div>

            {hiddenCount > 0 ? (
              <Button
                className="h-6 justify-self-start cursor-pointer px-2 text-[11px]"
                onClick={() =>
                  setExpandedTurns((prev) => ({ ...prev, [message.id]: true }))
                }
                size="xs"
                variant="ghost"
              >
                {plural(hiddenCount, {
                  one: 'Show # more item',
                  other: 'Show # more items',
                })}
              </Button>
            ) : isTurnExpanded && renderableBlocks.length > INITIAL_BLOCKS_PER_TURN ? (
              <Button
                className="h-6 justify-self-start cursor-pointer px-2 text-[11px]"
                onClick={() =>
                  setExpandedTurns((prev) => ({ ...prev, [message.id]: false }))
                }
                size="xs"
                variant="ghost"
              >
                {t`Show fewer`}
              </Button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
