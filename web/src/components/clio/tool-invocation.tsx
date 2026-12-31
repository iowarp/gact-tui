import { Shimmer } from '@/components/ai-elements/shimmer';
import { toolResultRecord, asRecord, shellOutputText } from './tool-result-shared';
import { isCommandTool, isRunPythonTool } from '@/lib/tool-names';
import type {
  AttentionBlock,
  PendingInteraction,
  SubagentRun,
  ToolInvocation,
  WorkspaceResource,
} from '@clio/core/v3';
import { lazy, Suspense, useContext, useEffect, useRef, useState } from 'react';
import { Collapsible } from '@clio/view-kit/react/collapsible';
import { ClioAttentionToolBadge } from './attention-tool-badge';
import { ToolResultPresentation } from './tool-result-presentation';
import { WorkspaceFilePresentationBlock } from './tool-result-workspace-file';
import { NestedToolCalls } from './nested-tool-calls';
import { useScriptCallsRecap } from './script-calls';
import { imageReach } from './image-reach';
import { WorkspaceImageThumbnail } from './workspace-image-thumbnail';
import { ScriptRunBody } from './script-run-body';
import { isScriptBody, scriptLabel, shownScratchImage } from './script-run';
import { DelegateCalls } from './delegate-calls';
import { delegateTone } from './delegate-tone';
import { TranscriptDiffBody, TranscriptTerminalBody } from './transcript-tool-bodies';
import { ToolDetailsContent } from './tool-details-content';
import { PresentationLink } from './presentation-link';
import {
  callerName,
  getToolActionLabel,
  getToolSubject,
  getToolStatus,
  getToolFailureDetail,
  isA2uiCatalogLookup,
  withStoppedOutcome,
} from './tool-presentation';
import { flowToolDescriptor } from './flow-tool-presentation';
import { PresentationNavigation } from './presentation-navigation';
import { focusAttentionEvidence } from '@/lib/attention-evidence-navigation';
import { ToolCompactRow } from './tool-compact-row';
import { WaitingForYou } from './agent-answer-activity';
import { useWaitingViewLook } from './mcp-app-look-waiting';
import { ViewLookWaiting } from './mcp-app-look-waiting-notice';
import { withPermissionDecision } from './agent-answer-domain';
import { ActivityInfoButton } from './activity-row';
import { useActivityReveal, useTranscriptDisclosure } from './transcript-disclosure-context';
import { TechnicalDetailsLink, ToolTechnicalDetailsDialog } from './tool-technical-details';
import { useToolTiming } from './use-tool-duration';
import { sandboxBoundary } from './sandbox-boundary';
import { SandboxBoundaryBadge } from './sandbox-boundary-notice';
import { SendScriptToBackground } from './send-script-to-background';
import { useOfflineArchive } from '@/providers/connection-provider';
import { withTaskWaitInterruption } from './task-wait-presentation';
import { withTodoPresentation } from './todo-tool-presentation';
import { withStorageToolPresentation } from './storage-tool-presentation';
import { withSkillPresentation } from './skill-tool-presentation';
import { withToolSearchPresentation } from './tool-search-presentation';
import { answeredQuestionReading, withQuestionPresentation } from './question-tool-presentation';
import { QuestionAnswerReader } from './question-answer-reader';
import { useQuestionAnswer } from './question-answer-context';
import {
  agentMessageName,
  sentAgentMessage,
  withAgentMessagePresentation,
} from './agent-message-presentation';
import { useLiveStore } from '@/store/live-store';
import { useRepository } from '@/hooks/use-repository';
import { tourAnchor } from '@/lib/school/anchors';
import { toolOperation } from './tool-operation';
import { ToolOperationResult } from './tool-operation-result';
import { ToolCallArguments, ToolEmptyResult } from './tool-call-details';
import { toolCallShowsCommand } from './tool-call-details-model';
import { operationInput, operationOutput } from './tool-operation-data';
import { withOperationOutcome } from './tool-operation-outcome';
import { ToolWritingPreview } from './tool-writing-preview';
import { showsWritingPreview, writingExtent } from './tool-writing-model';
import { ToolJobCards } from './tool-job-cards';
import { ph, plural, t } from '@lingui/core/macro';
import { Trans } from '@lingui/react/macro';

const OperationFlow = lazy(() =>
  import('./flow-run-card').then((module) => ({ default: module.FlowRunCard })),
);

export function ClioToolInvocation({
  attention,
  attentionFields,
  sessionId,
  tool,
  defaultOpen,
  compact = false,
  surface = 'transcript',
  flowResult = true,
  waitingFor,
}: {
  tool?: ToolInvocation;
  /** The user's pending answer this call is paused on; its row says "waiting for you". */
  waitingFor?: PendingInteraction;
  defaultOpen?: boolean;
  embedded?: boolean;
  compact?: boolean;
  /** Evidence reuses the same results with its own list density and kind/status glyphs. */
  surface?: 'transcript' | 'evidence';
  /** A conversation boundary may already own this flow's card. */
  flowResult?: boolean;
  /** Attention-mode badge: this tool call's share of the selection's attention, and its intensity bucket. */
  attention?: { share: number; bucket: number };
  attentionFields?: readonly AttentionBlock[];
  sessionId?: string;
}) {
  const navigation = useContext(PresentationNavigation);
  // A live workspace shares its interaction inventory; an export carries it on its navigation.
  const interactions = useQuestionAnswer()?.interactions ?? navigation?.interactions;
  const sentMessage = sentAgentMessage(tool);
  const recipientTitle = useLiveStore(
    (state) => state.entities.sessions[sentMessage?.sessionId ?? sentMessage?.target ?? '']?.title,
  );
  const [open, setOpen] = useState(false);
  const infoRef = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(false);
  // The dialog has no Radix trigger, so closing it returns focus to the ⓘ that opened it.
  useEffect(() => {
    if (wasOpen.current && !open) infoRef.current?.focus();
    wasOpen.current = open;
  }, [open]);
  // A script's call starts closed wherever it first paints: it may mount as a lone row
  // before its script's row claims it, and must not flash its result open on the way.
  const activityReveal = useActivityReveal();
  // What the agent is writing shows as it comes. A row that showed it stays open when the call
  // runs: the finished request takes the place of the preview.
  const preview = surface !== 'evidence' && showsWritingPreview(tool);
  const [watched, setWatched] = useState(false);
  if (preview && !watched) setWatched(true);
  const isRevealAncestor = Boolean(
    surface !== 'evidence' &&
      tool &&
      activityReveal &&
      activityReveal.ids.has(tool.id) &&
      activityReveal.targetId !== tool.id,
  );
  const offlineArchive = useOfflineArchive();
  const [resultOpen, setResultOpen] = useTranscriptDisclosure(
    surface !== 'evidence' && tool ? `tool-result:${tool.id}` : undefined,
    defaultOpen ??
      (preview ||
        watched ||
        (!compact &&
          !tool?.parent_call_id &&
          !(offlineArchive && Boolean(tool?.body)) &&
          !['cancelled', 'interrupted'].includes(tool?.state ?? ''))),
    isRevealAncestor,
  );
  const timing = useToolTiming(tool);
  const duration = timing.runMs;
  const scriptRecap = useScriptCallsRecap(isRunPythonTool(tool?.name) ? tool?.id : undefined);
  const repository = useRepository();
  const hydrateSid = sessionId || tool?.session_id;
  const bodyRefKey = tool?.body ? `${tool.id}:${tool.body.revision ?? tool.body.message_id}` : '';
  const canHydrate = typeof repository.sessionTools === 'function';
  const [hydrationDoneKey, setHydrationDoneKey] = useState('');
  const hydrating = Boolean(
    canHydrate && bodyRefKey && (resultOpen || open) && hydrationDoneKey !== bodyRefKey,
  );
  useEffect(() => {
    if ((!resultOpen && !open) || !bodyRefKey || !hydrateSid || !tool) return;
    if (!canHydrate) return;
    const controller = new AbortController();
    void repository
      .sessionTools(hydrateSid, [tool.id], controller.signal)
      .then((response) => {
        if (controller.signal.aborted || !response.tools.length) return;
        const tools = Object.fromEntries(response.tools.map((entry) => [entry.id, entry]));
        useLiveStore.getState().addSnapshots({ tools });
      })
      .catch(() => {
        // Leave the slim row visible; the user can retry or inspect technical details.
      })
      .finally(() => {
        if (!controller.signal.aborted) setHydrationDoneKey(bodyRefKey);
      });
    return () => controller.abort();
  }, [resultOpen, open, bodyRefKey, hydrateSid, tool, repository, canHydrate]);
  const boundary = sandboxBoundary(tool?.output);
  useEffect(() => {
    let frame = 0;
    const inspect = () => {
      const [target, raw] = window.location.hash.split('?');
      const query = new URLSearchParams(raw);
      const field = attentionFields?.find(
        (entry) =>
          target === `#message-${encodeURIComponent(entry.message_id)}` &&
          entry.part_id === query.get('part') &&
          entry.field === query.get('field') &&
          entry.content_revision === query.get('revision') &&
          ['input', 'result'].includes(entry.field),
      );
      if (!field) return;
      setOpen(true);
      frame = requestAnimationFrame(() => focusAttentionEvidence(field.message_id, query));
    };
    inspect();
    window.addEventListener('hashchange', inspect);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('hashchange', inspect);
    };
  }, [attentionFields]);
  const hiddenViewLook = useWaitingViewLook(
    tool?.name === 'look_at_view' && surface !== 'evidence'
      ? { sessionId, view: String(asRecord(tool.input)?.view ?? '') || undefined }
      : undefined,
  );
  if (!tool) return <p className="text-sm text-muted-foreground">{t`Tool details unavailable`}</p>;
  const flow = flowToolDescriptor(tool);
  const runHandle = tool.execution_task?.handle;
  const openFlow =
    flow?.handle && navigation?.onOpenFlow
      ? () => navigation.onOpenFlow?.(flow.handle!, t`${ph({ flow: flow.label })} run`)
      : !flow?.handle && runHandle && navigation?.onOpenRun
        ? () =>
            navigation.onOpenRun?.(
              runHandle,
              getToolActionLabel(tool),
              sessionId || tool.session_id || undefined,
            )
        : undefined;
  const presentedTool = withStoppedOutcome(
    withOperationOutcome(
      withAgentMessagePresentation(
        withQuestionPresentation(
          withMemoryPresentation(
            withResourcePresentation(
              withToolSearchPresentation(
                withSkillPresentation(
                  withTaskWaitInterruption(
                    withTodoPresentation(
                      withStorageToolPresentation(withPermissionDecision(tool, interactions)),
                    ),
                  ),
                ),
              ),
              navigation?.resources,
            ),
          ),
          interactions,
        ),
        agentMessageName(
          sentMessage?.sessionId ?? sentMessage?.target,
          navigation?.subagents,
          recipientTitle,
        ),
      ),
    ),
  );
  const subject = getToolSubject(presentedTool);
  const operation = toolOperation(presentedTool, {
    subagents: navigation?.subagents,
    taskName: (handle) => {
      const tools = Object.values(navigation?.tools ?? {});
      const startedBy = tools.find(
        (call) => call.id !== tool.id && call.execution_task?.handle === handle,
      );
      if (startedBy) return callerName(startedBy);
      for (const call of tools) {
        if (call.id === tool.id) continue;
        const inp = operationInput(call);
        const inputSpawns = Array.isArray(inp?.spawns)
          ? inp.spawns
          : Array.isArray(inp?.tasks)
            ? inp.tasks
            : [];
        const blocks = call.presentation?.blocks ?? [];
        // Match spawn_agents_parallel / spawn_agent_task via presentation identity blocks.
        const idBlock = blocks.find((b) => b.detail === handle || b.uri === handle);
        if (idBlock) {
          const idxMatch = /^task-(\d+)-/u.exec(idBlock.id);
          const idx = idxMatch ? Number(idxMatch[1]) : 0;
          const spawnRec = asRecord(inputSpawns[idx]);
          const spawnName =
            (typeof spawnRec?.name === 'string' && spawnRec.name.trim()) ||
            (typeof inp.name === 'string' && inp.name.trim()) ||
            (typeof idBlock.title === 'string' && idBlock.title.trim());
          if (spawnName) return spawnName;
        }
        // Match another wait_tasks call whose wait-task-N block recorded this handle's title.
        if (call.name === 'wait_tasks' && Array.isArray(inp?.tasks)) {
          const waitIdx = inp.tasks.indexOf(handle);
          if (waitIdx >= 0) {
            const waitBlock = blocks.find((b) => b.id === `wait-task-${waitIdx}`);
            const waitTitle =
              (typeof waitBlock?.title === 'string' && waitBlock.title.trim()) ||
              (typeof waitBlock?.text === 'string' &&
                waitBlock.text.trim().length <= 120 &&
                !waitBlock.text.includes('\n') &&
                waitBlock.text.trim());
            if (waitTitle && waitTitle !== handle) return waitTitle;
          }
        }
        const out = asRecord(operationOutput(call));
        if (!out) continue;
        if (
          (out.handle === handle || out.task_id === handle) &&
          typeof inp.name === 'string' &&
          inp.name.trim()
        ) {
          return inp.name.trim();
        }
        const rawList = Array.isArray(out.tasks)
          ? out.tasks
          : Array.isArray(out.results)
            ? out.results
            : [];
        const idx = rawList.findIndex((item) => {
          const rec = asRecord(item);
          return rec?.handle === handle || rec?.task_id === handle;
        });
        if (idx >= 0) {
          const matched = asRecord(rawList[idx]);
          const matchedName =
            (typeof matched?.name === 'string' && matched.name.trim()) ||
            (typeof asRecord(inputSpawns[idx])?.name === 'string' &&
              String(asRecord(inputSpawns[idx])?.name).trim());
          if (matchedName) return matchedName;
        }
      }
      return undefined;
    },
    taskAgent: (handle) => {
      const tools = Object.values(navigation?.tools ?? {});
      for (const call of tools) {
        if (call.id === tool.id) continue;
        const inp = operationInput(call);
        const out = asRecord(operationOutput(call));
        const blocks = call.presentation?.blocks ?? [];
        const singleMatch =
          out?.handle === handle ||
          out?.task_id === handle ||
          blocks.some((b) => b.detail === handle || b.uri === handle);
        if (singleMatch && typeof inp.agent === 'string' && inp.agent.trim()) {
          return inp.agent.trim();
        }
        if (!out) continue;
        const rawList = Array.isArray(out.tasks)
          ? out.tasks
          : Array.isArray(out.results)
            ? out.results
            : [];
        const inputTasks = Array.isArray(inp?.tasks) ? inp.tasks : [];
        const idx = rawList.findIndex((item) => {
          const rec = asRecord(item);
          return rec?.handle === handle || rec?.task_id === handle;
        });
        if (idx >= 0) {
          const matched = asRecord(rawList[idx]);
          const matchedAgent =
            (typeof matched?.agent === 'string' && matched.agent.trim()) ||
            (typeof asRecord(inputTasks[idx])?.agent === 'string' &&
              String(asRecord(inputTasks[idx])?.agent).trim());
          if (matchedAgent) return matchedAgent;
        }
      }
      return undefined;
    },
  });
  if (flow?.handle) {
    operation.expandable = true;
    operation.subjects = [{ id: 'flow-subject', type: 'text', label: flow.label }];
  }
  // What a script called, and whether a viewed image reached the model, read from the row.
  const reach = imageReach(presentedTool);
  if (scriptRecap) operation.metadata = scriptRecap.label;
  else if (reach) operation.metadata = reach.label;
  if (tool.writing) operation.metadata = resultOpen ? undefined : writingExtent(tool);
  const recapTitle = scriptRecap?.title ?? reach?.detail;
  const catalogContent = isA2uiCatalogLookup(presentedTool)
    ? (presentedTool.presentation?.blocks ?? [])
        .filter(
          (block) =>
            block.id !== presentedTool.presentation?.subject &&
            !['skill-identity', 'skill-description'].includes(block.id) &&
            !block.id.startsWith('skill-file-') &&
            ['markdown', 'text', 'code'].includes(block.type) &&
            (block.text || block.content_ref),
        )
        .map((block) =>
          block.text?.trimStart().startsWith('{')
            ? { ...block, type: 'code' as const, language: 'json' }
            : block,
        )
    : [];
  const status = getToolStatus(presentedTool);
  // A call paused on the person has no outcome yet, whatever a reload projected.
  const failure =
    waitingFor || tool.state === 'pending' ? undefined : getToolFailureDetail(presentedTool);
  const declaredFailure = presentedTool.presentation?.blocks.some(
    (block) => block.severity === 'error' && (block.text?.trim() || block.content_ref),
  );

  const actionLabel = operation.action;
  const active = status === 'running' || status === 'pending';
  // A look waits on a view the person cannot see; the row says so and shows it (DOCS-F2).
  const viewLook = status === 'running' ? hiddenViewLook : undefined;
  // A stopped call is not an error; its declared outcome already says how it ended.
  const stopped = status === 'cancelled' || status === 'interrupted';
  const declaredOutcome = presentedTool.presentation?.blocks.some(
    (block) => block.severity && block.text?.trim(),
  );
  const expanded = resultOpen && operation.expandable;
  const blocks = presentedTool.presentation?.blocks ?? [];
  const contentBlocks = blocks.filter((block) => block.id !== subject?.id);
  // In the transcript a file change or a command reads as the spec's compact body.
  const terminalBlocks = contentBlocks.filter((block) => block.type === 'terminal');
  const terminalOutput =
    terminalBlocks[0]?.text ||
    presentedTool.output_stream ||
    shellOutputText(presentedTool.output)?.combined ||
    '';
  const outputCarries = (text?: string) =>
    !text?.trim() || terminalOutput.includes(text.trim().split('\n').at(-1)!.trim());
  // A failed command keeps its command and output; its error shows only when the output lacks it.
  // A stopped command shows its Stopped outcome in the same place.
  const outcomeBlock = (block: (typeof contentBlocks)[number]) =>
    block.type !== 'terminal' &&
    (block.severity === 'error' || (stopped && block.severity === 'warning'));
  const outcomeText = contentBlocks.find(
    (block) => outcomeBlock(block) && !outputCarries(block.text),
  )?.text;
  const failureText = failure && !outputCarries(failure) ? failure : undefined;
  const terminalFailure = stopped ? (outcomeText ?? failureText) : (failureText ?? outcomeText);
  const compactBody =
    surface !== 'evidence' && operation.kind === 'declared'
      ? !failure &&
        !declaredFailure &&
        contentBlocks.length === 1 &&
        contentBlocks[0]!.type === 'diff' &&
        contentBlocks[0]!.text
        ? ({ kind: 'diff', block: contentBlocks[0]! } as const)
        : !failure &&
            !declaredFailure &&
            contentBlocks.length === 1 &&
            (contentBlocks[0]!.type === 'workspace_file' || shownScratchImage(contentBlocks[0]!))
          ? ({ kind: 'file', block: contentBlocks[0]! } as const)
          : terminalBlocks.length === 1 &&
              contentBlocks.every((block) => block.type === 'terminal' || outcomeBlock(block))
            ? ({ kind: 'terminal', block: terminalBlocks[0]! } as const)
            : undefined
      : undefined;
  // One delegate's row already names the agent and its task; opened, it shows the child's calls.
  const delegateOnly =
    operation.kind === 'assignments' &&
    operation.tasks?.length === 1 &&
    !operation.tasks[0]!.error &&
    !failure;
  // The child's calls live in its own session; a run without one keeps the parent's nested calls.
  const delegateChild = delegateOnly
    ? delegateRun(operation.tasks![0]!.key, tool, navigation?.subagents)
    : undefined;
  // A script shows its source and what came back; its calls follow as rows one step in.
  const scriptBody =
    isRunPythonTool(tool.name) &&
    operation.kind === 'declared' &&
    !flow?.handle &&
    !waitingFor &&
    isScriptBody(contentBlocks);
  // A running foreground script or shell command the person can send to the background
  // (its session); an offline archive has no live agent to move it in.
  const movableScript =
    !offlineArchive &&
    (isRunPythonTool(tool.name) || isCommandTool(tool.name)) &&
    status === 'running' &&
    !waitingFor &&
    surface !== 'evidence' &&
    !asRecord(tool.input)?.background
      ? sessionId || tool.session_id || undefined
      : undefined;
  const questionReading =
    surface !== 'evidence' ? answeredQuestionReading(tool, interactions) : undefined;
  return (
    <div
      className="min-w-0 scroll-m-6 rounded-[6px] focus:outline-2 focus:outline-offset-2 focus:outline-primary"
      data-slot="tool-activity"
      {...(surface === 'evidence' ? {} : tourAnchor('tool-activity'))}
      id={`${surface === 'evidence' ? 'evidence-tool' : 'tool'}-${tool.id}`}
      tabIndex={-1}
    >
      <Collapsible open={expanded} onOpenChange={setResultOpen}>
        <ToolCompactRow
          tool={presentedTool}
          operation={operation}
          onOpenFlow={openFlow}
          expanded={resultOpen}
          onExpandedChange={setResultOpen}
          duration={duration}
          timing={timing}
          surface={surface}
          recapTitle={recapTitle}
          recapLeads={Boolean(scriptRecap || reach || isRunPythonTool(tool.name))}
          nestedFailedCount={scriptRecap?.failedCount ?? 0}
          waiting={
            waitingFor || tool.state === 'pending' ? (
              <WaitingForYou interaction={waitingFor} />
            ) : viewLook ? (
              <ViewLookWaiting look={viewLook} />
            ) : undefined
          }
          // A call the sandbox blocked says so before it is opened (#1905).
          badge={boundary ? <SandboxBoundaryBadge boundary={boundary} /> : undefined}
          control={movableScript ? <SendScriptToBackground sessionId={movableScript} /> : undefined}
          attention={
            attention ? (
              <ClioAttentionToolBadge bucket={attention.bucket} share={attention.share} />
            ) : null
          }
        />
        {/* What a long call waits for, such as a first download, needs no opening to be read. */}
        {active && tool.progress_message ? (
          <div className="ml-7 min-w-0 truncate" title={tool.progress_message}>
            <Shimmer as="span" className="text-xs">
              {tool.progress_message}
            </Shimmer>
          </div>
        ) : null}
        {expanded && tool.writing ? (
          preview ? (
            <ToolDetailsContent inline flush title={t`${actionLabel}: Result`}>
              <ToolWritingPreview live={active} tool={tool} />
            </ToolDetailsContent>
          ) : null
        ) : expanded && questionReading ? (
          <ToolDetailsContent
            inline
            flush
            title={t`${actionLabel}: Result`}
            headerAction={
              <ActivityInfoButton
                ref={infoRef}
                label={t`Technical details for ${actionLabel}`}
                onClick={() => setOpen(true)}
              />
            }
          >
            <QuestionAnswerReader reading={questionReading} />
          </ToolDetailsContent>
        ) : expanded && compactBody ? (
          <ToolDetailsContent
            inline
            flush
            title={t`${actionLabel}: Result`}
            headerAction={
              <ActivityInfoButton
                ref={infoRef}
                label={t`Technical details for ${actionLabel}`}
                onClick={() => setOpen(true)}
              />
            }
          >
            {compactBody.kind === 'diff' ? (
              <TranscriptDiffBody block={compactBody.block} subject={subject} />
            ) : compactBody.kind === 'file' &&
              (compactBody.block.path || shownScratchImage(compactBody.block)) &&
              compactBody.block.media_type?.startsWith('image/') ? (
              <div className="grid min-w-0 gap-1.5 px-2.5 py-2" data-slot="viewed-image">
                <WorkspaceImageThumbnail
                  workspaceId={compactBody.block.workspace_id}
                  image={{
                    path: compactBody.block.path || compactBody.block.text || '',
                    mediaType: compactBody.block.media_type,
                    sha256: compactBody.block.sha256,
                    uri: shownScratchImage(compactBody.block) ? compactBody.block.uri : undefined,
                  }}
                />
                {reach ? <p className="text-meta text-muted-foreground">{reach.detail}</p> : null}
              </div>
            ) : compactBody.kind === 'file' ? (
              <WorkspaceFilePresentationBlock block={compactBody.block} />
            ) : (
              <TranscriptTerminalBody
                tool={presentedTool}
                block={compactBody.block}
                live={active}
                hydrating={hydrating}
                failure={terminalFailure}
                failed={status === 'failed'}
                stopped={status === 'cancelled'}
              />
            )}
          </ToolDetailsContent>
        ) : expanded && scriptBody ? (
          <ToolDetailsContent
            inline
            title={t`${actionLabel}: Result`}
            headerAction={
              <ActivityInfoButton
                ref={infoRef}
                label={t`Technical details for ${actionLabel}`}
                onClick={() => setOpen(true)}
              />
            }
          >
            <ScriptRunBody
              blocks={contentBlocks}
              failure={failure}
              stopped={stopped}
              taskName={scriptLabel(tool.input)}
              onOpen={
                navigation?.onOpenToolCall
                  ? () => navigation.onOpenToolCall?.(tool, actionLabel)
                  : undefined
              }
            />
          </ToolDetailsContent>
        ) : expanded ? (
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
            const infoButton = (
              <ActivityInfoButton
                ref={infoRef}
                label={t`Technical details for ${actionLabel}`}
                onClick={() => setOpen(true)}
              />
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
              // The reader of a record heads it itself.
              !(operation.kind === 'value' && asRecord(operation.value)) &&
              !(flowResult && flow?.handle && (sessionId || tool.session_id)) &&
              hasOperationOutput;
            return (
              <ToolDetailsContent
                inline
                title={t`${actionLabel}: Result`}
                bounded={!hasTerminalBlock}
                headerAction={showArguments ? undefined : infoButton}
              >
                {showArguments ? (
                  <ToolCallArguments tool={presentedTool} info={infoButton} />
                ) : null}
                {failure && !declaredFailure && !(stopped && declaredOutcome) ? (
                  <p
                    role={stopped ? undefined : 'alert'}
                    className={`whitespace-pre-wrap [overflow-wrap:anywhere] ${stopped ? 'text-muted-foreground' : status === 'unknown' || status === 'denied' ? 'text-warning' : 'text-destructive'}`}
                  >
                    {failure.length > 1200 ? `${failure.slice(0, 1200)}…` : failure}
                  </p>
                ) : null}
                {flowResult && flow?.handle && (sessionId || tool.session_id) ? (
                  <Suspense fallback={<p role="status">{t`Loading flow…`}</p>}>
                    <OperationFlow
                      flow={{ ...flow, handle: flow.handle }}
                      sessionId={sessionId || tool.session_id}
                    />
                  </Suspense>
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
        ) : null}
        {/* A script's own tool calls are rows one step in under it, not repeated in its result. */}
        {expanded && delegateChild ? (
          <DelegateCalls
            name={operation.subjects[0]?.label || delegateChild.title || t`Child agent`}
            result={
              delegateTone(delegateChild.state) === 'running' ? undefined : delegateChild.result
            }
            subagent={delegateChild}
          />
        ) : expanded ? (
          <NestedToolCalls parentId={tool.id} renderCall={renderNestedCall} />
        ) : null}
      </Collapsible>
      {flowResult && !tool.parent_call_id ? <ToolJobCards tool={tool} /> : null}
      {open ? (
        <ToolTechnicalDetailsDialog
          open={open}
          onOpenChange={setOpen}
          tool={tool}
          title={t`${actionLabel}: Technical details`}
          duration={duration}
          timing={timing}
          active={active}
          boundary={boundary}
          link={
            compact ? (
              <TechnicalDetailsLink
                onOpenFlow={openFlow}
                flowLabel={flow?.label}
                subject={openFlow ? undefined : subject}
                onClose={() => setOpen(false)}
              />
            ) : null
          }
          catalogContent={catalogContent}
          attentionFields={attentionFields}
          sessionId={sessionId}
        />
      ) : null}
    </div>
  );
}
const MEMORY_ACTIONS: Record<string, string> = {
  session_search: t`Search past sessions`,
  session_read_summary: t`Read session summary`,
  session_read_context_frame: t`Read retained context`,
  memory_search: t`Search memory`,
  memory_read: t`Read memory`,
  create_memory: t({ message: 'Remember', context: 'verb' }),
  update_memory: t`Correct memory`,
  forget_memory: t({ message: 'Forget', context: 'verb' }),
  propose_memory_change: t`Propose memory change`,
};

/** The query the row already says (`for “…”`) is not repeated as a block in its result. */
function withoutRowQuery(tool: ToolInvocation, query: string | undefined): ToolInvocation {
  if (!query || !tool.presentation) return tool;
  const blocks = tool.presentation.blocks.filter(
    (block) => !(block.type === 'text' && block.text === query && !block.severity),
  );
  return blocks.length === tool.presentation.blocks.length
    ? tool
    : { ...tool, presentation: { ...tool.presentation, blocks } };
}

/** The run a single delegate launched, by its task handle or the child session it returned. */
function delegateRun(
  handle: string,
  tool: ToolInvocation,
  subagents: Record<string, SubagentRun> | undefined,
): SubagentRun | undefined {
  if (!subagents) return undefined;
  const sessionId = asRecord(tool.output)?.child_session_id;
  const run =
    subagents[handle] ??
    Object.values(subagents).find(
      (row) => typeof sessionId === 'string' && row.child_session_id === sessionId,
    );
  return run?.child_session_id ? run : undefined;
}

function renderNestedCall(child: ToolInvocation) {
  return <ClioToolInvocation tool={child} compact />;
}

function withMemoryPresentation(tool: ToolInvocation): ToolInvocation {
  const action = MEMORY_ACTIONS[tool.name];
  if (!action || !tool.presentation) return tool;
  const row = toolResultRecord(tool.output);
  const notice = asRecord(row?.memory);
  const label =
    typeof row?.description === 'string'
      ? row.description
      : typeof notice?.description === 'string'
        ? notice.description
        : undefined;
  const blocks = tool.presentation.blocks.map((block) =>
    block.target === 'memory'
      ? {
          ...block,
          label:
            label ||
            (block.label || block.uri || '').split('#')[0]!.split('/').at(-1)?.replaceAll('-', ' '),
        }
      : block,
  );
  return {
    ...tool,
    presentation: {
      ...tool.presentation,
      action,
      subject: blocks.some((block) => block.id === 'memory') ? 'memory' : tool.presentation.subject,
      blocks,
    },
  };
}

function withResourcePresentation(
  tool: ToolInvocation,
  workspaceResources?: Record<string, WorkspaceResource>,
): ToolInvocation {
  if (
    tool.name !== 'workspace_resource_list' &&
    tool.name !== 'workspace_resource_wait' &&
    tool.name !== 'workspace_resource_inspect' &&
    tool.name !== 'workspace_resource_read' &&
    tool.name !== 'workspace_resource_search' &&
    tool.name !== 'workspace_resource_structure'
  )
    return tool;
  const resources =
    tool.name === 'workspace_resource_list'
      ? (tool.presentation?.blocks.filter((block) => block.target === 'resource') ?? [])
      : [];
  const result = toolResultRecord(tool.output);
  const matches = Array.isArray(result?.matches) ? result.matches : undefined;
  const processing = asRecord(result?.processing);
  const input = asRecord(tool.input);
  const taskId = typeof input?.task_id === 'string' ? input.task_id : '';
  const taskResourceId = /^resource-processing:(res_[^:]+):/u.exec(taskId)?.[1];
  const waitResourceId =
    tool.name === 'workspace_resource_wait' && typeof processing?.resource_id === 'string'
      ? processing.resource_id
      : tool.name === 'workspace_resource_wait'
        ? taskResourceId
        : undefined;
  const waitResource = waitResourceId ? workspaceResources?.[waitResourceId] : undefined;
  const waitSubject =
    waitResourceId && waitResource
      ? {
          id: 'wait-resource',
          type: 'link' as const,
          target: 'resource' as const,
          uri: waitResourceId,
          label: waitResource.name,
        }
      : undefined;
  return {
    ...tool,
    presentation: tool.presentation
      ? {
          ...tool.presentation,
          action:
            tool.name === 'workspace_resource_list'
              ? t`List workspace resources`
              : tool.name === 'workspace_resource_wait'
                ? t`Await conversion`
                : tool.name === 'workspace_resource_inspect'
                  ? t`Inspect resource`
                  : tool.name === 'workspace_resource_search'
                    ? t`Search resource`
                    : tool.name === 'workspace_resource_structure'
                      ? t`Inspect structure`
                      : t`Read resource`,
          subject:
            tool.name === 'workspace_resource_list'
              ? undefined
              : waitSubject?.id || tool.presentation.subject,
          summary:
            tool.name === 'workspace_resource_list' && resources.length
              ? plural(resources.length, {
                  one: '# workspace resource found',
                  other: '# workspace resources found',
                })
              : tool.name === 'workspace_resource_search' && matches
                ? plural(matches.length, { one: '# match', other: '# matches' })
                : tool.name === 'workspace_resource_search'
                  ? tool.presentation.summary.replace(/^(\d+)\s+(matches?)\s+for\s+.+$/u, '$1 $2')
                  : tool.presentation.summary,
          blocks: waitSubject
            ? [waitSubject, ...tool.presentation.blocks]
            : tool.presentation.blocks,
        }
      : tool.presentation,
  };
}
