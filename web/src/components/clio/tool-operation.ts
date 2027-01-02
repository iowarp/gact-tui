import { vocab } from '@/lib/brand-vocabulary';
import type { ToolInvocation, ToolPresentationBlock } from '@clio/core/v3';
import { asRecord } from './tool-result-shared';
import { formatDuration } from '@clio/view-kit/react/format';
import { getToolActionLabel } from './tool-presentation';
import { TOOL_OPERATIONS, type OperationDefinition } from './tool-operation-contract';
import {
  isGenericSubject,
  isRawCodeSubject,
  isRawHandleId,
  operationAnswer,
  operationInput,
  operationOutput,
  operationStrings,
  operationSubject,
  operationWaitTasks,
  type OperationContext,
  type OperationTask,
} from './tool-operation-data';
import { ph, plural, t as tx } from '@lingui/core/macro';
import { formatList } from '@clio/view-kit/react/locale-format';

export interface ToolOperation {
  action: string;
  subjects: ToolPresentationBlock[];
  qualifier?: string;
  metadata?: string;
  expandable: boolean;
  kind: 'declared' | 'assignments' | 'results' | 'value' | 'message' | 'search' | 'matches';
  tasks?: OperationTask[];
  value?: unknown;
  scope?: ToolPresentationBlock;
  /** The exact query argument the row already shows (`for “…”`). */
  query?: string;
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value : undefined;
}

const SINGULAR: Record<string, string> = {
  files: 'file',
  lines: 'line',
  matches: 'match',
  results: 'result',
  hits: 'hit',
  items: 'item',
  rows: 'row',
  tasks: 'task',
  entries: 'entry',
};

const parseIntCount = (raw: string): number => Number(raw.replace(/,/gu, ''));

/** A single count or range clause localized with plural-safe catalog messages, or undefined if unmatched. */
function countSummaryPart(summary: string): string | undefined {
  const lineRangeOf = summary.match(
    /^Lines?\s+(\d[\d,]*)\s*[–-]\s*(\d[\d,]*)\s+of\s+(\d[\d,]*)$/iu,
  );
  if (lineRangeOf) {
    const start = parseIntCount(lineRangeOf[1]!);
    const end = parseIntCount(lineRangeOf[2]!);
    const total = parseIntCount(lineRangeOf[3]!);
    if (start === end) return tx`Line ${start} of ${total}`;
    const count = Math.max(1, end - start + 1);
    return plural(count, {
      one: `Line ${start}–${end} of ${total}`,
      other: `Lines ${start}–${end} of ${total}`,
    });
  }
  const lineRange = summary.match(/^Lines?\s+(\d[\d,]*)\s*[–-]\s*(\d[\d,]*)$/iu);
  if (lineRange) {
    const start = parseIntCount(lineRange[1]!);
    const end = parseIntCount(lineRange[2]!);
    if (start === end) return tx`Line ${start}`;
    const count = Math.max(1, end - start + 1);
    return plural(count, {
      one: `Line ${start}–${end}`,
      other: `Lines ${start}–${end}`,
    });
  }
  const singleLineOf = summary.match(/^Line\s+(\d[\d,]*)\s+of\s+(\d[\d,]*)$/iu);
  if (singleLineOf) {
    const start = parseIntCount(singleLineOf[1]!);
    const total = parseIntCount(singleLineOf[2]!);
    return tx`Line ${start} of ${total}`;
  }
  if (/^Empty file$/iu.test(summary)) return tx`Empty file`;
  if (/^Empty directory$/iu.test(summary)) return tx`Empty directory`;
  if (/^Empty$/iu.test(summary)) return tx`Empty`;
  if (/^No files? match(?:es)?(?:\s+\S.*)?$/iu.test(summary)) return tx`No files match`;
  const filesMatch = summary.match(/^(\d[\d,]*)\s+files?\s+match(?:es)?(?:\s+\S.*)?$/iu);
  if (filesMatch) {
    return plural(parseIntCount(filesMatch[1]!), {
      one: '# file matches',
      other: '# files match',
    });
  }
  if (/^No matching tools$/iu.test(summary)) return tx`No matching tools`;
  if (/^No matching sessions$/iu.test(summary)) return tx`No matching sessions`;
  if (/^No matching passages$/iu.test(summary)) return tx`No matching passages`;
  if (/^No provider results$/iu.test(summary)) return tx`No provider results`;
  if (/^No workspace resources$/iu.test(summary)) return tx`No workspace resources`;
  if (/^No matching lines?$/iu.test(summary)) return tx`No matching lines`;
  if (/^No matches$/iu.test(summary)) return tx`No matches`;
  if (/^No results$/iu.test(summary)) return tx`No results`;
  if (/^No entries$/iu.test(summary)) return tx`No entries`;
  if (/^No items$/iu.test(summary)) return tx`No items`;
  if (/^No rows$/iu.test(summary)) return tx`No rows`;
  if (/^No files$/iu.test(summary)) return tx`No files`;
  if (/^No lines$/iu.test(summary)) return tx`No lines`;
  if (/^No hits$/iu.test(summary)) return tx`No hits`;
  if (/^Nothing in memory$/iu.test(summary)) return tx`Nothing in memory`;
  if (/^No retained context items$/iu.test(summary)) return tx`No retained context items`;
  if (/^No documents$/iu.test(summary)) return tx`No documents`;
  if (/^No pages$/iu.test(summary)) return tx`No pages`;
  if (/^No sections$/iu.test(summary)) return tx`No sections`;
  const resultsFrom = summary.match(/^(\d[\d,]*)\s+results?\s+from\s+(.+)$/iu);
  if (resultsFrom) {
    const source = resultsFrom[2]!.trim();
    return plural(parseIntCount(resultsFrom[1]!), {
      one: `# result from ${source}`,
      other: `# results from ${source}`,
    });
  }
  const worksFrom = summary.match(/^(\d[\d,]*)\s+works?\s+from\s+(.+)$/iu);
  if (worksFrom) {
    const source = worksFrom[2]!.trim();
    return plural(parseIntCount(worksFrom[1]!), {
      one: `# work from ${source}`,
      other: `# works from ${source}`,
    });
  }
  const forecastDays = summary.match(/^(\d[\d,]*)\s+forecast\s+days?$/iu);
  if (forecastDays) {
    return plural(parseIntCount(forecastDays[1]!), {
      one: '# forecast day',
      other: '# forecast days',
    });
  }
  const providerResults = summary.match(/^(\d[\d,]*)\s+provider\s+results?$/iu);
  if (providerResults) {
    return plural(parseIntCount(providerResults[1]!), {
      one: '# provider result',
      other: '# provider results',
    });
  }
  const collected = summary.match(/^(\d[\d,]*)\s+results?\s+collected$/iu);
  if (collected) {
    return plural(parseIntCount(collected[1]!), {
      one: '# result collected',
      other: '# results collected',
    });
  }
  const matchingLines = summary.match(/^(\d[\d,]*)\s+matching\s+lines?$/iu);
  if (matchingLines) {
    return plural(parseIntCount(matchingLines[1]!), {
      one: '# matching line',
      other: '# matching lines',
    });
  }
  const otherVersions = summary.match(/^(\d[\d,]*)\s+other\s+versions?$/iu);
  if (otherVersions) {
    return plural(parseIntCount(otherVersions[1]!), {
      one: '# other version',
      other: '# other versions',
    });
  }
  const citedBy = summary.match(/^(\d[\d,]*)\s+cited\s+by$/iu);
  if (citedBy) {
    return plural(parseIntCount(citedBy[1]!), {
      one: '# cited by',
      other: '# cited by',
    });
  }
  const retainedItems = summary.match(/^(\d[\d,]*)\s+retained\s+items?$/iu);
  if (retainedItems) {
    return plural(parseIntCount(retainedItems[1]!), {
      one: '# retained item',
      other: '# retained items',
    });
  }
  const todosChanged = summary.match(/^(\d[\d,]*)\s+todos?\s+changed$/iu);
  if (todosChanged) {
    return plural(parseIntCount(todosChanged[1]!), {
      one: '# todo changed',
      other: '# todos changed',
    });
  }
  const taskCount = summary.match(/^(\d[\d,]*)\s+tasks?$/iu);
  if (taskCount) {
    return plural(parseIntCount(taskCount[1]!), { one: '# task', other: '# tasks' });
  }
  const counted = summary.match(
    /^(\d[\d,]*)\s+(files?|lines?|match(?:es)?|results?|hits?|items?|rows?|entr(?:y|ies)|documents?|pages?|sections?|versions?|references?)$/iu,
  );
  if (counted) {
    const count = parseIntCount(counted[1]!);
    const noun = counted[2]!.toLowerCase();
    if (noun.startsWith('file')) return plural(count, { one: '# file', other: '# files' });
    if (noun.startsWith('line')) return plural(count, { one: '# line', other: '# lines' });
    if (noun.startsWith('match')) return plural(count, { one: '# match', other: '# matches' });
    if (noun.startsWith('result')) return plural(count, { one: '# result', other: '# results' });
    if (noun.startsWith('hit')) return plural(count, { one: '# hit', other: '# hits' });
    if (noun.startsWith('item')) return plural(count, { one: '# item', other: '# items' });
    if (noun.startsWith('row')) return plural(count, { one: '# row', other: '# rows' });
    if (noun.startsWith('entr')) return plural(count, { one: '# entry', other: '# entries' });
    if (noun.startsWith('document'))
      return plural(count, { one: '# document', other: '# documents' });
    if (noun.startsWith('page')) return plural(count, { one: '# page', other: '# pages' });
    if (noun.startsWith('section')) return plural(count, { one: '# section', other: '# sections' });
    if (noun.startsWith('version')) return plural(count, { one: '# version', other: '# versions' });
    if (noun.startsWith('reference'))
      return plural(count, { one: '# reference', other: '# references' });
  }
  return undefined;
}

/** A producer's count or range recap as row metadata, localized with plural-safe catalog messages. */
function countSummary(summary: string): string {
  const trimmed = summary.trim();
  const whole = countSummaryPart(trimmed);
  if (whole !== undefined) return whole;
  if (trimmed.includes(',')) {
    const parts = trimmed.split(/,\s+/u).filter(Boolean);
    if (parts.length > 1) {
      let matched = false;
      const localized = parts.map((part) => {
        const translated = countSummaryPart(part);
        if (translated !== undefined) {
          matched = true;
          return translated;
        }
        return part;
      });
      if (matched) return formatList(localized);
    }
  }
  return (
    summary
      // "7 files match **/contract.yaml": the pattern is the call's argument, the count its result.
      .replace(/^((?:\d[\d,]*|No) files? match(?:es)?) \S.*$/u, '$1')
      .replace(
        /^1 (files|lines|matches|results|hits|items|rows|tasks|entries)\b( match\b)?/u,
        (_, noun: string, verb?: string) => `1 ${SINGULAR[noun]}${verb ? ' matches' : ''}`,
      )
  );
}

/** A wait receipt's counts as row metadata: "2 returned, 1 running, 1 queued". */
function receiptMetadata(counts: {
  returned: number;
  running?: number;
  queued?: number;
  waiting?: number;
  paused?: number;
  failed?: number;
  attention?: number;
  unavailable?: number;
}): string {
  const { returned, running, queued, waiting, paused, failed, attention, unavailable } = counts;
  const hasOther = Boolean(
    running || queued || waiting || paused || failed || attention || unavailable,
  );
  return formatList(
    [
      returned > 0 || !hasOther ? plural(returned, { one: '# returned', other: '# returned' }) : '',
      running ? plural(running, { one: '# running', other: '# running' }) : '',
      queued ? plural(queued, { one: '# queued', other: '# queued' }) : '',
      waiting ? plural(waiting, { one: '# waiting for input', other: '# waiting for input' }) : '',
      paused ? plural(paused, { one: '# paused', other: '# paused' }) : '',
      failed ? plural(failed, { one: '# unsuccessful', other: '# unsuccessful' }) : '',
      attention ? plural(attention, { one: '# needs attention', other: '# need attention' }) : '',
      unavailable ? plural(unavailable, { one: '# unavailable', other: '# unavailable' }) : '',
    ].filter(Boolean),
  );
}

const CODE_SUBJECT_KEYS = new Set(['command', 'cmd', 'code', 'script']);
const PATH_SUBJECT_KEYS = new Set(['path', 'file_path', 'file', 'filename', 'directory', 'dir']);
const PATH_KEY_SUFFIX = /(?:_path|_file|_filename|_dir|_directory|filepath|dirpath)$/iu;
const BOILERPLATE_CODE_LINE =
  /^(?:#!|set\s+[-+][a-zA-Z]|shopt\s+|import\s+|from\s+\S+\s+import\b|using\s+|package\s+|#include\b|require\s*\(|(?:#|\/\/)\s*[-=*_~#/]*$)/u;

function isPathSubjectKey(key: string): boolean {
  return PATH_SUBJECT_KEYS.has(key) || PATH_KEY_SUFFIX.test(key);
}

function looksLikeFilePath(value: string): boolean {
  const trimmed = value.trim();
  return (
    /^[a-zA-Z]:[\\/]/u.test(trimmed) ||
    /^\\\\[^\\]+\\/u.test(trimmed) ||
    /^\/[^/\s]+\/[^/\s]+/u.test(trimmed)
  );
}

function basenameOfPath(value: string): string {
  const cleaned = value.trim().replace(/[\\/]+$/u, '');
  return cleaned.split(/[\\/]/u).at(-1) || value.trim();
}

/**
 * Pick the first line of a script or shell command that says what it does:
 * skips blank lines, shebangs, shell option boilerplate, and import statements.
 */
export function meaningfulCodeLine(source: string): string | undefined {
  const lines = source
    .replace(/\r\n?/gu, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  if (!lines.length) return undefined;
  const meaningful = lines.find((line) => !BOILERPLATE_CODE_LINE.test(line)) ?? lines[0]!;
  const cleaned = meaningful.replace(/^(?:#|\/\/)\s+/u, '').trim() || meaningful;
  return cleaned.length > 100 ? `${cleaned.slice(0, 99)}…` : cleaned;
}

function formatSubjectValue(key: string, value: string): string {
  if (CODE_SUBJECT_KEYS.has(key)) return meaningfulCodeLine(value) ?? value.slice(0, 100);
  if (isPathSubjectKey(key) || looksLikeFilePath(value)) return basenameOfPath(value);
  const firstLine = value.trim().split('\n')[0]!.trim();
  return firstLine.length > 100 ? `${firstLine.slice(0, 99)}…` : firstLine;
}

function collapseGenericTaskSubjects(subjects: ToolPresentationBlock[]): ToolPresentationBlock[] {
  if (subjects.length <= 1) return subjects;
  const genericFallback = tx`Background task`;
  if (!subjects.every((s) => (s.label || s.text) === genericFallback)) return subjects;
  return [
    {
      id: 'operation-tasks',
      type: 'text',
      label: plural(subjects.length, {
        one: '# background task',
        other: '# background tasks',
      }),
    },
  ];
}

function subjectFromInput(
  definition: OperationDefinition,
  input: Record<string, unknown>,
  context: OperationContext,
  declared?: ToolPresentationBlock,
): ToolPresentationBlock[] {
  if (declared && !isGenericSubject(declared.label) && declared.id !== 'wait-targets')
    return [declared];
  for (const key of definition.subjects ?? []) {
    const values = operationStrings(input[key]);
    if (!values.length) continue;
    const isTaskHandle =
      definition.family === 'task' ||
      definition.family === 'wait' ||
      (['handle', 'tasks', 'target'].includes(key) && definition.family === 'ack');
    const mapped = values.map((value) =>
      isTaskHandle
        ? operationSubject(value, context, declared)
        : {
            id: `operation-${key}`,
            type: 'text' as const,
            text: value,
            label: formatSubjectValue(key, value),
          },
    );
    return isTaskHandle ? collapseGenericTaskSubjects(mapped) : mapped;
  }
  return declared && !isGenericSubject(declared.label) && declared.id !== 'wait-targets'
    ? [declared]
    : [];
}

function assignments(
  tool: ToolInvocation,
  input: Record<string, unknown>,
  context: OperationContext,
): OperationTask[] {
  const output = asRecord(operationOutput(tool));
  const inputs = Array.isArray(input.spawns) ? input.spawns : [input];
  const outputs = Array.isArray(output?.tasks)
    ? output.tasks
    : Array.isArray(output?.results)
      ? output.results
      : [output];
  return inputs.flatMap((value, index) => {
    const args = asRecord(value);
    if (!args) return [];
    const receipt = asRecord(outputs[index]);
    const realHandle = text(receipt?.handle) || text(receipt?.task_id) || text(receipt?.session_id);
    const handle = realHandle || `assignment-${index}`;
    const sessionId = text(receipt?.session_id);
    const block = tool.presentation?.blocks.find(
      (b) => b.target === 'session' && (!sessionId || b.uri === sessionId),
    );
    const child =
      context.subagents?.[handle] ??
      Object.values(context.subagents ?? {}).find((row) => row.child_session_id === sessionId);
    const model = asRecord(receipt?.model);
    const ran = asRecord(model?.ran);
    const launchStatus =
      text(receipt?.status) || (receipt?.accepted === true ? 'accepted' : undefined);
    return [
      {
        key: handle,
        subject: operationSubject(handle, context, block, text(args.name) || child?.title),
        assignment:
          text(args.task) ||
          text(args.prompt) ||
          text(args.instruction) ||
          text(args.message) ||
          text(args.goal) ||
          text(args.objective) ||
          text(args.description) ||
          text(receipt?.assignment),
        handle: realHandle,
        status: launchStatus,
        agent: text(args.agent) || child?.agent_id,
        model: text(ran?.model_id) || child?.model_choice?.ran.model_id || text(args.model),
        error: text(receipt?.error),
      },
    ];
  });
}

function declaredResults(tool: ToolInvocation, context: OperationContext): OperationTask[] {
  const blocks = tool.presentation?.blocks ?? [];
  const subagents = context.subagents ?? {};
  const findChild = (handle: string, sessionId?: string) =>
    subagents[handle] ??
    Object.values(subagents).find(
      (row) =>
        row.child_session_id === handle ||
        (sessionId !== undefined && row.child_session_id === sessionId),
    );
  const fromBlocks = blocks
    .filter(
      (block) =>
        block.result_kind === 'completion' ||
        (block.id.startsWith('wait-task-') && Boolean(block.text?.trim() || block.content_ref)) ||
        (block.severity === 'error' && block.id.startsWith('wait-')),
    )
    .map((block) => {
      const handle = block.uri || block.label?.split(': ')[0] || block.id;
      const child = findChild(handle);
      return {
        key: block.id,
        subject: operationSubject(
          handle,
          context,
          block,
          block.title !== handle ? block.title : undefined,
        ),
        agent: child?.agent_id || context.taskAgent?.(handle),
        model: block.model || child?.model_choice?.ran.model_id,
        status: block.status,
        blocks: [block],
      };
    });
  if (fromBlocks.length > 0) return fromBlocks;
  const output = asRecord(operationOutput(tool));
  const outcomes = Array.isArray(output?.outcomes) ? output.outcomes : [];
  return outcomes.flatMap((entry, index): OperationTask[] => {
    const item = asRecord(entry);
    if (!item) return [];
    const handle = text(item.handle) || text(item.task_id) || `wait-outcome-${index}`;
    const child = findChild(handle, text(item.session_id));
    const resObj = asRecord(item.result);
    const body =
      text(resObj?.answer) ||
      text(resObj?.output) ||
      text(resObj?.summary) ||
      text(resObj?.text) ||
      text(item.result);
    const error = text(item.error) || text(asRecord(resObj?.error_info)?.message);
    if (!body && !error) return [];
    const resultBlocks: ToolPresentationBlock[] = body
      ? [{ id: `wait-outcome-${index}`, type: 'markdown', text: body }]
      : [];
    const modelObj = asRecord(item.model);
    const ranModel = asRecord(modelObj?.ran);
    return [
      {
        key: handle,
        subject: operationSubject(handle, context),
        agent:
          text(item.agent) || text(item.agent_id) || child?.agent_id || context.taskAgent?.(handle),
        model: text(ranModel?.model_id) || text(item.model) || child?.model_choice?.ran.model_id,
        status: text(item.status),
        error,
        blocks: resultBlocks.length > 0 ? resultBlocks : undefined,
      },
    ];
  });
}

/** Read complete native task records whose semantic fields are already individually declared. */
function declaredTaskMatches(tool: ToolInvocation, context: OperationContext): OperationTask[] {
  const blocks = tool.presentation?.blocks ?? [];
  return blocks
    .filter((block) => /^task-\d+-identity$/u.test(block.id) && block.target === 'session')
    .map((subject) => {
      const prefix = subject.id.slice(0, -'identity'.length);
      const assignment = blocks.find((block) => block.id === `${prefix}assignment`);
      let body = assignment?.text;
      if (
        body &&
        !assignment?.content_ref &&
        body.startsWith('Input:\n```json\n') &&
        body.endsWith('\n```')
      ) {
        try {
          const input = asRecord(JSON.parse(body.slice('Input:\n```json\n'.length, -4)) as unknown);
          body = text(input?.task) || text(input?.question);
        } catch {
          body = undefined;
        }
      }
      return {
        key: subject.id,
        subject: operationSubject(subject.uri || subject.id, context, subject),
        assignment: body,
        blocks: assignment?.content_ref ? [assignment] : undefined,
      };
    });
}

/**
 * A call that did not succeed and recorded no result (failed, stopped, interrupted or with an
 * unrecorded outcome): its error or outcome is what it returned, not a literal null. An
 * output that is only an error envelope restates that error; its codes stay in Technical details.
 */
function endedWithoutOutput(tool: ToolInvocation, output: unknown): boolean {
  const record = asRecord(output);
  // A submission receipt is not the result the accepted, still-running work will produce.
  if (record?.accepted === true && record.status === 'running') return true;
  if (tool.state === 'succeeded') return false;
  return (
    output === null ||
    Boolean(record && Object.keys(record).join() === 'error' && tool.error?.trim())
  );
}

/** One argument as the row reads it: its first line, short; a list as its first value and "+N". */
function argumentText(value: unknown): string | undefined {
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  if (typeof value === 'string') {
    const line = value.trim().split('\n')[0]!.trim();
    if (!line) return undefined;
    return line.length > 60 ? `${line.slice(0, 59)}…` : line;
  }
  if (Array.isArray(value)) {
    const scalars = value.filter((item) => ['string', 'number', 'boolean'].includes(typeof item));
    if (!scalars.length || scalars.length !== value.length) return undefined;
    const first = argumentText(scalars[0]);
    return first && scalars.length > 1 ? `${first} +${scalars.length - 1}` : first;
  }
  return undefined;
}

/** How long or whether to wait on the call, or formatting/language metadata that doesn't name the call. */
const CALL_CONTROL_ARGUMENT =
  /^(?:wait|wait_s|wait_seconds|wait_ms|timeout|timeout_s|timeout_seconds|timeout_ms|poll|poll_s|poll_interval|poll_interval_s|block|blocking|language|lang|encoding|format|pvserver|server_url|rpc_url|ws_url|host|port|bind|listen|address|addr)$/iu;

/** Loopback host/port strings are internal transport plumbing, never a user-facing argument. */
const LOOPBACK_ENDPOINT =
  /^(?:(?:https?|wss?):\/\/)?(?:127\.0\.0\.1|localhost|\[?::1\]?|0\.0\.0\.0)(?::\d+)?(?:\/.*)?$/iu;

/** Priority-ordered keys that directly identify what an undeclared tool call is acting on. */
const IDENTIFYING_ARGUMENT_KEYS = [
  'description',
  'purpose',
  'title',
  'label',
  'scene',
  'view',
  'path',
  'file_path',
  'file',
  'filename',
  'directory',
  'dir',
  'url',
  'uri',
  'endpoint',
  'query',
  'pattern',
  'search',
  'q',
  'command',
  'cmd',
  'code',
  'script',
  'name',
  'id',
  'target',
  'resource_id',
  'handle',
  'skill_id',
  'flow',
  'workflow',
  'prompt',
  'message',
] as const;

/**
 * An undeclared (MCP or plugin) call's target: prefers the single key argument that
 * identifies the call (description, path, url, query, meaningful code line, name, etc.)
 * without noisy `key=` prefixes; falls back to human values with full text on hover.
 * Internal opaque handles (`op_...`, `job_...`, etc.) are resolved to a human name
 * when possible and omitted otherwise so raw IDs never appear in row arguments.
 */
export function argumentSubjects(
  input: Record<string, unknown>,
  context: OperationContext = {},
  output?: unknown,
): ToolPresentationBlock[] {
  const resolveRawHandle = (key: string, raw: string): ToolPresentationBlock | undefined => {
    const resolved =
      context.taskName?.(raw) ||
      context.subagents?.[raw]?.title ||
      Object.values(context.subagents ?? {}).find(
        (row) => row.id === raw || row.child_session_id === raw,
      )?.title;
    if (resolved) {
      return { id: `operation-${key}`, type: 'text' as const, text: resolved, label: resolved };
    }
    const out = asRecord(output);
    const fromOutput = text(out?.name) || text(out?.label) || text(out?.title) || text(out?.site);
    if (fromOutput && !isRawHandleId(fromOutput)) {
      return {
        id: `operation-${key}`,
        type: 'text' as const,
        text: fromOutput,
        label: formatSubjectValue(key, fromOutput),
      };
    }
    return undefined;
  };
  for (const key of IDENTIFYING_ARGUMENT_KEYS) {
    const raw = input[key];
    if (typeof raw === 'string' && raw.trim()) {
      const trimmed = raw.trim();
      if (LOOPBACK_ENDPOINT.test(trimmed)) continue;
      if (isRawHandleId(trimmed)) {
        const resolved = resolveRawHandle(key, trimmed);
        if (resolved) return [resolved];
        continue;
      }
      return [
        {
          id: `operation-${key}`,
          type: 'text' as const,
          text: raw,
          label: formatSubjectValue(key, raw),
        },
      ];
    }
  }
  for (const [key, raw] of Object.entries(input)) {
    if (key.startsWith('_') || CALL_CONTROL_ARGUMENT.test(key)) continue;
    if (
      typeof raw === 'string' &&
      raw.trim() &&
      (isPathSubjectKey(key) || looksLikeFilePath(raw))
    ) {
      return [
        {
          id: `operation-${key}`,
          type: 'text' as const,
          text: raw,
          label: basenameOfPath(raw),
        },
      ];
    }
  }
  return Object.entries(input)
    .filter(([key]) => !key.startsWith('_') && !CALL_CONTROL_ARGUMENT.test(key))
    .flatMap(([key, value]) => {
      if (typeof value === 'boolean') return [];
      const raw = typeof value === 'string' ? value.trim() : undefined;
      if (raw && LOOPBACK_ENDPOINT.test(raw)) return [];
      if (raw && isRawHandleId(raw)) {
        const resolved = resolveRawHandle(key, raw);
        return resolved ? [resolved] : [];
      }
      const shown = raw ? formatSubjectValue(key, raw) : argumentText(value);
      if (shown && (isRawHandleId(shown) || LOOPBACK_ENDPOINT.test(shown))) return [];
      return shown
        ? [{ id: `argument-${key}`, type: 'text' as const, text: raw ?? shown, label: shown }]
        : [];
    })
    .slice(0, 2);
}

/** A read-only semantic projection shared by transcript and Evidence. No fetches or cached indexes. */
export function toolOperation(tool: ToolInvocation, context: OperationContext = {}): ToolOperation {
  const definition = TOOL_OPERATIONS[tool.name];
  const input = operationInput(tool);
  const output = operationOutput(tool);
  const result = asRecord(output);
  const rawDeclared =
    tool.presentation?.blocks.find(
      (b) => b.id === tool.presentation?.subject && ['link', 'text'].includes(b.type),
    ) ?? tool.presentation?.blocks.find((b) => b.type === 'link' && b.target === 'session');
  // For run_python / run_code without a human label, the backend fills `target` with a raw
  // line of the script; the row then shows what the script did (its inner calls recap).
  const declared = isRawCodeSubject(tool.name, input, rawDeclared) ? undefined : rawDeclared;
  const blocks = tool.presentation?.blocks.filter((b) => b.id !== rawDeclared?.id) ?? [];
  const meaningful = blocks.some(
    (b) =>
      b.content_ref ||
      b.text ||
      b.detail ||
      ['media', 'workspace_file', 'check', 'terminal', 'item', 'link'].includes(b.type),
  );
  const presentedAction = getToolActionLabel(tool);
  const operation: ToolOperation = {
    action: definition
      ? (definition.presentedAction || tool.name === 'prepare_document') && presentedAction !== tool.name
        ? presentedAction
        : definition.action
      : presentedAction,
    subjects: definition
      ? subjectFromInput(definition, input, context, declared)
      : declared && !isGenericSubject(declared.label)
        ? [declared]
        : [],
    // Every running or finished tool row expands to show what was called and what came back.
    expandable: true,
    kind: 'declared',
  };
  if (
    !operation.subjects.length &&
    ['fs_read_file', 'fs_write_file', 'fs_edit_file'].includes(tool.name) &&
    text(result?.path)
  )
    operation.subjects = [{ id: 'result-path', type: 'text', label: String(result?.path) }];
  if (!definition) {
    if (!operation.subjects.length) operation.subjects = argumentSubjects(input, context, output);
    const summary = tool.presentation?.summary?.trim();
    if (summary && /^(?:\d|No\b|Nothing\b|Lines?\b|Empty\b)/iu.test(summary))
      operation.metadata = countSummary(summary);
    // An offer that was refused is a typed result, not a success the row can leave unsaid.
    if (tool.name === 'offer_plugin' && !operation.metadata) {
      const refusal = text(result?.refusal);
      if (refusal === 'connector_not_available_on_this_computer')
        operation.metadata = tx`Not available on this computer`;
      else if (refusal === 'unattended_no_person') operation.metadata = tx`No person to ask`;
    }
    if (!meaningful && output !== undefined && !endedWithoutOutput(tool, output)) {
      operation.kind = 'value';
      operation.value = output;
    }
    return operation;
  }
  if (
    definition.instruction &&
    text(input[definition.instruction]) &&
    tool.state === 'succeeded' &&
    !tool.error &&
    !tool.presentation?.blocks.some((b) => b.severity === 'error') &&
    !blocks.some((b) => ['diff', 'markdown', 'code'].includes(b.type) || b.content_ref)
  ) {
    operation.kind = 'message';
    operation.value = input[definition.instruction];
    operation.expandable = true;
    if (!operation.subjects.length) {
      const first = String(input[definition.instruction])
        .split('\n')[0]!
        .replace(/^#+\s*/u, '')
        .split(/(?<=[.!?])\s/u)[0]!;
      operation.subjects = [
        {
          id: 'operation-instruction',
          type: 'text',
          label: first.length > 100 ? `${first.slice(0, 100)}…` : first,
        },
      ];
    }
  }
  // A background launch was accepted, not finished: the row says where it runs.
  if (input.background === true && tool.state === 'succeeded')
    operation.metadata = tx`in the background`;
  if (tool.name === 'look_at_view' && result?.in_background === true)
    operation.qualifier = result.not_drawn_on_screen
      ? tx`in ${ph({ product: vocab.product })}’s own browser`
      : tx`in the background`;
  if (tool.name === 'prepare_document') {
    if (input.action === 'recalculate') operation.action = tx`Recalculate`;
    else if (input.action !== 'render')
      operation.action = tx({ message: 'Inspect', context: 'verb: tool action' });
    // The part of a workbook is part of what the call is about.
    operation.qualifier =
      [input.sheet, input.cell_range].filter((part) => text(part)).join(' ') || undefined;
  }
  if (tool.name === 'show_in_workbench' && tool.state === 'succeeded') {
    operation.action = tx`Opened`;
    operation.qualifier = tx({
      message: 'for you',
      context: 'the agent opened something for the person',
    });
  }
  if (typeof input.interval_s === 'number' && input.interval_s > 0)
    operation.metadata = tx`every ${ph({ interval: formatDuration(input.interval_s * 1000) })}`;
  if (typeof input.delay_seconds === 'number' && input.delay_seconds > 0)
    operation.metadata = tx`in ${ph({ delay: formatDuration(input.delay_seconds * 1000) })}`;
  if (typeof input.run_at === 'string') {
    const date = new Date(input.run_at);
    if (!Number.isNaN(date.getTime())) {
      try {
        operation.metadata = new Intl.DateTimeFormat(undefined, {
          dateStyle: 'medium',
          timeStyle: 'short',
          ...(typeof input.timezone === 'string' ? { timeZone: input.timezone } : {}),
        }).format(date);
      } catch {
        operation.metadata = input.run_at;
      }
    }
  }
  if (definition.query && text(input[definition.query])) {
    operation.query = String(input[definition.query]);
    const query = operation.query;
    operation.qualifier = tx`for “${query}”`;
    // A producer that names the query as its subject is already said by `for “…”`.
    operation.subjects = operation.subjects.filter(
      (subject) =>
        !(subject.type === 'text' && (subject.text ?? subject.label) === operation.query),
    );
  }
  if (definition.family === 'search') {
    const rows = result?.matches ?? result?.results ?? result?.tasks ?? result?.hits;
    const count =
      typeof result?.count === 'number'
        ? result.count
        : Array.isArray(rows)
          ? rows.length
          : undefined;
    // A producer that links each match itself also counts them in its own words
    // ("8 results from Keenable"), which say more than a bare match count.
    const linkedMatches = blocks.some((b) => b.type === 'link');
    const producerCount = /^\d/u.test(tool.presentation?.summary?.trim() ?? '');
    if (count !== undefined && !(linkedMatches && producerCount))
      operation.metadata = plural(count, { one: '# match', other: '# matches' });
    const filters = [text(input.scope), text(input.status)].filter(Boolean);
    if (filters.length)
      operation.qualifier = [operation.qualifier, `(${filters.join(', ')})`]
        .filter(Boolean)
        .join(' ');
    // A producer that links each match itself (file hits that open at their line, with
    // numbered context) keeps its view; the shared search reader covers the rest.
    if (Array.isArray(rows) && rows.length && declared?.target !== 'resource' && !linkedMatches) {
      operation.kind = 'search';
      operation.value = rows;
    }
    if (!rows) {
      const matches = declaredTaskMatches(tool, context);
      if (matches.length) {
        operation.kind = 'matches';
        operation.tasks = matches;
        operation.subjects = [];
        operation.metadata = plural(matches.length, { one: '# match', other: '# matches' });
      }
    }
  }
  // A spawn that waited for its batch (spawn_agents_parallel wait=true) returns a wait's
  // receipt: its children's reports are read as returned results, one tab each.
  const batchWait =
    definition.family === 'assignment' && input.wait === true
      ? operationWaitTasks(tool, context)
      : undefined;
  if (batchWait?.tasks.length) {
    operation.kind = 'results';
    operation.tasks = batchWait.tasks;
    operation.expandable = true;
    operation.subjects = [];
    operation.metadata = receiptMetadata({
      returned: batchWait.tasks.length - batchWait.unavailable,
      running: batchWait.running,
      queued: batchWait.queued,
      waiting: batchWait.waiting,
      paused: batchWait.paused,
      failed: batchWait.failed,
    });
  } else if (definition.family === 'assignment') {
    const tasks = assignments(tool, input, context);
    operation.tasks = tasks;
    operation.kind = 'assignments';
    operation.expandable = true;
    if (tasks.length === 1) operation.subjects = [tasks[0].subject];
    else {
      operation.subjects = [];
      operation.metadata = plural(tasks.length, { one: '# assignment', other: '# assignments' });
    }
  }
  if (definition.family === 'wait') {
    if (input.timeout_s === 0) operation.action = tx`Check`;
    // The producer's English "Waiting for your answer"; its "Waiting for tasks" keeps "Wait for".
    else if (tool.state === 'running' && tool.presentation?.summary === 'Waiting for your answer')
      operation.action = tx`Waiting for your answer`;
    const receipt = operationWaitTasks(tool, context);
    const tasks = receipt?.tasks.length ? receipt.tasks : declaredResults(tool, context);
    operation.kind = 'results';
    operation.tasks = tasks;
    operation.expandable = true;
    const requested = operationStrings(input.tasks);
    const resolvedSubjects = requested.map(
      (handle) => tasks.find((t) => t.key === handle)?.subject ?? operationSubject(handle, context),
    );
    operation.subjects = collapseGenericTaskSubjects(resolvedSubjects);
    if (receipt)
      operation.metadata = receiptMetadata({
        returned: tasks.length - receipt.unavailable,
        running: receipt.running,
        queued: receipt.queued,
        waiting: receipt.waiting,
        paused: receipt.paused,
        failed: receipt.failed,
        attention: receipt.attention,
        unavailable: receipt.unavailable,
      });
    else if (tasks.length) operation.metadata = receiptMetadata({ returned: tasks.length });
    else if (tool.state === 'running') operation.metadata = tx`Waiting`;
  }
  if (tool.name === 'send_agent_message' && text(input.message)) {
    operation.kind = 'message';
    operation.value = input.message;
    operation.expandable = true;
  }
  if (tool.name === 'get_task_result') {
    if (result?.fragments_require_concatenation === true && typeof input.handle === 'string') {
      operation.kind = 'results';
      operation.tasks = [
        { key: input.handle, subject: operationSubject(input.handle, context), page: result },
      ];
      return operation;
    }
    if (result?.truncated === true) {
      operation.kind = 'message';
      operation.value = tx`The complete result was not retained with this call.`;
      operation.metadata = tx`Partial result`;
      return operation;
    }
    const answer = operationAnswer(output);
    if (
      answer !== undefined &&
      result?.truncated !== true &&
      !Object.hasOwn(asRecord(answer) ?? {}, 'preview')
    ) {
      operation.kind = 'value';
      operation.value = answer;
    }
  }
  if (definition.family === 'value') {
    operation.kind = 'value';
    operation.value = result?.models ?? output;
  }
  if (definition.family === 'memory') {
    const notice = asRecord(result?.memory);
    const fact = asRecord(result?.fact);
    const name = text(notice?.description) || text(result?.description);
    if (!operation.subjects.length && name)
      operation.subjects = [{ id: 'memory-subject', type: 'text', text: name, label: name }];
    const scope =
      text(notice?.scope) || text(fact?.scope) || text(result?.scope) || text(input.scope);
    if (scope)
      operation.scope = {
        id: 'operation-scope',
        type: 'link',
        target: 'memory',
        uri: `scope:${scope === 'account' ? 'user' : scope}`,
        label: scope === 'account' || scope === 'user' ? tx`Personal` : scope,
      };
  }
  // Counts and extents (a read range, an empty file) and refusals are row metadata; other recaps are not.
  if (
    !operation.metadata &&
    /^(?:\d|No\b|Lines?\b|Empty\b|rejected:|unavailable:|denied:)/iu.test(
      tool.presentation?.summary?.trim() ?? '',
    )
  )
    operation.metadata = countSummary(tool.presentation?.summary?.trim() ?? '');
  if (
    !meaningful &&
    operation.kind === 'declared' &&
    definition.family !== 'memory' &&
    output !== undefined &&
    !endedWithoutOutput(tool, output)
  ) {
    operation.kind = 'value';
    operation.value = output;
  }
  return operation;
}
