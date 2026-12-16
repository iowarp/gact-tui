import type { SubagentRun, ToolInvocation, ToolPresentationBlock } from '@clio/core/v3';
import type { ReactNode, RefObject } from 'react';
import { t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';
import { lazyExport } from '@/lib/lazy-export';
import { isRunPythonTool } from '@/lib/tool-names';
import { ActivityInfoButton } from './activity-row';
import { DelegateCalls } from './delegate-calls';
import { delegateTone } from './delegate-tone';
import type { FlowToolDescriptor } from './flow-tool-presentation';
import { NestedToolCalls } from './nested-tool-calls';
import { PresentationLink } from './presentation-link';
import { QuestionAnswerReader } from './question-answer-reader';
import type { answeredQuestionReading } from './question-tool-presentation';
import { isScriptBody, scriptLabel } from './script-run';
import { ScriptRunBody } from './script-run-body';
import { ToolCallArguments, ToolEmptyResult } from './tool-call-details';
import { toolCallShowsCommand } from './tool-call-details-model';
import { ToolDetailsContent } from './tool-details-content';
import type { ToolOperation } from './tool-operation';
import { operationInput } from './tool-operation-data';
import { ToolOperationResult } from './tool-operation-result';
import { isA2uiCatalogLookup } from './tool-presentation';
import { ToolResultPresentation } from './tool-result-presentation';
import { shellOutputText } from './tool-result-shared';
import { WorkspaceFilePresentationBlock } from './tool-result-workspace-file';
import { TranscriptDiffBody, TranscriptTerminalBody } from './transcript-tool-bodies';
import { WorkspaceImageThumbnail } from './workspace-image-thumbnail';

type AnsweredQuestionReading = NonNullable<ReturnType<typeof answeredQuestionReading>>;
const OperationFlow = lazyExport(() => import('./flow-run-card'), 'FlowRunCard', <p role="status">{t`Loading flow…`}</p>);

function withoutRowQuery(tool: ToolInvocation, query: string | undefined): ToolInvocation {
  if (!query || !tool.presentation) return tool;
  const blocks = tool.presentation.blocks.filter(
    (block) => !(block.type === 'text' && block.text === query && !block.severity),
  );
  return blocks.length === tool.presentation.blocks.length
    ? tool
    : { ...tool, presentation: { ...tool.presentation, blocks } };
}

export interface ToolInvocationExpandedProps {
  actionLabel: string;
  active: boolean;
  delegateChild?: SubagentRun;
  failure?: string;
  flow?: FlowToolDescriptor;
  flowResult: boolean;
  hydrating: boolean;
  infoRef: RefObject<HTMLButtonElement | null>;
  onOpenDetails: () => void;
  onOpenToolCall?: () => void;
  operation: ToolOperation;
  presentedTool: ToolInvocation;
  questionReading?: AnsweredQuestionReading;
  reachDetail?: string;
  renderNestedCall: (child: ToolInvocation) => ReactNode;
  sessionId?: string;
  status: string;
  stopped: boolean;
  subject?: ToolPresentationBlock;
  surface?: string;
  tool: ToolInvocation;
  waiting: boolean;
}

export function ToolInvocationExpanded(props: ToolInvocationExpandedProps) {
  const { actionLabel, active, delegateChild, failure, flow, flowResult, hydrating, infoRef, onOpenDetails, onOpenToolCall, operation, presentedTool, questionReading, reachDetail, renderNestedCall, sessionId, status, stopped, subject, surface, tool, waiting } = props;
  const blocks = presentedTool.presentation?.blocks ?? [];
  const declaredFailure = blocks.some(
    (block) => block.severity === 'error' && (block.text?.trim() || block.content_ref),
  );
  const declaredOutcome = blocks.some((block) => block.severity && block.text?.trim());
  const contentBlocks = blocks.filter((block) => block.id !== subject?.id);
  const terminalBlocks = contentBlocks.filter((block) => block.type === 'terminal');
  const terminalOutput =
    terminalBlocks[0]?.text ||
    presentedTool.output_stream ||
    shellOutputText(presentedTool.output)?.combined ||
    '';
  const outputCarries = (text?: string) =>
    !text?.trim() || terminalOutput.includes(text.trim().split('\n').at(-1)!.trim());
  const outcomeBlock = (block: ToolPresentationBlock) =>
    block.type !== 'terminal' &&
    (block.severity === 'error' || (stopped && block.severity === 'warning'));
  const outcomeText = contentBlocks.find(
    (block) => outcomeBlock(block) && !outputCarries(block.text),
  )?.text;
  const failureText = failure && !outputCarries(failure) ? failure : undefined;
  const terminalFailure = stopped ? (outcomeText ?? failureText) : (failureText ?? outcomeText);
  const compact = surface !== 'evidence' && operation.kind === 'declared';
  const successful = compact && !failure && !declaredFailure;
  const diff = successful && contentBlocks.find((b) => b.type === 'diff' && b.text);
  const diffFile =
    subject ?? (diff ? contentBlocks.find((b) => b.type === 'link' && b.target === 'file') : undefined);
  const decision =
    diff &&
    contentBlocks.find(
      (b) =>
        b.id === 'permission-decision' && b.type === 'text' && b.text && !b.content_ref && !b.severity,
    );
  const showDiff = diff && contentBlocks.every((b) => b === diff || b === decision || b === diffFile);
  const file =
    successful && contentBlocks.length === 1 && contentBlocks[0]?.type === 'workspace_file'
      ? contentBlocks[0]
      : undefined;
  const terminal =
    compact && terminalBlocks.length === 1 &&
    contentBlocks.every((b) => b.type === 'terminal' || outcomeBlock(b))
      ? terminalBlocks[0]
      : undefined;
  const scriptBody =
    isRunPythonTool(tool.name) &&
    operation.kind === 'declared' &&
    !flow?.handle &&
    !waiting &&
    isScriptBody(contentBlocks);
  const infoButton = (
    <ActivityInfoButton
      ref={infoRef}
      label={t`Technical details for ${actionLabel}`}
      onClick={onOpenDetails}
    />
  );
  const flush = Boolean(questionReading || showDiff || file || terminal);
  const details = flush || scriptBody ? (
    <ToolDetailsContent inline flush={flush} title={t`${actionLabel}: Result`} headerAction={infoButton}>
      {questionReading ? (
        <QuestionAnswerReader reading={questionReading} />
      ) : showDiff ? (
        <>
          <TranscriptDiffBody block={diff} subject={diffFile} />
          {decision && (
            <p className="border-t px-3.5 py-1.5 text-meta text-muted-foreground">{decision.text}</p>
          )}
        </>
      ) : file && file.path && file.media_type?.startsWith('image/') ? (
        <div className="grid min-w-0 gap-1.5 px-2.5 py-2" data-slot="viewed-image">
          <WorkspaceImageThumbnail
            workspaceId={file.workspace_id}
            image={{
              path: file.path,
              mediaType: file.media_type,
              sha256: file.sha256,
            }}
          />
          {reachDetail ? <p className="text-meta text-muted-foreground">{reachDetail}</p> : null}
        </div>
      ) : file ? (
        <WorkspaceFilePresentationBlock block={file} />
      ) : terminal ? (
        <TranscriptTerminalBody
          tool={presentedTool}
          block={terminal}
          live={active}
          hydrating={hydrating}
          failure={terminalFailure}
          failed={status === 'failed'}
          stopped={status === 'cancelled'}
        />
      ) : (
        <ScriptRunBody
          blocks={contentBlocks}
          failure={failure}
          stopped={stopped}
          taskName={scriptLabel(tool.input)}
          onOpen={onOpenToolCall}
        />
      )}
    </ToolDetailsContent>
  ) : (
    (() => {
      const hasAssignmentText =
        operation.kind === 'assignments' &&
        Boolean(operation.tasks?.some((task) => Boolean(task.assignment)));
      const hasWaitResults = operation.kind === 'results' && Boolean(operation.tasks?.length);
      const showArguments =
        !hasAssignmentText &&
        !hasWaitResults &&
        operation.kind !== 'message' &&
        Object.entries(operationInput(presentedTool)).some(
          ([key, value]) => !key.startsWith('_') && value !== undefined,
        );
      const hasTerminalBlock = Boolean(
        presentedTool.presentation?.blocks.some((block) => block.type === 'terminal'),
      );
      const hideResultCommand = showArguments && toolCallShowsCommand(presentedTool);
      const hasDeclaredContent = contentBlocks.some(
        (block) =>
          block.content_ref ||
          block.text ||
          block.detail ||
          ['media', 'workspace_file', 'check', 'terminal', 'item', 'link', 'diff'].includes(
            block.type,
          ),
      );
      const hasOnlyOutcomeBlocks =
        contentBlocks.length > 0 &&
        contentBlocks.every(
          (block) =>
            block.severity === 'error' ||
            ((stopped || status === 'unknown') && block.severity === 'warning'),
        );
      const hasOperationOutput =
        operation.kind === 'declared'
          ? hasDeclaredContent && !hasOnlyOutcomeBlocks
          : Boolean(operation.tasks?.length || operation.value !== undefined);
      const needsOutputHeader =
        showArguments &&
        !hasTerminalBlock &&
        !(flowResult && flow?.handle && (sessionId || tool.session_id)) &&
        hasOperationOutput;
      return (
        <ToolDetailsContent
          inline
          title={t`${actionLabel}: Result`}
          bounded={!hasTerminalBlock}
          headerAction={showArguments ? undefined : infoButton}
        >
          {showArguments ? <ToolCallArguments tool={presentedTool} info={infoButton} /> : null}
          {failure && !declaredFailure && !(stopped && declaredOutcome) ? (
            <p
              role={stopped ? undefined : 'alert'}
              className={`whitespace-pre-wrap [overflow-wrap:anywhere] ${stopped ? 'text-muted-foreground' : status === 'unknown' || status === 'denied' ? 'text-warning' : 'text-destructive'}`}
            >
              {failure.length > 1200 ? `${failure.slice(0, 1200)}…` : failure}
            </p>
          ) : null}
          {flowResult && flow?.handle && (sessionId || tool.session_id) ? (
            <OperationFlow
              flow={{ ...flow, handle: flow.handle }}
              sessionId={sessionId || tool.session_id}
            />
          ) : operation.kind !== 'declared' ? (
            <div className="min-w-0 space-y-1.5" data-slot="tool-call-output">
              {needsOutputHeader ? (
                <p className="text-xs font-medium text-muted-foreground">{t`Output`}</p>
              ) : null}
              <ToolOperationResult operation={operation} tool={presentedTool} />
            </div>
          ) : isA2uiCatalogLookup(presentedTool) && status === 'succeeded' ? (
            <p className="text-muted-foreground">
              {t`Widget catalog loaded. Use technical details to inspect the full catalog.`}
            </p>
          ) : hasOnlyOutcomeBlocks ? (
            <p
              role={stopped ? undefined : 'alert'}
              className={`whitespace-pre-wrap text-sm [overflow-wrap:anywhere] ${stopped ? 'text-muted-foreground' : status === 'unknown' || status === 'denied' ? 'text-warning' : 'text-destructive'}`}
            >
              {contentBlocks
                .map((block) => block.text?.trim() || block.title?.trim())
                .filter(Boolean)
                .join('\n')}
            </p>
          ) : hasDeclaredContent ? (
            <div className="min-w-0 space-y-1.5" data-slot="tool-call-output">
              {needsOutputHeader ? (
                <p className="text-xs font-medium text-muted-foreground">{t`Output`}</p>
              ) : null}
              <ToolResultPresentation
                tool={withoutRowQuery(presentedTool, operation.query)}
                subjectId={subject?.id}
                summaryInHeader
                hideCommand={hideResultCommand}
                hydrating={hydrating}
              />
            </div>
          ) : !failure ? (
            <ToolEmptyResult active={active} hydrating={hydrating} />
          ) : null}
          {operation.scope ? (
            <p className="text-muted-foreground">
              <Trans>
                Scope: <PresentationLink block={operation.scope} />
              </Trans>
            </p>
          ) : null}
        </ToolDetailsContent>
      );
    })()
  );

  return (
    <>
      {details}
      {delegateChild ? (
        <DelegateCalls
          name={operation.subjects[0]?.label || delegateChild.title || t`Child agent`}
          result={
            delegateTone(delegateChild.state) === 'running' ? undefined : delegateChild.result
          }
          subagent={delegateChild}
        />
      ) : (
        <NestedToolCalls parentId={tool.id} renderCall={renderNestedCall} />
      )}
    </>
  );
}
