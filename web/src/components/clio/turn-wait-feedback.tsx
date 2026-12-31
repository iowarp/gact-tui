import type { SubagentRun, Task, ToolInvocation } from '@clio/core/v3';
import { memo, useEffect, useState } from 'react';
import { BrainIcon, ServerIcon } from 'lucide-react';
import { useNow } from '@/hooks/use-now';
import { currentTurnAssistantMessages } from '@/lib/current-turn-messages';
import { formatDuration } from '@clio/view-kit/react/format';
import type { TurnPreparationProps } from './turn-preparation';
import { ActivityRow } from './activity-row';
import {
  hasActiveBlockingDependency,
  hasActiveToolWaitDependency,
  infrastructurePreparationLabel,
} from './infrastructure-preparation-label';
import { StatusIndicator } from '@clio/view-kit/react/status-indicator';
import { t } from '@lingui/core/macro';

interface TurnWaitFeedbackProps extends TurnPreparationProps {
  tools: Record<string, ToolInvocation>;
  tasks: Record<string, Task>;
  subagents: Record<string, SubagentRun>;
  /**
   * A question or permission waits on the user. The turn is blocked on them, not the
   * model, and the decision card follows the last row directly.
   */
  awaitingUser?: boolean;
}

/** Keep quiet model waits visible after startup, without inventing provider activity. */
export function ClioTurnWaitFeedback({
  messages,
  activeTurnId,
  activeTurnResponded,
  sessionState,
  dependencies = [],
  tools,
  tasks,
  subagents,
  awaitingUser,
  sending,
}: TurnWaitFeedbackProps) {
  // An unsent message has no turn to wait on; the preparation row says it is sending.
  if (awaitingUser || (sending && sessionState !== 'running')) return null;
  if (sessionState !== 'running' && sessionState !== 'queued') return null;
  const current = currentTurnAssistantMessages(messages, activeTurnId);
  const hasContent = current.some((message) =>
    message.blocks.some((block) =>
      block.type === 'text' || block.type === 'reasoning' ? block.text.trim().length > 0 : true,
    ),
  );
  if (!activeTurnResponded && !hasContent) return null;
  const hasVisibleWork = current.some((message) =>
    message.blocks.some((block) => {
      if (block.type === 'text' || block.type === 'reasoning')
        return block.streaming && block.text.trim().length > 0;
      if (block.type === 'tool')
        return ['pending', 'running'].includes(tools[block.tool_id]?.state ?? '');
      if (block.type === 'task')
        return ['queued', 'running'].includes(tasks[block.task_id]?.state ?? '');
      if (block.type === 'subagent')
        return ['queued', 'running', 'waiting_user', 'waiting_permission'].includes(
          subagents[block.subagent_id]?.state ?? '',
        );
      return false;
    }),
  );
  const toolWaitingOnDependency = hasActiveToolWaitDependency(dependencies);
  if (!toolWaitingOnDependency && hasVisibleWork) return null;
  if (toolWaitingOnDependency || hasActiveBlockingDependency(dependencies))
    return (
      <div role="status" data-slot="turn-response-wait">
        <ActivityRow
          icon={<ServerIcon aria-hidden="true" />}
          name={infrastructurePreparationLabel(dependencies, true)}
          status={
            <StatusIndicator tone="running" label={t`Preparing`} display="column" mark="glyph" />
          }
        />
      </div>
    );
  return <ResponseWait key={activeTurnId ?? current.at(-1)?.id} />;
}

const THINKING_ICON = <BrainIcon aria-hidden="true" />;
function waitingStatus() {
  return (
    <StatusIndicator tone="running" label={t`Waiting for response`} display="column" mark="glyph" />
  );
}

/**
 * The live row while the model has said nothing yet: "Thinking…", its time, a spinner.
 * Only the elapsed readout follows the clock, so the once-a-second tick re-renders a
 * text leaf rather than the row, its tooltip and status.
 */
const ResponseWait = memo(function ResponseWait() {
  const [started] = useState(() => Date.now());
  const [revealed, setRevealed] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setRevealed(true), 1_000);
    return () => window.clearTimeout(timer);
  }, []);
  // Keep quick handoffs quiet while making sustained waits continuously visible. The quiet
  // second still reserves the row's height so revealing it doesn't shift a latest-pinned
  // transcript (and whatever the pointer was over) a row upward.
  if (!revealed)
    return (
      <div
        aria-hidden="true"
        data-slot="turn-response-wait-reserve"
        style={{ visibility: 'hidden' }}
      >
        <ActivityRow
          icon={THINKING_ICON}
          name={t`Thinking…`}
          elapsed="0s"
          status={waitingStatus()}
        />
      </div>
    );
  return (
    <div role="status" data-slot="turn-response-wait">
      <ActivityRow
        icon={THINKING_ICON}
        name={t`Thinking…`}
        elapsed={<ResponseWaitElapsed started={started} />}
        status={waitingStatus()}
      />
    </div>
  );
});

function ResponseWaitElapsed({ started }: { started: number }) {
  const now = useNow(true);
  // Revealed only after a full second, so a clock reading from just before reveal still says 1s.
  return formatDuration(Math.max(1, Math.floor((now - started) / 1000)) * 1000, 'short');
}
