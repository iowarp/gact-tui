import {
  summonTargetsSchema,
  type CodeEngineStatus,
  type CodeSessionRecord,
  type WorkspaceReference,
} from '@clio/core/v3';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useMemo, useReducer } from 'react';
import { toast } from 'sonner';
import { ClioComposer } from '@/components/clio/composer';
import type { ComposerBehaviorChoices } from '@/components/clio/composer-types';
import { ClioPendingInteractions } from '@/components/clio/pending-interactions';
import { codeWorkbenchId } from '@/components/clio/workbench-shared';
import { useCodeModelOptions } from '@/hooks/use-code-model-options';
import type { UseCodeSessionStreamResult } from '@/hooks/use-code-session-stream';
import { useComposerDraft, useComposerDraftValue } from '@/hooks/use-composer-draft';
import { useComposerQueue } from '@/hooks/use-composer-queue';
import { useRepository } from '@/hooks/use-repository';
import { useSessionCommands } from '@/hooks/use-session-commands';
import type { UpdateCodeConfigInput } from '@/lib/code-api';
import { useKeyPlatform, useShortcut, useShortcutDefinition } from '@/lib/shortcuts/hooks';
import { chordMatches } from '@/lib/shortcuts/keys';
import { shortcutChords } from '@/lib/shortcuts/registry';
import {
  cacheWorkspaceResources,
  uploadWorkspaceResources,
} from '@/lib/upload-workspace-resources';
import { useConnectionSettings } from '@/providers/connection-provider';
import { t } from '@lingui/core/macro';
import type { CodeAttachment } from './code-conversation-adapter';
import {
  threadBlocker,
  threadEngine,
  withEngineCommands,
  type CodeEngineCommand,
} from './code-engine';
import {
  isTerminalConflict,
  terminalExplanation,
  terminalLease,
  useTerminalConflict,
} from './code-interactive';

const CODE_BEHAVIOR: ComposerBehaviorChoices = {
  modes: [],
  approvals: ['ask', 'auto-edits', 'bypass'],
};
const NO_SUMMONS = summonTargetsSchema.parse({});
const noopAsync = async () => undefined;

/** The Agent composer and response dock driven by a Code thread. */
export function CodeThreadComposer(props: {
  centered: boolean;
  session: CodeSessionRecord;
  engines: readonly CodeEngineStatus[];
  engineCommands: readonly CodeEngineCommand[];
  stream: UseCodeSessionStreamResult;
  updateConfig: (patch: UpdateCodeConfigInput) => Promise<void>;
  onHeightChange?: (height: number) => void;
  onOpenReference?: (reference: WorkspaceReference) => void;
}) {
  const { centered, session, engineCommands, stream, updateConfig } = props;
  const { settings } = useConnectionSettings();
  const { id: sessionId, workspace_id: workspaceId } = session;
  const draft = useComposerDraft(sessionId, { persist: true, endpoint: settings.endpoint });
  const value = useComposerDraftValue(draft);
  const leased = Boolean(terminalLease(session.metadata?.code));
  const { notify, reject, report } = useTerminalConflict();
  const modelChange = useMutation({
    mutationFn: updateConfig,
    networkMode: 'always',
    onError: notify,
  });
  const [focusRequestKey, focusComposer] = useReducer((key: number) => key + 1, 0);
  const platform = useKeyPlatform();
  const focusShortcut = useShortcutDefinition('composer-focus');
  useShortcut('model-picker', () => toast.info(terminalExplanation()), {
    enabled: leased,
    allowInTextField: true,
  });
  const repository = useRepository();
  const queryClient = useQueryClient();
  const models = useCodeModelOptions(session);
  const queue = useComposerQueue({ sessionId, workspaceId, reconcileTurnMode: noopAsync });
  const configuredEffort = session.metadata?.code?.engine_options?.effort;
  const effort = typeof configuredEffort === 'string' ? configuredEffort : undefined;
  const commands = useSessionCommands(sessionId, workspaceId);
  const menu = useMemo(
    () => withEngineCommands(commands.commands, engineCommands),
    [commands.commands, engineCommands],
  );
  const upload = async (files: Parameters<typeof uploadWorkspaceResources>[0]['files']) => {
    const { resources } = await uploadWorkspaceResources({ files, repository, workspaceId });
    cacheWorkspaceResources(queryClient, settings.endpoint, workspaceId, resources);
    return resources.map(
      (r): CodeAttachment => ({
        id: r.id,
        type: 'resource',
        resource_id: r.id,
        resource_revision: String(r.revision),
        workspace_id: workspaceId,
        name: r.name,
        media_type: r.detected_mime || r.claimed_mime || 'image/*',
      }),
    );
  };
  const engine = threadEngine(session, props.engines);
  const error = modelChange.error;
  const reason = error instanceof Error ? error.message : String(error);
  const blocker = leased
    ? terminalExplanation()
    : modelChange.isError && !isTerminalConflict(error)
      ? t`Choose a model again. The change failed: ${reason}`
      : threadBlocker(session, engine);
  const images = Boolean(engine?.supports_images && models.selected?.modalities?.includes('image'));
  const modelRef = {
    provider_id: session.model?.provider_id ?? '',
    model_id: session.model?.model_id ?? '',
  };

  return (
    <fieldset
      disabled={leased}
      onKeyDownCapture={(event) => {
        // Decision cards stop Escape before the global composer shortcut sees it.
        if (
          focusShortcut &&
          event.target instanceof Element &&
          event.target.closest('[data-ask-kind]') &&
          shortcutChords(focusShortcut, platform).some((chord) => chordMatches(chord, event))
        ) {
          event.preventDefault();
          event.stopPropagation();
          focusComposer();
        }
      }}
      className={
        centered
          ? 'relative mx-auto flex max-h-full w-full max-w-4xl flex-col [--conversation-column-left:0px] [--conversation-column-right:0px]'
          : 'pointer-events-none absolute inset-0 z-20 flex min-h-0 min-w-0 flex-col justify-end'
      }
    >
      <ClioComposer
        autoFocus={!leased}
        attachmentAccept="image/*"
        attachments={images}
        behaviorChoices={CODE_BEHAVIOR}
        commands={menu.commands}
        commandsState={commands.commandsState}
        confirmationPolicy={session.approval_mode}
        contextReferences
        disabled={leased || !stream.ready || modelChange.isPending}
        effort={effort}
        focusRequestKey={focusRequestKey}
        model={models.selected?.id ?? session.model?.model_id}
        modelCatalogStatus={models.catalogStatus}
        modelOptions={models.options}
        onBehaviorChange={(b) =>
          updateConfig({
            approval_mode: b.confirmation_policy,
            ...(b.reasoning_effort !== undefined &&
              b.reasoning_effort !== effort && { engine_options: { effort: b.reasoning_effort } }),
          }).catch(reject)
        }
        onCommand={async ({ commandId, input }) => {
          if (blocker) throw new Error(blocker);
          const name = menu.engineIds.get(commandId);
          if (name === undefined) return commands.run({ commandId, input }).catch(reject);
          if (stream.isRunning) throw new Error(t`The engine runs its commands between turns.`);
          await stream.sendPrompt(`/${name} ${input}`.trim()).catch(reject);
        }}
        onHeightChange={props.onHeightChange}
        onModelChange={(o) => {
          if (!leased) modelChange.mutate({ provider_id: o.providerId, model_id: o.id });
        }}
        onOpenReference={props.onOpenReference}
        onRetryModelCatalog={models.retry}
        onStop={() => void stream.cancelTurn().catch(report)}
        onSubmit={async ({ behavior, delivery, files, text }) => {
          if (blocker) throw new Error(blocker);
          if (files.length && delivery !== 'start')
            throw new Error(t`Images go with a new prompt. Send them when the turn ends.`);
          if (delivery === 'queued') await queue.enqueue(text, behavior, modelRef).catch(reject);
          else if (delivery === 'steer') {
            const res = await stream.sendSteer(text).catch(reject);
            if (!res.accepted) throw new Error(res.detail || t`The service rejected it.`);
          } else
            await stream.sendPrompt(text, files.length ? await upload(files) : []).catch(reject);
        }}
        pendingInteractions={
          <>
            {blocker ? (
              <p className="mb-2 rounded-md bg-card px-3 py-2 text-ui" role="status">
                {leased ? (
                  blocker
                ) : (
                  <span className="text-warning">{t`This thread cannot run a turn: ${blocker}`}</span>
                )}
              </p>
            ) : null}
            {!leased && (
              <ClioPendingInteractions
                error={stream.interactionsError}
                interactions={stream.pendingInteractions}
                onFocusComposer={focusComposer}
                onResponse={stream.respondInteraction}
                thread
                viewedSessionId={sessionId}
              />
            )}
          </>
        }
        onReferencesChange={draft.onReferencesChange}
        onValueChange={draft.onValueChange}
        placeholder={
          leased ? t`Read only` : centered ? t`Describe a change or ask about the code` : undefined
        }
        references={draft.references}
        provider={models.selected?.providerId ?? session.model?.provider_id}
        queuePaused={session.metadata?.composer_queue_paused === true}
        sessionId={sessionId}
        state={stream.isRunning ? 'running' : 'completed'}
        summonTargets={NO_SUMMONS}
        variant="docked"
        value={value}
        workspaceId={codeWorkbenchId(sessionId)}
        {...queue.composerProps}
      />
    </fieldset>
  );
}
