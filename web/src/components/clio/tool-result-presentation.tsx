import { useContext } from 'react';
import { MemoryToolResult } from './memory-tool-result';
import { INLINE_MEMORY_TOOLS } from './memory-presentation';
import { CircleAlertIcon, FileIcon } from 'lucide-react';
import type { ToolInvocation, ToolPresentationBlock } from '@clio/core/v3';
import { BoundedResult } from './bounded-result';
import { useTranscriptPreviewLines } from '@/providers/appearance-provider';
import { PresentationLink } from './presentation-link';
import { toolSandboxBoundary, toolWorkspaceRefusal } from './sandbox-boundary';
import { SandboxBoundaryNotice, useSaidByTurn } from './sandbox-boundary-notice';
import { languageForPath } from '@clio/view-kit/react/code-language';
import { cn } from '@clio/view-kit/react/cn';
import {
  BlockBody,
  PagedBlock,
  PresentationItem,
  ProviderRefreshResults,
  SchedulePresentationItem,
} from './tool-result-primitives';
import {
  DefaultBlockPanel,
  MemorySearchResults,
  MemorySessionSummary,
  ResourceConversionResult,
  ResourceFacts,
  ResourceSearchResults,
  ResourceStructureResult,
} from './tool-result-resource-memory';
import { isProvenanceBlock, shellOutputText } from './tool-result-shared';
import { linkedMatchRuns } from './tool-result-linked-matches';
import { ToolOperationSearch } from './tool-operation-search';
import { WorkspaceFilePresentationBlock } from './tool-result-workspace-file';
import { WorkspaceImageStrip } from './workspace-image-thumbnail';
import { ToolTerminalResult } from './tool-terminal-result';
import { TodoList } from './todo-list';
import { SkillToolResult } from './skill-tool-result';
import { belongsToTerminal, savedOutputsAfter } from './tool-result-saved-output-blocks';
import {
  getToolStatus,
  getToolSummary,
  getToolResultBlocks,
  isA2uiCatalogLookup,
} from './tool-presentation';
import { answeredQuestionReading, withQuestionPresentation } from './question-tool-presentation';
import { QuestionAnswerReader } from './question-answer-reader';
import { useQuestionAnswer } from './question-answer-context';
import { PresentationNavigation } from './presentation-navigation';
import { ReportTabs } from './report-tabs';
import { childReports } from '@/lib/child-reports';
import { STRUCTURED_RESULT_BLOCK, structuredResultReading } from './structured-result-reading';
import { declineBlock, isDeclineBlock, toolDecline } from './tool-declined';
import { t } from '@lingui/core/macro';

/** The agent's fixed English block labels, said in the reader's language. */
function blockLabel(label: string): string {
  return label === 'Request failed' ? t`Request failed` : label;
}

/** A picture of the workspace that a result shows. */
function isPicture(block: ToolPresentationBlock | undefined): boolean {
  return block?.type === 'workspace_file' && Boolean(block.media_type?.startsWith('image/'));
}

/** Render only the declared presentation contract. Raw results stay technical. */
export function ToolResultPresentation(props: {
  tool: ToolInvocation;
  subjectId?: string;
  summaryInHeader?: boolean;
  hideCommand?: boolean;
  hydrating?: boolean;
}) {
  // A call that failed at the sandbox says so above its result (#1905).
  const boundary = toolSandboxBoundary(props.tool);
  const refused = toolWorkspaceRefusal(props.tool) !== undefined;
  // It started nothing, and its own text is for the agent: the notice says all of it.
  const said = useSaidByTurn(boundary);
  const notice = boundary && !said ? <SandboxBoundaryNotice boundary={boundary} /> : null;
  if (refused) return notice;
  const body = <ToolResultBody {...props} />;
  if (!notice) return body;
  return (
    <>
      {notice}
      {body}
    </>
  );
}

function ToolResultBody({
  tool: recordedTool,
  subjectId,
  summaryInHeader = false,
  hideCommand = false,
  hydrating = false,
}: {
  tool: ToolInvocation;
  subjectId?: string;
  summaryInHeader?: boolean;
  hideCommand?: boolean;
  hydrating?: boolean;
}) {
  const navigation = useContext(PresentationNavigation);
  const interactions = useQuestionAnswer()?.interactions ?? navigation?.interactions;
  const tool = withQuestionPresentation(recordedTool, interactions);
  const lines = useTranscriptPreviewLines();
  const reading = answeredQuestionReading(recordedTool, interactions);
  if (reading)
    return (
      <div className="ml-7 min-w-0 overflow-hidden rounded-md border" data-slot="tool-human-result">
        <QuestionAnswerReader reading={reading} />
      </div>
    );
  if (INLINE_MEMORY_TOOLS.has(tool.name) && getToolStatus(tool) === 'succeeded')
    return <MemoryToolResult tool={tool} />;
  const subject = tool.presentation?.blocks.find((block) => block.id === subjectId);
  const fileReadTool = ['fs_read_file', 'read_file'].includes(tool.name.toLowerCase());
  const resourceDocument =
    tool.name === 'workspace_resource_read' && subject?.target === 'resource';
  const readStartLine = (() => {
    const input =
      tool.input && typeof tool.input === 'object' && !Array.isArray(tool.input)
        ? (tool.input as Record<string, unknown>)
        : undefined;
    const raw = input?.offset ?? input?.start_line;
    return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 1;
  })();
  const subjectPath =
    subject?.target === 'file'
      ? subject.uri || subject.label || ''
      : subject?.target === 'resource'
        ? subject.label || subject.uri || ''
        : '';
  // The person's no is the call's outcome, in place of a refusal's error or the result's outline.
  const decline = toolDecline(tool);
  const presented = getToolResultBlocks(tool, subjectId);
  const blocks = (
    decline
      ? [declineBlock(decline), ...presented.filter((block) => !isDeclineBlock(block))]
      : presented
  )
    .map((block) => {
      if (block.id === STRUCTURED_RESULT_BLOCK && block.type === 'markdown') {
        const reading = structuredResultReading(tool, block);
        return reading ? { ...block, text: reading } : block;
      }
      if (fileReadTool && !block.severity && ['text', 'markdown', 'code'].includes(block.type)) {
        return {
          ...block,
          type: 'code' as const,
          language: block.language || languageForPath(subjectPath) || 'text',
          start_line: block.start_line ?? readStartLine,
        };
      }
      if (resourceDocument && block.type === 'text')
        return { ...block, type: 'code' as const, language: languageForPath(subjectPath) };
      return block.type === 'code' && !block.language && subjectPath
        ? { ...block, language: languageForPath(subjectPath) }
        : block;
    })
    .filter(
      (block) =>
        !['text', 'markdown'].includes(block.type) || block.text?.trim() || block.content_ref,
    );
  const summary = summaryInHeader ? '' : (getToolSummary(tool) ?? '');
  // The schema itself is useful to the agent, but it overwhelms the human
  // activity lane. The info button on the tool row retains the exact result.
  if (isA2uiCatalogLookup(tool) && getToolStatus(tool) === 'succeeded') return null;
  if (tool.name === 'load_skill' && blocks.some((block) => block.type === 'markdown')) {
    return <SkillToolResult tool={tool} blocks={blocks} lines={lines} />;
  }
  // An explicitly declared file subject owns one document preview, including
  // metadata. Do not give each constituent block another preview-line budget.
  // Provenance blocks are ignored for this decision (see isProvenanceBlock)
  // and rendered after the document instead.
  const contentBlocks = blocks.filter((block) => !isProvenanceBlock(block));
  const provenanceBlocks = blocks.filter(isProvenanceBlock);
  // An outcome (a stop or an error) is not the file's contents.
  const document =
    (subject?.target === 'file' || resourceDocument) &&
    contentBlocks.length > 0 &&
    contentBlocks.every((block) => ['text', 'markdown', 'code', 'diff'].includes(block.type)) &&
    !contentBlocks.some((block) => block.severity === 'error' || block.severity === 'warning');
  if (document) {
    const budget = lines;
    return (
      <div
        className={cn('flex min-w-0 flex-col gap-0.5', !summaryInHeader && 'ml-7')}
        data-slot="tool-human-result"
      >
        {summary ? (
          <p className="whitespace-pre-wrap pr-2 text-sm leading-5 text-muted-foreground [overflow-wrap:anywhere]">
            {summary}
          </p>
        ) : null}
        <div
          className="min-w-0 overflow-hidden rounded-md border border-border bg-background font-mono text-xs leading-5"
          data-slot="tool-result-panel"
          role={contentBlocks.some((block) => block.severity === 'error') ? 'alert' : undefined}
        >
          {contentBlocks.some((block) => block.content_ref) ? (
            <PagedBlock block={contentBlocks[0]} groupedBlocks={contentBlocks} lines={budget} />
          ) : (
            <BoundedResult lines={budget} title={subject.label || t`File contents`}>
              {contentBlocks.map((block) => (
                <BlockBody key={block.id} block={block} text={block.text ?? ''} />
              ))}
            </BoundedResult>
          )}
        </div>
        {provenanceBlocks.map((block) =>
          block.type === 'link' ? (
            <PresentationLink key={block.id} block={block} />
          ) : (
            <DefaultBlockPanel key={block.id} block={block} lines={lines} running={false} />
          ),
        )}
      </div>
    );
  }
  // A wait or a blocking spawn with several returned reports: one tab per child.
  // While children are only pending, the named snapshots list them instead.
  const reports = childReports(blocks);
  if (reports.filter((report) => report.result_kind !== 'snapshot').length >= 2) {
    const rest = blocks.filter((block) => !reports.includes(block));
    return (
      <div className="ml-7 flex min-w-0 flex-col gap-1" data-slot="tool-human-result">
        {summary ? (
          <p className="whitespace-pre-wrap pr-2 text-sm leading-5 text-muted-foreground [overflow-wrap:anywhere]">
            {summary}
          </p>
        ) : null}
        {rest.map((block) => (
          <DefaultBlockPanel key={block.id} block={block} lines={lines} running={false} />
        ))}
        <ReportTabs reports={reports} />
      </div>
    );
  }
  if (tool.name === 'workspace_resource_wait') {
    return (
      <div className="ml-7 min-w-0" data-slot="tool-human-result">
        <ResourceConversionResult blocks={blocks} />
      </div>
    );
  }
  if (tool.name === 'workspace_resource_inspect') {
    return (
      <div className="ml-7 min-w-0" data-slot="tool-human-result">
        <ResourceFacts blocks={blocks} />
      </div>
    );
  }
  if (tool.name === 'workspace_resource_structure') {
    return (
      <div className="ml-7 min-w-0" data-slot="tool-human-result">
        <ResourceStructureResult blocks={blocks} tool={tool} />
      </div>
    );
  }
  const resourceListBlocks =
    contentBlocks.length &&
    contentBlocks.every(
      (block) =>
        block.type === 'link' &&
        ['resource', 'file', 'artifact'].includes(block.target ?? '') &&
        !(block.target === 'artifact' && /^image\//u.test(block.media_type ?? '')) &&
        !block.action_label?.trim() &&
        block.severity !== 'error' &&
        block.severity !== 'warning' &&
        !['failed', 'error'].includes(block.status?.trim().toLowerCase() ?? '') &&
        !block.detail?.trim() &&
        !block.content_ref &&
        !(
          block.label?.trim() &&
          block.text?.trim() &&
          block.text.trim() !== block.label.trim() &&
          block.text.trim() !== (block.uri ?? '').trim()
        ),
    )
      ? contentBlocks
      : [];
  const linkListTitle = resourceListBlocks.every((block) => block.target === 'resource')
    ? t`Workspace resources`
    : t`Files`;
  if (resourceListBlocks.length) {
    return (
      <div className="ml-7 flex min-w-0 flex-col gap-0.5" data-slot="tool-human-result">
        {summary ? (
          <p className="whitespace-pre-wrap pr-2 text-sm leading-5 text-muted-foreground [overflow-wrap:anywhere]">
            {summary}
          </p>
        ) : null}
        <div
          className="min-w-0 overflow-hidden rounded-md border bg-muted/40"
          data-slot="tool-result-panel"
        >
          <BoundedResult lines={3} unit="items" title={linkListTitle} inlineExpansion>
            <ul aria-label={linkListTitle} className="divide-y">
              {resourceListBlocks.map((resource) => (
                <li className="flex min-w-0 items-center gap-2 px-2 py-1.5" key={resource.id}>
                  <FileIcon aria-hidden="true" className="size-3.5 shrink-0 text-primary" />
                  <PresentationLink block={resource} />
                </li>
              ))}
            </ul>
          </BoundedResult>
        </div>
      </div>
    );
  }
  const resourceSearchBlock =
    tool.name === 'workspace_resource_search' && subject?.target === 'resource'
      ? blocks.find((block) => block.type === 'text')
      : undefined;
  if (resourceSearchBlock && subject) {
    return (
      <div className="ml-7 flex min-w-0 flex-col gap-0.5" data-slot="tool-human-result">
        {summary ? (
          <p className="whitespace-pre-wrap pr-2 text-sm leading-5 text-muted-foreground [overflow-wrap:anywhere]">
            {summary}
          </p>
        ) : null}
        <ResourceSearchResults block={resourceSearchBlock} resource={subject} lines={lines} />
      </div>
    );
  }
  if (tool.name === 'session_search') {
    return (
      <div className="ml-7 min-w-0" data-slot="tool-human-result">
        <MemorySearchResults blocks={blocks} summary={summary} />
      </div>
    );
  }
  if (tool.name === 'session_read_summary' && tool.state === 'succeeded') {
    return (
      <div className="ml-7 min-w-0" data-slot="tool-human-result">
        <MemorySessionSummary blocks={blocks} summary={summary} />
      </div>
    );
  }
  const providerRefreshBlocks =
    tool.name === 'refresh_provider_models'
      ? blocks.filter((block) => block.type === 'item' && block.target !== 'work')
      : [];
  if (providerRefreshBlocks.length) {
    return (
      <div className="ml-7 min-w-0" data-slot="tool-human-result">
        <ProviderRefreshResults blocks={providerRefreshBlocks} />
      </div>
    );
  }
  // Found pages and works (a link and its snippet or citation line, repeated) read as one paged list.
  const matchRuns = new Map(linkedMatchRuns(blocks).map((run) => [run.start, run]));
  const inMatchRun = (index: number) =>
    [...matchRuns.values()].some((run) => index > run.start && index < run.end);
  return (
    <div
      className={cn('flex min-w-0 flex-col gap-0.5', !summaryInHeader && 'ml-7')}
      data-slot="tool-human-result"
    >
      {summary ? (
        <p className="whitespace-pre-wrap pr-2 text-sm leading-5 text-muted-foreground [overflow-wrap:anywhere]">
          {summary}
        </p>
      ) : null}
      {blocks.map((block, index) => {
        const collectedChildOutput =
          (tool.name === 'get_task_result' || tool.presentation?.action === 'Collect') &&
          block.type === 'markdown';
        const budget = collectedChildOutput ? Math.min(lines, 2) : lines;
        const running = block.type === 'terminal' && tool.state === 'running';
        const matchRun = matchRuns.get(index);
        if (matchRun)
          return (
            <div className="min-w-0 px-2" data-slot="tool-linked-matches" key={block.id}>
              <ToolOperationSearch value={matchRun.rows} />
            </div>
          );
        if (inMatchRun(index)) return null;
        if (block.type === 'link') {
          if (belongsToTerminal(blocks, index)) return null;
          if (block.content_ref && !running) {
            return (
              <div key={block.id} className="flex min-w-0 flex-col gap-1">
                <PagedBlock block={block} lines={budget} />
                <PresentationLink block={block} hideExcerpt />
              </div>
            );
          }
          return <PresentationLink key={block.id} block={block} />;
        }
        if (isPicture(block) && (isPicture(blocks[index - 1]) || isPicture(blocks[index + 1]))) {
          if (isPicture(blocks[index - 1])) return null;
          // Several pages of one document are read side by side, each opening large.
          const after = blocks.slice(index).findIndex((item) => !isPicture(item));
          const pictures = blocks.slice(index, after < 0 ? undefined : index + after);
          return (
            <div key={block.id} className="min-w-0 px-2 py-1" data-slot="tool-result-pictures">
              <WorkspaceImageStrip
                tall
                workspaceId={block.workspace_id}
                images={pictures.map((item) => ({
                  path: item.path ?? '',
                  mediaType: item.media_type ?? 'image/png',
                  sha256: item.sha256,
                  label: item.label,
                }))}
              />
            </div>
          );
        }
        if (block.type === 'workspace_file') {
          return <WorkspaceFilePresentationBlock block={block} key={block.id} />;
        }
        if (block.type === 'item') {
          if (block.target === 'work') {
            if (blocks[index - 1]?.type === 'item' && blocks[index - 1]?.target === 'work')
              return null;
            const schedules: ToolPresentationBlock[] = [];
            for (
              let i = index;
              i < blocks.length && blocks[i].type === 'item' && blocks[i].target === 'work';
              i++
            )
              schedules.push(blocks[i]);
            return (
              <BoundedResult key={block.id} lines={3} unit="items" title={t`Schedules`}>
                <ul aria-label={t`Schedules`} className="border-l pl-3">
                  {schedules.map((schedule) => (
                    <SchedulePresentationItem key={schedule.id} block={schedule} />
                  ))}
                </ul>
              </BoundedResult>
            );
          }
          return <PresentationItem key={block.id} block={block} />;
        }
        if (block.type === 'check') {
          if (blocks[index - 1]?.type === 'check') return null;
          const checks: ToolPresentationBlock[] = [];
          for (let i = index; i < blocks.length && blocks[i].type === 'check'; i++)
            checks.push(blocks[i]);
          const removed = checks.filter((check) => check.change === 'removed');
          return (
            <div key={block.id} className="min-w-0 space-y-1" data-slot="todo-changes">
              <TodoList
                items={checks.filter((check) => check.change !== 'removed')}
                status={(check) => check.state}
                scope="transcript"
                summary
                renderItem={(check) => (
                  <li key={check.id}>
                    {check.content_ref ? (
                      <PagedBlock block={check} lines={lines} />
                    ) : (
                      <BlockBody block={check} text={check.text ?? ''} />
                    )}
                  </li>
                )}
              />
              {removed.length ? (
                <BoundedResult title={t`Removed todos`} lines={1} unit="items">
                  <ul aria-label={t`Removed todos`}>
                    {removed.map((check) => (
                      <li key={check.id}>
                        <BlockBody block={check} text={check.text ?? ''} />
                      </li>
                    ))}
                  </ul>
                </BoundedResult>
              ) : null}
            </div>
          );
        }
        if (block.type === 'terminal')
          return (
            <ToolTerminalResult
              key={`${block.id}:${running}`}
              block={block}
              saved={savedOutputsAfter(blocks, index)}
              lines={budget}
              running={running}
              hideCommand={hideCommand}
              fallbackOutput={tool.output_stream ?? shellOutputText(tool.output)?.combined}
              hydrating={hydrating}
            />
          );
        const boxed =
          block.severity === 'error' ||
          block.severity === 'warning' ||
          ['code', 'diff', 'media'].includes(block.type);
        if (!boxed) {
          if (block.content_ref && !running)
            return <PagedBlock key={block.id} block={block} lines={budget} />;
          const isPlainText = block.type === 'text' && !block.label;
          return (
            <div key={block.id} className="min-w-0">
              {block.label ? (
                <p
                  className="px-2 text-xs font-medium text-muted-foreground"
                  data-slot="tool-result-label"
                >
                  {blockLabel(block.label)}
                </p>
              ) : null}
              <div
                className={
                  isPlainText
                    ? 'min-w-0 overflow-hidden rounded-md border border-border bg-background px-2.5 py-2 font-mono text-xs leading-5 [&_p]:font-mono [&_p]:text-xs [&_p]:leading-5'
                    : undefined
                }
                data-slot={isPlainText ? 'tool-text-output-frame' : undefined}
              >
                <BoundedResult
                  lines={budget}
                  title={
                    collectedChildOutput
                      ? t`Collected child output`
                      : block.label
                        ? blockLabel(block.label)
                        : t`Output`
                  }
                >
                  <BlockBody block={block} text={block.text ?? ''} />
                </BoundedResult>
              </div>
            </div>
          );
        }
        return (
          <div
            key={`${block.id}:${running ? 'running' : 'complete'}`}
            className={cn(
              'min-w-0 overflow-hidden rounded-md border',
              block.severity === 'error'
                ? 'border-destructive/40 bg-destructive/5'
                : block.severity === 'warning'
                  ? 'border-warning/40 bg-warning/5'
                  : 'bg-muted/40',
            )}
            data-slot="tool-result-panel"
            role={block.severity === 'error' ? 'alert' : undefined}
          >
            {block.label ? (
              <p
                className={cn(
                  'flex items-center gap-1 break-words px-2 pt-1 text-xs font-medium',
                  block.severity === 'error' ? 'text-destructive' : 'text-muted-foreground',
                )}
              >
                {block.severity === 'error' ? (
                  <CircleAlertIcon aria-hidden="true" className="size-3.5 shrink-0" />
                ) : null}
                {blockLabel(block.label)}
              </p>
            ) : null}
            {block.content_ref && !running ? (
              <PagedBlock block={block} lines={budget} />
            ) : (
              <BoundedResult
                lines={budget}
                running={running}
                separateViewer={block.type === 'media'}
                fullContent={
                  block.type === 'media' ? (
                    <BlockBody block={block} text={block.text ?? ''} full />
                  ) : undefined
                }
              >
                {['code', 'diff', 'media'].includes(block.type) ? (
                  <BlockBody block={block} text={block.text ?? ''} />
                ) : (
                  // Prose in a box keeps the box's inset on every side (the code, diff and
                  // media bodies carry their own).
                  <div className="px-2 pb-2 pt-1" data-slot="tool-result-panel-text">
                    <BlockBody block={block} text={block.text ?? ''} />
                  </div>
                )}
              </BoundedResult>
            )}
          </div>
        );
      })}
    </div>
  );
}
