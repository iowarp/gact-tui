import type { BehaviorAct } from '@clio/core/v3';
import { t } from '@lingui/core/macro';

/** What a behavior did it to, by where it ran. */
function subject(point: string, tool: string): string {
  switch (point) {
    case 'tool_call':
      return tool ? t`a call of ${tool}` : t`a call of a tool`;
    case 'tool_result':
      return tool ? t`the result of ${tool}` : t`the result of a tool`;
    case 'prompt_submit':
      return t`a message`;
    case 'prompt_expansion':
      return t`the text of a command`;
    case 'turn_start':
      return t`the instructions of a turn`;
    case 'before_model':
      return t`a request to the model`;
    case 'after_model':
      return t`a reply of the model`;
    case 'model_failed':
      return t`a request to the model that failed`;
    case 'pre_compact':
    case 'post_compact':
      return t`the summary of the conversation`;
    case 'subagent_start':
      return t`the task of a subagent`;
    case 'subagent_stop':
      return t`the answer of a subagent`;
    case 'session_start':
      return t`the start of the conversation`;
    case 'session_fork':
      return t`branching or going back`;
    case 'stop':
      return t`the end of a turn`;
    case 'answer':
      return t`the final answer`;
    default:
      return t`a step of the agent`;
  }
}

function didText(word: string, about: string): string {
  switch (word) {
    case 'deny':
      return t`Stopped ${about}`;
    case 'ask':
    case 'defer':
      return t`Asked about ${about}`;
    case 'change':
      return t`Changed ${about}`;
    case 'answer':
      return t`Answered in place of ${about}`;
    case 'add':
      return t`Added text for the agent to ${about}`;
    case 'route':
      return t`Sent a request to another model`;
    case 'again':
      return t`Asked the model for another reply`;
    case 'compact':
      return t`Had the conversation shortened`;
    case 'finish':
      return t`Ended the turn`;
    case 'follow_up':
      return t`Started another turn`;
    case 'note':
      return t`Added a note to the answer`;
    case 'check':
      return t`Checked the answer`;
    case 'revise':
      return t`Revised the answer`;
    default:
      return t`Did something this app does not know to ${about}`;
  }
}

function wouldText(word: string, about: string): string {
  switch (word) {
    case 'deny':
      return t`Would have stopped ${about}`;
    case 'ask':
    case 'defer':
      return t`Would have asked about ${about}`;
    case 'change':
      return t`Would have changed ${about}`;
    case 'answer':
      return t`Would have answered in place of ${about}`;
    case 'add':
      return t`Would have added text for the agent to ${about}`;
    case 'route':
      return t`Would have sent a request to another model`;
    case 'again':
      return t`Would have asked the model for another reply`;
    case 'compact':
      return t`Would have had the conversation shortened`;
    case 'finish':
      return t`Would have ended the turn`;
    case 'follow_up':
      return t`Would have started another turn`;
    case 'note':
      return t`Would have added a note to the answer`;
    case 'check':
      return t`Would have checked the answer`;
    case 'revise':
      return t`Would have revised the answer`;
    default:
      return t`Would have done something this app does not know to ${about}`;
  }
}

/** What a behavior did, or would have done, each as one sentence without its end. */
export function actSentences(act: BehaviorAct): string[] {
  const about = subject(act.point, act.tool_name);
  const did = act.did.map((word) => didText(word, about));
  if (act.mode === 'watch') return act.would.map((word) => wouldText(word, about));
  return did.length ? did : [t`Failed on ${about}`];
}

/** The answer to its question. */
export function actAnswer({ answer }: BehaviorAct): string | undefined {
  if (!answer) return undefined;
  const { action, by, choice } = answer;
  const allowed = action.startsWith('allow');
  if (by && by !== 'user') {
    return allowed ? t`Nobody was asked: it went on.` : t`Nobody was asked: it did not go on.`;
  }
  if (choice) return t`You answered: ${choice}`;
  return allowed ? t`You said yes.` : t`You said no.`;
}

const FAILURES: Record<string, string> = {
  hook_raised: t`Its code failed.`,
  hook_result_invalid: t`What it returned is nothing a behavior can do.`,
  hook_action_unsupported: t`What it wanted cannot be done there.`,
  hook_power_not_declared: t`It wanted to do something it does not say it does.`,
  hook_change_invalid: t`What it changed could not be used.`,
  hook_changes_unsettled: t`It and another behavior kept changing what the other had checked.`,
  hook_change_unsupported: t`This call cannot be changed.`,
  hook_route_unavailable: t`The model it chose is not connected.`,
  hook_timed_out: t`It took too long.`,
  hook_cancelled: t`The turn was stopped while it ran.`,
  hook_worker_unavailable: t`The program it runs in did not start.`,
  hook_crashed: t`Its program ended with an error.`,
  hook_missing_binary: t`Its program is not on the computer.`,
  hook_packages_missing: t`The npm packages it needs could not be installed.`,
  hook_spawn_failed: t`Its program could not be started.`,
  hook_fence_failed: t`Its sandbox could not be set up, so it did not run.`,
  hook_sandbox_denied: t`The sandbox stopped it from reading or writing a file.`,
  hook_env_withheld: t`It needs a variable it is not given.`,
  script_hooks_offline: t`Its script is not running.`,
};

/** Why it did not count. */
export const failureText = (failure: string): string => FAILURES[failure] ?? t`It did not work.`;

/** One value a behavior replaced. */
export interface ChangedValue {
  /** The name of an argument; empty for a text or a result as a whole. */
  name: string;
  field: string;
  before?: string;
  after?: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

const textOf = (value: unknown): string | undefined =>
  value === undefined || value === null
    ? undefined
    : typeof value === 'string'
      ? value
      : JSON.stringify(value, null, 2);

/** What a change replaced and gave: of the arguments of a call, only the ones that differ. */
export function changedValues({ before, after }: BehaviorAct): ChangedValue[] {
  const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  return fields.flatMap((field): ChangedValue[] => {
    const was = before[field];
    const is = after[field];
    if (isRecord(was) && isRecord(is)) {
      const names = [...new Set([...Object.keys(was), ...Object.keys(is)])];
      return names
        .map((name) => ({ field, name, before: textOf(was[name]), after: textOf(is[name]) }))
        .filter((row) => row.before !== row.after);
    }
    return [{ field, name: '', before: textOf(was), after: textOf(is) }];
  });
}

/** What the changed part of an event is, for a person. */
export function fieldText(field: string): string {
  switch (field) {
    case 'arguments':
      return t`What the tool was called with`;
    case 'text':
      return t`The text`;
    case 'result':
      return t`The result`;
    case 'failed':
      return t`Whether it counts as failed`;
    case 'view':
      return t`What the model reads`;
    case 'task':
      return t`The task`;
    case 'tools':
      return t`The tools of the turn`;
    case 'summary':
      return t`The summary`;
    default:
      return field;
  }
}
