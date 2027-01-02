import type { RunState } from '@clio/core/v3';
import { ArrowLeftIcon, BotIcon } from 'lucide-react';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { toast } from 'sonner';
import { Button } from '@clio/view-kit/react/button';
import { useComposerDraft, useComposerDraftValue } from '@/hooks/use-composer-draft';
import { useRepository } from '@/hooks/use-repository';
import { connectionScope } from '@/lib/connection-scope';
import { FollowupSend } from '@/lib/followup-send';
import { useConnectionSettings } from '@/providers/connection-provider';
import { ClioComposer } from './composer';
import type { ClioComposerProps } from './composer-types';
import { t } from '@lingui/core/macro';

export interface ChildSessionComposerProps {
  sessionId: string;
  parentSessionId: string;
  workspaceId: string;
  state: RunState;
  variant?: 'docked' | 'welcome';
  provider?: string;
  model?: string;
  effort?: string;
  modelOptions?: ClioComposerProps['modelOptions'];
  pendingInteractions?: ReactNode;
  returnToParent?: {
    parentTitle: string;
    onReturn: () => void;
  };
  onHeightChange?: (height: number) => void;
  onStop?: () => void;
}

/**
 * Shared ClioComposer wired to a child/subagent session with per-target
 * FollowupSend idempotency and parent-session verification.
 */
export function ChildSessionComposer(props: ChildSessionComposerProps) {
  const { settings } = useConnectionSettings();
  const connection = connectionScope(settings);
  const scope = JSON.stringify([
    connection,
    props.workspaceId,
    props.parentSessionId,
    props.sessionId,
  ]);
  return <ScopedChildComposer {...props} connection={connection} key={scope} scope={scope} />;
}

function ScopedChildComposer({
  sessionId,
  parentSessionId,
  workspaceId,
  state,
  variant = 'welcome',
  provider,
  model,
  effort,
  modelOptions,
  pendingInteractions,
  returnToParent,
  onHeightChange,
  onStop,
  connection,
  scope,
}: ChildSessionComposerProps & {
  connection: string;
  scope: string;
}) {
  const repository = useRepository();
  const draft = useComposerDraft(sessionId, connection);
  const value = useComposerDraftValue(draft);
  const [send] = useState(() => new FollowupSend(scope));
  const [sending, setSending] = useState(false);
  const lifetime = useRef<AbortController | undefined>(undefined);

  useLayoutEffect(() => {
    const controller = new AbortController();
    lifetime.current = controller;
    return () => controller.abort();
  }, []);

  const banner = returnToParent ? (
    <div
      className="mx-auto flex w-full max-w-4xl min-w-0 flex-col gap-2 rounded-xl border border-border/60 bg-card/85 px-3 py-2 backdrop-blur-md sm:flex-row sm:items-center"
      data-slot="child-session-return-bar"
    >
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
          <BotIcon aria-hidden="true" className="size-3.5" />
        </span>
        <p className="truncate text-xs text-muted-foreground">
          {state === 'running' || state === 'queued'
            ? t`Delegated conversation: steer this agent while it works.`
            : t`Delegated conversation: send a follow-up to continue with this agent.`}
        </p>
      </div>
      <Button
        aria-label={t`Return to parent conversation ${returnToParent.parentTitle}`}
        className="h-auto min-h-7 w-full shrink-0 py-1 whitespace-normal text-balance sm:w-auto"
        data-hint={t`Return to ${returnToParent.parentTitle}`}
        onClick={returnToParent.onReturn}
        size="sm"
        type="button"
        variant="outline"
      >
        <ArrowLeftIcon aria-hidden="true" />
        {t`Return to parent`}
      </Button>
    </div>
  ) : null;

  const combinedInteractions =
    banner || pendingInteractions ? (
      <div className="flex w-full min-w-0 flex-col gap-2">
        {pendingInteractions}
        {banner}
      </div>
    ) : undefined;

  return (
    <ClioComposer
      annotations={draft.annotations}
      attachments={false}
      contextReferences={false}
      disabled={sending}
      effort={effort}
      model={model}
      modelOptions={modelOptions}
      onAnnotationsChange={draft.onAnnotationsChange}
      onHeightChange={variant === 'docked' ? onHeightChange : undefined}
      onReferencesChange={draft.onReferencesChange}
      onStop={onStop ?? (() => void repository.cancelSession(sessionId))}
      onSubmit={async (submission) => {
        const controller = lifetime.current;
        if (!controller || controller.signal.aborted) return;
        const text = submission.text.trim();
        const comments = submission.references.filter(({ type }) => type === 'comment_session');
        if (!text && !comments.length) return;
        const childDraftSubmission = draft.picks.draft?.captureSubmission?.(text);
        setSending(true);
        try {
          const session = await repository.session(sessionId, workspaceId, controller.signal);
          if (controller.signal.aborted) return;
          if (
            session.id !== sessionId ||
            session.workspace_id !== workspaceId ||
            session.parent_session_id !== parentSessionId ||
            session.archived
          ) {
            throw new Error(t`This child conversation is no longer available under this parent.`);
          }
          const result = await repository.submitMessage(
            sessionId,
            send.prepare(text, session, comments),
            controller.signal,
          );
          if (controller.signal.aborted) return;
          send.accepted();
          childDraftSubmission?.clearIfUnchanged();
          if (result.state === 'pending_steer') {
            toast.message(t`Follow-up will join the running conversation`);
          } else if (result.state === 'queued') {
            toast.message(t`Follow-up queued`);
          }
        } finally {
          childDraftSubmission?.release();
          if (!controller.signal.aborted) setSending(false);
        }
      }}
      onValueChange={draft.onValueChange}
      pendingInteractions={combinedInteractions}
      picks={draft.picks}
      placeholder={
        state === 'running' || state === 'queued'
          ? t`Send a follow-up to steer this agent…`
          : t`Ask about a finding or give a follow-up…`
      }
      provider={provider}
      references={draft.references}
      sending={sending}
      sessionId={sessionId}
      state={state}
      value={value}
      variant={variant}
      workspaceId={workspaceId}
    />
  );
}
