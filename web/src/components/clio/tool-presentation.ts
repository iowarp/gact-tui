import { flowToolDescriptor } from './flow-tool-presentation';
import { toolResultRecord } from './tool-result-shared';
import { toolDecline } from './tool-declined';
import type { ToolInvocation, ToolPresentationBlock } from '@clio/core/v3';
import { humanizePlanFilename } from '@/lib/dashboard-presentation';
import { formatDuration, stripInlineMarkdown } from '@/lib/format';
import type { ClioStatusValue } from './status';
import { questionToolSummary } from './question-tool-presentation';
import { taskWaitInterruptionDetail } from './task-wait-presentation';
import { TOOL_OPERATIONS } from './tool-operation-contract';
import { permissionOperationLabel } from './permission-operation-labels';
import { humanizeToolName } from '@/lib/tool-names';
import { jobsFromToolOutput } from '@/lib/job-snapshot';
import { t, ph } from '@lingui/core/macro';

export interface ToolPresentation {
  title: string;
  kind: 'analysis-view' | 'tool';
}

/** Labels and summaries are authored by the provider's presentation contract. */
export function getToolPresentation(tool: ToolInvocation): ToolPresentation {
  return {
    title: getToolActionLabel(tool),
    kind: 'tool',
  };
}

export function isA2uiCatalogLookup(tool: ToolInvocation): boolean {
  if (tool.name !== 'load_skill') return false;
  const input = toolInput(tool);
  if (typeof input?.skill_id === 'string' && input.skill_id.startsWith('a2ui-catalog-'))
    return true;
  const subject = tool.presentation?.blocks.find(
    (block) => block.id === tool.presentation?.subject,
  );
  return (subject?.label || subject?.text || '').startsWith('a2ui-catalog-');
}

function toolInput(tool: ToolInvocation): Record<string, unknown> | undefined {
  const input =
    tool.input !== null && typeof tool.input === 'object' && !Array.isArray(tool.input)
      ? (tool.input as Record<string, unknown>)
      : undefined;
  const kwargs = input?.kwargs;
  return kwargs !== null && typeof kwargs === 'object' && !Array.isArray(kwargs)
    ? (kwargs as Record<string, unknown>)
    : input;
}

const TASK_OPERATIONS: Record<string, string> = {
  run_flow: t`Start flow`,
  run_workflow: t`Start workflow`,
  spawn_agent_task: t`Delegate`,
  wait_tasks: t`Wait for`,
  observe_tasks: t`Check task status`,
  task_result: t`Read task result`,
  get_task_result: t`Read task result`,
  query_tasks: t`Find tasks`,
  restart_agent: t`Restart agent`,
  pause_agent: t`Pause agent`,
  resume_agent: t`Resume agent`,
  list_tasks: t`List tasks`,
  cancel_tasks: t`Cancel tasks`,
};

/** offer_plugin's row actions (clio-agent OL-D11), named in the interface language. */
const OFFER_ACTIONS: Record<string, string> = {
  'Search plugins': t`Search plugins`,
  'Plugins in': t`Plugins in`,
  Offer: t({ message: 'Offer', context: 'verb: tool action' }),
  List: t({ message: 'List', context: 'verb: tool action' }),
};

/** A sentence ("Describe relay, a site, or an operation") describes a tool; it does not name a call. */
export function readsAsDescription(text: string): boolean {
  const value = text.trim();
  return /[,;:.!?]/u.test(value) || value.split(/\s+/u).length > 4;
}

/**
 * Localized titles for CLIO's own built-in tools. Third-party MCP tools are not
 * listed here so their server-declared titles reach the person untouched.
 */
export function localizedBuiltinToolTitle(
  toolName: string,
  declaredTitle?: string,
): string | undefined {
  const name = toolName.toLowerCase();
  if (name === 'run_python' || name === 'run_code') return t`Run Python`;
  if (name === 'shell_bash') {
    const declared = declaredTitle?.trim();
    if (declared === 'Run PowerShell') return t`Run PowerShell`;
    if (declared === 'Run Bash') return t`Run Bash`;
    if (declared === 'Run Command Prompt') return t`Run Command Prompt`;
    if (declared === 'Run Shell' || declared === 'Run shell') return t`Run Shell`;
    return undefined;
  }
  const builtins: Record<string, string> = {
    fs_read_file: t`Read file`,
    fs_write_file: t`Write file`,
    fs_edit_file: t`Edit file`,
    fs_list_directory: t`List directory`,
    fs_search_text: t`Search files`,
    fs_glob: t`Find files`,
    fs_git_commit: t`Commit changes`,
    web_search: t`Search web`,
    web_fetch: t`Fetch page`,
    create_memory: t({ message: 'Remember', context: 'verb: tool action' }),
    update_memory: t({ message: 'Correct', context: 'verb: tool action' }),
    forget_memory: t({ message: 'Forget', context: 'verb: tool action' }),
    memory_search: t`Search memory`,
    memory_read: t`Read memory`,
    create_artifact: t`Create artifact`,
    literature_search: t`Search the literature`,
    literature_lookup: t`Look up a paper`,
    latex_build: t`Build LaTeX paper`,
    latex_outline: t`Outline LaTeX paper`,
    create_a2ui_surface: t`Generate widget`,
    update_a2ui_components: t`Update widget`,
    update_a2ui_data_model: t`Update widget`,
    delete_a2ui_surface: t`Delete widget`,
    inspect_a2ui_surface: t`Inspect widget`,
    get_weather_forecast: t`Weather forecast`,
    show_in_workbench: t`Show in workbench`,
  };
  return builtins[name];
}

/** Keep protocol identifiers in details and use each tool's declared title with a humanized fallback. */
export function getToolActionLabel(tool: ToolInvocation): string {
  if (tool.name === 'ask_user')
    return tool.presentation?.action === 'Answered'
      ? t`Answered`
      : t({ message: 'Ask', context: 'verb: tool action' });
  if (TASK_OPERATIONS[tool.name]) return TASK_OPERATIONS[tool.name]!;
  const offer = tool.name === 'offer_plugin' ? tool.presentation?.action : undefined;
  if (offer && OFFER_ACTIONS[offer]) return OFFER_ACTIONS[offer]!;
  if (isA2uiCatalogLookup(tool)) return t`Inspect widget catalog`;
  // A coding engine's call is named by its ACP kind; the engine's own title is its subject.
  if (tool.name.startsWith('acp:')) return permissionOperationLabel(tool.name) ?? tool.name;
  const builtinTitle = localizedBuiltinToolTitle(tool.name, tool.title);
  if (builtinTitle) return builtinTitle;
  const operation =
    TOOL_OPERATIONS[tool.name] ??
    TOOL_OPERATIONS[tool.name.match(/__(relay_[a-z_]+)$/u)?.[1] ?? ''];
  if (operation && (!operation.presentedAction || !tool.presentation?.action?.trim())) {
    return operation.standalone ?? operation.action;
  }

  const title = tool.title?.replace(/\s+/gu, ' ').trim();
  const validTitle = title && title !== tool.name ? title : undefined;
  const declaredTitle = validTitle && !readsAsDescription(validTitle) ? validTitle : undefined;
  const presented = tool.presentation?.action?.trim();
  let action = declaredTitle || presented || validTitle || tool.name;
  // A family presenter must not replace a named operation (Restart agent,
  // Observe tasks, Run flow...) with an unrelated bare verb. For matching
  // verbs, a declared subject can supply the object without repeating it.
  if (declaredTitle && presented && /^\S+$/u.test(presented) && /\s/u.test(declaredTitle)) {
    const titleVerb = declaredTitle.split(/\s/u, 1)[0].toLocaleLowerCase();
    const subject = getToolSubject(tool);
    if (presented.toLocaleLowerCase() !== titleVerb || !(subject?.label || subject?.text))
      action = declaredTitle;
  }
  if (tool.name === 'prepare_execution_runtime' && action === 'Prepare execution runtime')
    return t`Get execution environment`;
  if (tool.name === 'load_skill' && (!action || action === 'Load skill')) return t`Load skill`;
  if (tool.name === 'search_tools') {
    if (action === 'Load tool') return t`Load tool`;
    if (action === 'Load tools') return t`Load tools`;
  }
  if (tool.name === 'relay_run' || tool.name.endsWith('__relay_run')) return t`Run job`;
  if (action === tool.name && /[_-]/u.test(action)) return humanizeToolName(action);
  return action;
}

/** The call a nested call came from, by name: "Run script: Inspect cover". */
export function callerName(parent: ToolInvocation): string {
  const job = jobsFromToolOutput(parent.output)[0];
  const jobLabel = job?.label?.trim();
  const subject = getToolSubject(parent);
  const rawTarget = subject?.label || subject?.text;
  const target =
    jobLabel || (rawTarget && !/^open run$/iu.test(rawTarget.trim()) ? rawTarget : undefined);
  return target ? `${getToolActionLabel(parent)}: ${target}` : getToolActionLabel(parent);
}

/** Name the requested catalog section while preserving exact arguments in details. */
export function getToolSubject(tool: ToolInvocation): ToolPresentationBlock | undefined {
  if (tool.name === 'ask_user') return undefined;
  const declared = tool.presentation?.blocks.find(
    (block) =>
      block.id === tool.presentation?.subject && (block.type === 'link' || block.type === 'text'),
  );
  // Legacy task receipts omitted subject while returning one conversation.
  // Attachment links, such as saved terminal output, remain result content
  // unless the producer explicitly declares them as the operation's subject.
  const identities =
    tool.presentation?.blocks.filter(
      (block) => block.type === 'link' && block.target === 'session',
    ) ?? [];
  let subject = declared ?? (identities.length === 1 ? identities[0] : undefined);
  if (subject && /^(Subagent|Session|Tasks)$/iu.test(subject.label ?? '')) {
    const flow = flowToolDescriptor(tool);
    const assignedName = tool.name === 'spawn_agent_task' ? toolInput(tool)?.name : undefined;
    const label = flow?.label || (typeof assignedName === 'string' ? assignedName.trim() : '');
    if (label) subject = { ...subject, label };
  }
  if (!isA2uiCatalogLookup(tool)) {
    if (!subject) return undefined;
    const cleanSubjectLabel = (raw: string | undefined): string | undefined => {
      if (!raw) return raw;
      const stripped = stripInlineMarkdown(raw);
      return (
        humanizePlanFilename(stripped, tool.name.includes('plan') ? 'plans/' : undefined) ??
        stripped
      );
    };
    if (subject.type === 'text') {
      return {
        ...subject,
        text: subject.text ? cleanSubjectLabel(subject.text) : subject.text,
        label: cleanSubjectLabel(subject.label),
      };
    }
    if (subject.type === 'link') {
      return {
        ...subject,
        label: cleanSubjectLabel(subject.label),
      };
    }
    return subject;
  }
  const input = toolInput(tool);
  const paths = [input?.file, ...(Array.isArray(input?.files) ? input.files : [])].filter(
    (path): path is string => typeof path === 'string' && Boolean(path),
  );
  const names = paths.map((path) => {
    const component = path.split('#/components/')[1];
    return component ? component.replaceAll('~1', '/').replaceAll('~0', '~') : t`General`;
  });
  const label = [...new Set(names)].join(', ') || t`General`;
  return { id: subject?.id ?? 'catalog-section', type: 'text', text: label, label };
}

export function getToolSummary(tool: ToolInvocation): string | undefined {
  if (tool.name === 'ask_user') return questionToolSummary(tool);
  const captured = toolResultRecord(tool.output);
  if (['run_flow', 'run_workflow'].includes(tool.name) && captured?.accepted === true)
    return t`Request accepted`;
  if (tool.name === 'restart_agent' && captured?.restart_requested === true)
    return t`Restart requested`;
  const summary = tool.presentation?.summary?.trim();
  if (!summary) return undefined;
  const normalize = (value: string) =>
    value
      .trim()
      .replace(/[.:]+$/u, '')
      .toLocaleLowerCase();
  const label = normalize(summary);
  // Retained task-family receipts used their category as the outcome. A
  // structured task identity/result supplies the useful facts instead.
  if (
    label === 'tasks' &&
    (tool.presentation?.action === 'Inspect' ||
      tool.presentation?.blocks.some((block) => block.id.startsWith('task-')))
  )
    return undefined;
  const action = normalize(getToolActionLabel(tool));
  const subject = getToolSubject(tool);
  if (
    label === action ||
    label === normalize(subject?.label || subject?.text || '') ||
    action.endsWith(` ${label}`)
  )
    return undefined;
  return summary;
}

/** A result entity owns its name once; field headings and recorded bodies stay distinct. */
export function getToolResultBlocks(
  tool: ToolInvocation,
  subjectId?: string,
): ToolPresentationBlock[] {
  const subject = getToolSubject(tool);
  let entityLabel = subjectId === subject?.id ? subject?.label || subject?.text : undefined;
  return (tool.presentation?.blocks ?? [])
    .filter((block) => block.id !== subjectId)
    .flatMap((block) => {
      if (
        block.type === 'link' &&
        ['session', 'file', 'artifact', 'resource', 'work', 'surface'].includes(block.target ?? '')
      ) {
        entityLabel = block.label || block.text;
        return block;
      }
      // Plain metadata can restate the identity as a label/value pair (for
      // example, "Dataset: climate"). It adds no field beyond that identity.
      if (
        entityLabel &&
        block.type === 'text' &&
        block.label &&
        block.text &&
        !block.content_ref &&
        !block.severity &&
        !block.status &&
        !block.detail &&
        !block.result_kind &&
        `${block.label.trim()}: ${block.text.trim()}` === entityLabel.trim()
      )
        return [];
      return block.label && entityLabel && block.label.trim() === entityLabel.trim()
        ? { ...block, label: undefined }
        : block;
    });
}

/** Move compact file facts into the shared trailing header cluster. */
export function getToolHeaderMetadata(tool: ToolInvocation): string | undefined {
  const subject = getToolSubject(tool);
  const summary = tool.presentation?.summary?.trim() ?? '';
  if (tool.name === 'workspace_resource_search') {
    const input =
      tool.input !== null && typeof tool.input === 'object' && !Array.isArray(tool.input)
        ? (tool.input as Record<string, unknown>)
        : undefined;
    const query = typeof input?.query === 'string' ? input.query.trim() : '';
    if (query) return t`for “${query}”`;
  }
  return subject?.target === 'file' && /^\d[\d,]*\s+bytes?$/iu.test(summary) ? summary : undefined;
}

const DECLARED_TOOL_STATUSES = new Set<ClioStatusValue>([
  'interrupted',
  'succeeded',
  'failed',
  'degraded',
  'cancelled',
  'denied',
]);

/** Semantic outcome declared by the tool result, with transport state as fallback. */
export function getToolStatus(tool: ToolInvocation): ClioStatusValue {
  // Saved presentation metadata cannot establish an unrecorded completion.
  if (tool.state === 'unknown') return 'unknown';
  if (getToolInterruptionDetail(tool)) return 'interrupted';
  // A call the person stopped was stopped, whatever its producer called the error it saw.
  if (tool.state === 'cancelled') return 'cancelled';
  const declared = tool.presentation?.status;
  const status =
    declared && DECLARED_TOOL_STATUSES.has(declared as ClioStatusValue)
      ? (declared as ClioStatusValue)
      : tool.state;
  return status === 'failed' && stoppedDiagnostic(tool) ? 'cancelled' : status;
}

// The service records a call the person stopped as failed; its diagnostic says it was cancelled.
const STOPPED_DIAGNOSTIC =
  /^cancell?ed$|\bwas cancell?ed before approval\b|\bcancell?ed by (?:the )?(?:user|client|person)\b|\bturn cancell?ed\b/iu;

function stoppedDiagnostic(tool: ToolInvocation): boolean {
  return [
    tool.error,
    ...(tool.presentation?.blocks ?? [])
      .filter((block) => block.severity === 'error')
      .map((block) => block.text),
  ].some((text) => Boolean(text?.trim() && STOPPED_DIAGNOSTIC.test(text.trim())));
}

const STOPPED_TEXT = t`Stopped before it finished; no result was returned.`;
// The service's wording when the turn ended before a call's result was recorded.
const UNRECORDED_OUTCOME = /^execution outcome unavailable\b/iu;
const UNRECORDED_TEXT = t`Stopped before its result was recorded. Check any captured output before running it again.`;
// The service's execution-status block for a stopped task (its id may carry a result prefix),
// and its generic wording.
const EXECUTION_STATUS_BLOCK = 'task-execution-status';
const GENERIC_STOPPED = /^(?:execution )?cancell?ed\.?$/iu;

/**
 * Every stopped call reads the same: one Stopped outcome in place of the raw cancellation
 * error, the service's execution status, or its unrecorded-outcome notice. A specific
 * reason the service recorded is kept as that outcome's text.
 */
export function withStoppedOutcome(tool: ToolInvocation): ToolInvocation {
  if (getToolStatus(tool) !== 'cancelled' || toolDecline(tool)) return tool;
  const blocks = tool.presentation?.blocks ?? [];
  if (blocks.some((block) => block.id === 'execution-outcome')) return tool;
  const cancellation = (text?: string) =>
    Boolean(text?.trim() && STOPPED_DIAGNOSTIC.test(text.trim()));
  const replaced = (block: ToolPresentationBlock) =>
    (block.severity === 'error' && cancellation(block.text)) ||
    (block.id.endsWith(EXECUTION_STATUS_BLOCK) && block.severity !== 'error');
  const status = blocks
    .find((block) => block.id.endsWith(EXECUTION_STATUS_BLOCK) && block.severity !== 'error')
    ?.text?.trim();
  const unrecorded = Boolean(tool.error?.trim() && UNRECORDED_OUTCOME.test(tool.error.trim()));
  const text = unrecorded
    ? UNRECORDED_TEXT
    : status && !GENERIC_STOPPED.test(status) && !cancellation(status)
      ? status
      : STOPPED_TEXT;
  // Another declared outcome already says how this call ended.
  const kept = blocks.filter((block) => !replaced(block));
  if (kept.some((block) => block.severity && block.text?.trim())) return tool;
  return {
    ...tool,
    presentation: {
      ...tool.presentation,
      summary: tool.presentation?.summary ?? '',
      status: 'cancelled',
      blocks: [
        ...kept,
        { id: 'execution-outcome', type: 'text', label: t`Stopped`, severity: 'warning', text },
      ],
    },
  };
}

/** The call ended because it was stopped or interrupted, not because it failed. */
export function isToolStopped(tool: ToolInvocation): boolean {
  const status = getToolStatus(tool);
  return status === 'interrupted' || status === 'cancelled';
}

/** Explain an interruption only from authored metadata or a recognized receipt. */
export function getToolInterruptionDetail(tool: ToolInvocation): string | undefined {
  const declared = tool.presentation?.status === 'interrupted';
  if (declared && tool.presentation?.diagnostic?.trim()) return tool.presentation.diagnostic.trim();
  const receipt = taskWaitInterruptionDetail(tool);
  if (receipt) return receipt;
  return declared ? t`Interrupted` : undefined;
}

/** Explain an unsuccessful outcome using recorded diagnostics, never payload-status guesses. */
export function getToolFailureDetail(tool: ToolInvocation): string | undefined {
  const detail = failureDetail(tool);
  // A refusal is not a failure: its row already says Denied and who decided, so a
  // detail that only restates that is not repeated in the opened body.
  if (
    detail &&
    getToolStatus(tool) === 'denied' &&
    /^(?:permission\s+)?denied(?:\s+by\s+(?:you|the\s+user|user))?\.?$/iu.test(detail)
  )
    return undefined;
  return detail;
}

function outputExitCode(tool: ToolInvocation): number | undefined {
  const result = toolResultRecord(tool.output);
  if (!result) return undefined;
  return [result.exit_code, result.exitCode, result.return_code, result.returncode].find(
    (value): value is number => typeof value === 'number',
  );
}

function withNonzeroExitCode(detail: string, exitCode: number | undefined): string {
  if (exitCode === undefined || exitCode === 0) return detail;
  const alreadyMentionsCode = new RegExp(`(?:exit|status|code)[^0-9]*\\b${exitCode}\\b`, 'iu');
  if (alreadyMentionsCode.test(detail)) return detail;
  return t`${detail} (exit code ${ph({ code: exitCode })})`;
}

/** True when a tool call has captured output or rendered result content, even if interrupted. */
export function hasCapturedToolOutput(tool: ToolInvocation): boolean {
  const output = tool.output;
  if (typeof output === 'string' && output.trim().length > 0) return true;
  if (Array.isArray(output) && output.length > 0) return true;
  if (output !== null && typeof output === 'object' && Object.keys(output as object).length > 0)
    return true;
  const blocks = tool.presentation?.blocks ?? [];
  return blocks.some(
    (block) =>
      block.severity !== 'error' &&
      block.id !== 'request' &&
      block.id !== 'permission-decision' &&
      Boolean(
        block.text?.trim() ||
          block.content_ref ||
          block.type === 'terminal' ||
          block.type === 'diff' ||
          block.type === 'workspace_file' ||
          block.type === 'media' ||
          block.type === 'code' ||
          block.type === 'markdown',
      ),
  );
}

function failureDetail(tool: ToolInvocation): string | undefined {
  if (getToolStatus(tool) === 'unknown') {
    const rawError = tool.error?.trim();
    if (rawError && !/^Execution outcome unavailable\b/iu.test(rawError)) {
      return rawError;
    }
    return hasCapturedToolOutput(tool)
      ? t`Interrupted by restart; output was captured.`
      : t`Interrupted by restart; no result.`;
  }
  if (!['failed', 'denied', 'cancelled', 'degraded'].includes(getToolStatus(tool)))
    return undefined;
  // The person's no to what the call asked is an answer, even where a producer refused.
  if (toolDecline(tool)) return undefined;
  // A refusal never ran, so no exit code belongs to its reason.
  const exitCode = getToolStatus(tool) === 'denied' ? undefined : outputExitCode(tool);
  const blocks = tool.presentation?.blocks ?? [];
  const errors = blocks
    .filter((block) => block.severity === 'error')
    .map((block) => block.text?.trim() || block.detail?.trim() || block.label?.trim())
    .filter((text): text is string => Boolean(text));
  if (errors.length) return withNonzeroExitCode([...new Set(errors)].join('\n'), exitCode);
  if (tool.error?.trim()) return withNonzeroExitCode(tool.error.trim(), exitCode);
  if (tool.presentation?.diagnostic?.trim())
    return withNonzeroExitCode(tool.presentation.diagnostic.trim(), exitCode);
  const terminal = blocks.find((block) => block.type === 'terminal');
  if (terminal?.timed_out)
    return [t`Process timed out.`, terminal.text?.trim()].filter(Boolean).join('\n');
  if (terminal?.text?.trim()) return withNonzeroExitCode(terminal.text.trim(), exitCode);
  const terminalExit = terminal?.exit_code ?? exitCode;
  if (terminalExit !== undefined && terminalExit !== null && terminalExit !== 0)
    return t`Exited with status ${ph({ code: terminalExit })}`;
  if (getToolStatus(tool) === 'denied') return tool.presentation?.summary?.trim() || undefined;
  return tool.presentation?.summary?.trim() || t`No failure diagnostic was recorded.`;
}

/** Compact operation label with the same qualifying subject used by the transcript row. */
export function getToolActivityTitle(tool: ToolInvocation): string {
  const action = getToolActionLabel(tool);
  const subject = getToolSubject(tool);
  let label = subject?.label?.trim();
  // A path subject names its last segment; the full path stays in the call's details.
  if (
    label &&
    (TOOL_OPERATIONS[tool.name]?.subjects?.includes('path') ||
      /^(?:[A-Za-z]:[\\/]|[\\/]|~[\\/])/u.test(label))
  )
    label = label.split(/[\\/]/u).filter(Boolean).at(-1) ?? label;
  return label ? `${action} (${label})` : action;
}

/** A humane operation name for a call known only by its tool identifier. */
export function toolOperationLabel(name: string): string {
  if (TASK_OPERATIONS[name]) return TASK_OPERATIONS[name]!;
  if (name.startsWith('acp:')) return permissionOperationLabel(name) ?? name;
  const operation = TOOL_OPERATIONS[name];
  if (!operation) return name;
  if (operation.family === 'wait') return t`Wait for tasks`;
  // "Read result of" or "Run on" need their subject; alone they read as declared.
  return operation.standalone ?? operation.action;
}

export { humanizeToolName } from '@/lib/tool-names';

export function formatToolDuration(durationMs: number): string {
  return formatDuration(durationMs);
}
