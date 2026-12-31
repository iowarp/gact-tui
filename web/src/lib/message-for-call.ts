import type { Message, ToolInvocation } from '@clio/core/v3';

/** The message whose tool block holds `callId` (directly or via a nested parent call). */
export function messageForCall(
  messages: readonly Message[],
  sessionId: string,
  callId: string,
  tools?: Readonly<Record<string, ToolInvocation>>,
): string | undefined {
  const targets = new Set<string>([callId]);
  if (tools) {
    let cursor: string | undefined = callId;
    while (cursor) {
      const tool: ToolInvocation | undefined = tools[cursor];
      const parent: string | undefined = tool?.parent_call_id?.trim();
      if (!parent || targets.has(parent)) break;
      targets.add(parent);
      cursor = parent;
    }
  }
  return messages.find(
    (message) =>
      message.session_id === sessionId &&
      message.blocks.some((block) => block.type === 'tool' && targets.has(block.tool_id)),
  )?.id;
}
