import { queryKeys } from '@/lib/query-keys';
import { invalidateQueriesInBackground } from '@/lib/query-invalidation';
import { SETTING_KEYS } from '@/lib/session-settings';
import { ACTIVE_SESSION_POLL_MS } from '@/lib/runtime-limits';
import { livePollInterval, useLiveStreamHealthy } from './use-live-poll-interval';
import { SendIdentities, sendFingerprint } from '@/lib/send-identity';
import { openWithCaret } from '@/components/clio/use-composer-focus';
import { giveDraftTabs } from '@/components/clio/workbench-tab-storage';
import { keepCanvasMaximized } from '@/components/clio/use-workbench-maximize';
import { composerDraftStorageKey, writeComposerDraftForStorageKey } from './use-composer-draft';
import {
  CommandResultType,
  emptyAgentDelta,
  type StopChildren,
  type UnattendedTrust,
} from '@clio/core/v3';
import type {
  ComposerMessagePart,
  MessageBehavior,
  MessageDelivery,
  PendingInteraction,
  PendingInteractionResponse,
  Session,
  SubagentRun,
  WorkspaceResource,
  AgentDelta,
} from '@clio/core/v3';
import { MutationObserver, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  SESSION_MODE_PATCHES,
  type SessionBehaviorPatch,
} from '@/components/clio/session-behavior-options';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useLiveStore } from '@/store/live-store';
import { useRepository } from './use-repository';
import { useStableCallback } from './use-stable-callback';
import { useActionCard } from './use-action-card';
import {
  uploadWorkspaceResources,
  type ResourceUploadProgress,
  type UploadableFilePart,
  type WorkspaceResourceUploadResult,
} from '@/lib/upload-workspace-resources';
import { respondToLegacyInteraction } from '@/lib/pending-interaction-contract';
import { rememberWorkspaceRoute } from '@/lib/workspace-route-memory';
import { connectionScope } from '@/lib/connection-scope';
import type { DraftBrowserPageState } from '@/lib/html-in-browser';
import {
  useConnectionActionOrigin,
  type ConnectionActionOrigin,
} from './use-connection-action-origin';

interface SessionMutationOrigin extends ConnectionActionOrigin {
  interactionRootSessionId?: string;
  sessionId: string;
  workspaceId: string;
}

interface UseSessionMutationsInput {
  openSubagent?: (subagent: SubagentRun, target: 'canvas') => void;
  activeModel?: string;
  activeProvider?: string;
  session?: Session;
  sessionId: string;
  workspaceId: string;
  /** A presentation-only entry composer materializes a session on first send. */
  createOnSend?: boolean;
  /** The agent a session created on first send runs; omitted uses the service default. */
  draftAgentRef?: string;
  /** Plugin changes made to the draft's agent before the first message. */
  draftAgentDelta?: AgentDelta;
  interactionRootSessionId?: string;
  supportsUnifiedInteractions?: boolean;
}

export interface SessionSendInput {
  text: string;
  references?: ComposerMessagePart[];
  files?: UploadableFilePart[];
  provider?: string;
  model?: string;
  delivery: MessageDelivery | 'queued';
  behavior: MessageBehavior;
  onUploadProgress?: (progress: ResourceUploadProgress) => void;
  /** The pending agent question this message answers (its attachments included). */
  answersQuestionId?: string;
  /** Task questions deliver their answer directly, including authorized resources. */
  answersQuestionTask?: boolean;
  /** Turn long-term memory off for the conversation this send creates. */
  memoryOff?: boolean;
  /** SPOTTER review's fleet model (`<account>/<model>`) for the conversation this send creates. */
  spotterModel?: string;
  /** What answers when a plugin needs trust and nobody is asked, in the conversation this send creates. */
  unattendedTrust?: UnattendedTrust;
}

function sessionModeForExecution(
  executionMode: MessageBehavior['execution_mode'],
): Exclude<Session['mode'], 'unknown'> {
  if (executionMode === 'plan') return 'plan';
  if (executionMode === 'deep_research') return 'architect';
  return 'edit';
}

/** Owns session-changing operations and their authoritative query reconciliation. */
export function useSessionMutations({
  openSubagent,
  activeModel,
  activeProvider,
  session,
  sessionId,
  workspaceId,
  createOnSend = false,
  draftAgentRef,
  draftAgentDelta,
  interactionRootSessionId = sessionId,
  supportsUnifiedInteractions = false,
}: UseSessionMutationsInput) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const repository = useRepository();
  const { settings } = useConnectionSettings();
  const {
    scope,
    captureOrigin: captureConnectionOrigin,
    isOriginConnection,
    canInvalidateEndpointCache,
  } = useConnectionActionOrigin();
  const replaceSnapshots = useLiveStore((state) => state.replaceSnapshots);

  // Uploads outlive a single request: they chunk bytes and then wait for the
  // service to register the resource. Leaving the session must end that wait
  // rather than leave it polling against a session nobody is looking at.
  const uploadController = useRef<AbortController | null>(null);
  const preparedUploads = useRef(new Map<string, Promise<WorkspaceResourceUploadResult>>());
  const draftSession = useRef<Promise<Session> | null>(null);
  const draftClaimed = useRef(false);
  const draftAgent = useRef('');
  const draftUploads = useRef(new Map<string, string>());
  useEffect(() => {
    draftSession.current = null;
    draftClaimed.current = false;
    draftAgent.current = '';
  }, [scope]);
  useEffect(() => {
    const controller = new AbortController();
    uploadController.current = controller;
    const cache = preparedUploads.current;
    const sessionSegment = `\u0000${sessionId}\u0000`;
    return () => {
      controller.abort();
      if (uploadController.current === controller) uploadController.current = null;
      for (const key of cache.keys()) {
        if (key.includes(sessionSegment)) cache.delete(key);
      }
    };
  }, [sessionId]);

  // Pending-steer events on the live stream invalidate this read.
  const streamHealthy = useLiveStreamHealthy();
  const pendingSteers = useQuery({
    enabled: Boolean(sessionId),
    queryFn: ({ signal }) => repository.pendingSteers(sessionId, signal),
    queryKey: queryKeys.pendingSteers(settings.endpoint, scope, sessionId),
    // Read only as data; the transcript that reads it is absent on the welcome screen.
    notifyOnChangeProps: ['data'],
    refetchInterval:
      session?.state === 'running'
        ? livePollInterval(ACTIVE_SESSION_POLL_MS, streamHealthy)
        : false,
  });

  const captureMutationOrigin = (): SessionMutationOrigin => ({
    ...captureConnectionOrigin(),
    interactionRootSessionId,
    sessionId,
    workspaceId,
  });
  const invalidateSessionReads = (
    transcript: boolean,
    target: SessionMutationOrigin = captureMutationOrigin(),
  ) => {
    invalidateQueriesInBackground(queryClient, [
      queryKeys.queuedMessages(target.endpoint, target.scope, target.sessionId),
      queryKeys.pendingSteers(target.endpoint, target.scope, target.sessionId),
      queryKeys.workspaceResources(target.endpoint, target.scope, target.workspaceId),
      // A queued message joins the queue, not the conversation.
      ...(transcript ? [queryKeys.transcript(target.scope, target.sessionId)] : []),
      ...(canInvalidateEndpointCache(target) ? [queryKeys.allSessionReads(target.endpoint)] : []),
    ]);
  };

  const prepareFiles = useCallback(
    async (
      files: readonly UploadableFilePart[],
      onProgress?: (progress: ResourceUploadProgress) => void,
      signal?: AbortSignal,
      origin: SessionMutationOrigin = {
        ...captureConnectionOrigin(),
        interactionRootSessionId,
        sessionId,
        workspaceId,
      },
    ): Promise<WorkspaceResourceUploadResult> => {
      const originKey = queryKeys.workspaceResources(
        origin.endpoint,
        origin.scope,
        origin.workspaceId,
      );
      const uploadsForFiles = files.map((file) => {
        const cacheKey = `${origin.scope}\u0000${origin.workspaceId}\u0000${origin.sessionId}\u0000${file.url}`;
        let pending = preparedUploads.current.get(cacheKey);
        if (!pending) {
          const controller = uploadController.current;
          if (!controller || controller.signal.aborted) {
            throw new Error('The attachment upload is no longer active for this session.');
          }
          const uploadSignal = signal
            ? AbortSignal.any([controller.signal, signal])
            : controller.signal;
          let uploadId = draftUploads.current.get(cacheKey);
          if (!uploadId) {
            uploadId = `draft-${Date.now()}-${Math.random().toString(36).slice(2)}`;
            draftUploads.current.set(cacheKey, uploadId);
          }
          pending = uploadWorkspaceResources({
            files: [{ ...file, clientUploadId: uploadId, pendingAttachment: true }],
            onProgress,
            repository,
            signal: uploadSignal,
            workspaceId: origin.workspaceId,
          })
            .then((result) => {
              queryClient.setQueryData<WorkspaceResource[]>(originKey, (current = []) => {
                const byId = new Map(current.map((resource) => [resource.id, resource]));
                for (const resource of result.resources) byId.set(resource.id, resource);
                return [...byId.values()];
              });
              void queryClient.invalidateQueries({ queryKey: originKey });
              return result;
            })
            .catch((error: unknown) => {
              preparedUploads.current.delete(cacheKey);
              throw error;
            });
          preparedUploads.current.set(cacheKey, pending);
        }
        return pending;
      });
      const results = await Promise.all(uploadsForFiles);
      return {
        parts: results.flatMap((result) => result.parts),
        resources: results.flatMap((result) => result.resources),
      };
    },
    [
      captureConnectionOrigin,
      interactionRootSessionId,
      queryClient,
      repository,
      sessionId,
      workspaceId,
    ],
  );

  const discardFiles = useCallback(
    async (files: readonly UploadableFilePart[]) => {
      const origin = {
        ...captureConnectionOrigin(),
        interactionRootSessionId,
        sessionId,
        workspaceId,
      };
      let discarded = false;
      for (const file of files) {
        const key = `${origin.scope}\u0000${origin.workspaceId}\u0000${origin.sessionId}\u0000${file.url}`;
        const uploadId = draftUploads.current.get(key);
        if (!uploadId) continue;
        await repository.discardResourceUpload(origin.workspaceId, uploadId);
        preparedUploads.current.delete(key);
        draftUploads.current.delete(key);
        discarded = true;
      }
      if (!discarded) return;
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.workspaceResources(origin.endpoint, origin.scope, origin.workspaceId),
        }),
        ...(canInvalidateEndpointCache(origin)
          ? [
              queryClient.invalidateQueries({
                queryKey: queryKeys.workspaceFiles(origin.endpoint, origin.workspaceId),
              }),
            ]
          : []),
      ]);
    },
    [
      canInvalidateEndpointCache,
      captureConnectionOrigin,
      interactionRootSessionId,
      queryClient,
      repository,
      sessionId,
      workspaceId,
    ],
  );

  // A draft becomes one session, whether its first action is a message or a command.
  // Retain a successful creation across failed sends/retries; concurrent
  // submits share the same creation rather than minting extra sessions.
  const materializeDraft = (
    fields: Omit<Parameters<typeof repository.createSession>[0], 'workspace_id' | 'title'>,
  ): Promise<Session> => {
    const controller = uploadController.current;
    if (!controller || controller.signal.aborted)
      return Promise.reject(new Error('This draft is no longer open.'));
    if (!draftSession.current) draftAgent.current = draftAgentKey();
    draftSession.current ??= repository
      .createSession({
        workspace_id: workspaceId,
        // i18n-ignore: the placeholder title the service recognizes and replaces with a derived one
        title: 'New conversation',
        ...fields,
        ...(draftAgentRef ? { agent_ref: draftAgentRef } : {}),
        ...(draftAgentDelta && draftAgentDelta.add.length + draftAgentDelta.remove.length
          ? { agent_delta: draftAgentDelta }
          : {}),
      })
      .catch((error: unknown) => {
        draftSession.current = null;
        throw error;
      });
    return draftSession.current;
  };
  const draftAgentKey = () =>
    JSON.stringify([
      draftAgentRef ?? '',
      draftAgentDelta?.add ?? [],
      draftAgentDelta?.remove ?? [],
    ]);

  // Source work can claim the draft before its first message (the draft owns
  // that work). The first message, command or page then brings the claimed
  // conversation up to the draft's current model, behavior and agent.
  const draftTarget = async (fields: Parameters<typeof materializeDraft>[0]): Promise<Session> => {
    const claimed = draftClaimed.current;
    const target = await materializeDraft(fields);
    if (!claimed) return target;
    const { provider_id, model_id, mode, routing_mode, approval_mode, spotter_model } = fields;
    const patch = Object.fromEntries(
      Object.entries({
        provider_id,
        model_id,
        mode,
        routing_mode,
        approval_mode,
        spotter_model,
      }).filter(([, value]) => value !== undefined),
    );
    const updated = Object.keys(patch).length
      ? await repository.updateSession(target.id, patch)
      : target;
    if (draftAgentKey() !== draftAgent.current) {
      await repository.updateSessionAgent(target.id, {
        ...(draftAgentRef ? { ref: draftAgentRef } : {}),
        delta: draftAgentDelta ?? emptyAgentDelta,
      });
      draftAgent.current = draftAgentKey();
    }
    return updated;
  };
  /** Materializes the draft as the conversation that owns source work started from it. */
  const claimDraft = useStableCallback(async (): Promise<string> => {
    const target = await materializeDraft(
      activeProvider && activeModel ? { provider_id: activeProvider, model_id: activeModel } : {},
    );
    draftClaimed.current = true;
    return target.id;
  });

  const sendIdentities = useRef(new SendIdentities());
  const sendOwnerKey = (ownerScope: string, ownerWorkspaceId: string, ownerSessionId: string) =>
    `${ownerScope}\0${ownerWorkspaceId}\0${ownerSessionId}`;
  const reconcileTurnMode = async (
    behavior: MessageBehavior,
    target = session,
    origin = captureConnectionOrigin(),
  ) => {
    if (!target) return;
    const mode = sessionModeForExecution(behavior.execution_mode);
    const patch = SESSION_MODE_PATCHES[mode];
    if (
      target.mode === patch.mode &&
      (patch.routing_mode === undefined || target.routing_mode === patch.routing_mode)
    ) {
      return;
    }
    const updated = await repository.updateSession(target.id, patch);
    if (isOriginConnection(origin)) {
      replaceSnapshots({
        sessions: { ...useLiveStore.getState().entities.sessions, [updated.id]: updated },
      });
    }
  };
  // What every delivery needs first: the route, a retry-stable identity and the
  // message parts, with any attachments uploaded.
  const prepareSend = async (
    value: SessionSendInput,
    owner: string,
    origin: SessionMutationOrigin,
  ) => {
    let provider = value.provider ?? activeProvider;
    let model = value.model ?? activeModel;
    if (!provider || !model) {
      // A send clicked right after an out-of-band defaults/LM change can beat
      // the SSE invalidation refetch. Re-read authoritative defaults once before
      // refusing so valid server defaults work immediately while genuinely
      // unconfigured setups still refuse cleanly.
      const freshDefaults = await queryClient
        .fetchQuery({
          queryKey: queryKeys.sessionDefaults(origin.endpoint, origin.scope),
          queryFn: ({ signal }) => repository.sessionDefaults(signal),
          staleTime: 0,
        })
        .catch(() => undefined);
      if (freshDefaults?.provider_id && freshDefaults.model_id) {
        provider = freshDefaults.provider_id;
        model = freshDefaults.model_id;
      } else {
        const freshConfig = await queryClient
          .fetchQuery({
            queryKey: queryKeys.languageModelConfiguration(origin.endpoint, origin.scope),
            queryFn: ({ signal }) => repository.languageModelConfiguration(signal),
            staleTime: 0,
          })
          .catch(() => undefined);
        if (freshConfig?.provider_id && freshConfig.model) {
          provider = freshConfig.provider_id;
          model = freshConfig.model;
        }
      }
      if (provider && model) {
        void queryClient.invalidateQueries({
          queryKey: queryKeys.providerCatalog(origin.endpoint, origin.scope),
        });
      }
    }
    if (!provider || !model) throw new Error('Choose an available provider and model.');
    const identity = sendIdentities.current.forSend(sendFingerprint(value), owner);

    const uploaded = value.files?.length
      ? await prepareFiles(value.files, value.onUploadProgress, undefined, origin)
      : { parts: [] as ComposerMessagePart[], resources: [] };
    const text = value.text.trim();
    const parts: ComposerMessagePart[] = [
      ...(text ? [{ text, type: 'text' as const }] : []),
      ...(value.references ?? []),
      ...uploaded.parts,
    ];
    if (parts.length === 0) throw new Error('Write a message or attach a resource.');
    return { identity, parts, route: { model_id: model, provider_id: provider } };
  };
  const queuedMessageInput = (
    value: SessionSendInput,
    { identity, parts, route }: Awaited<ReturnType<typeof prepareSend>>,
  ) => ({
    behavior: value.behavior,
    client_message_id: identity.clientMessageId,
    idempotency_key: identity.idempotencyKey,
    model: route,
    parts,
    ...(value.answersQuestionId
      ? { metadata: { answers_question_id: value.answersQuestionId } }
      : {}),
  });

  function openStartedSession(
    created: Session,
    controller: AbortController | null,
    state?: Record<string, unknown>,
  ) {
    // The new conversation is its own family and the newest row of its workspace's rail.
    queryClient.setQueryData<Session[]>(queryKeys.sessionFamily(settings.endpoint, created.id), [
      created,
    ]);
    invalidateQueriesInBackground(queryClient, [
      queryKeys.key('session-pages', settings.endpoint, created.workspace_id),
    ]);
    // A submitted turn may finish after navigation. Preserve its real session,
    // but never pull the person back from Settings or another conversation.
    if (!controller || controller.signal.aborted) return;
    rememberWorkspaceRoute(settings.endpoint, workspaceId, created.id, connectionScope(settings));
    if (createOnSend) {
      giveDraftTabs(workspaceId, created.id);
      keepCanvasMaximized(created.id);
    }
    void navigate(
      `/workspaces/${encodeURIComponent(workspaceId)}/sessions/${encodeURIComponent(created.id)}`,
      { replace: true, ...(state ? { state } : {}) },
    );
  }

  const send = useMutation({
    mutationKey: [...queryKeys.sessionAction(settings.endpoint, sessionId, 'send'), scope] as const,
    onMutate: captureMutationOrigin,
    mutationFn: async (value: SessionSendInput) => {
      const origin = captureMutationOrigin();
      const owner = sendOwnerKey(origin.scope, origin.workspaceId, origin.sessionId);
      const prepared = await prepareSend(value, owner, origin);
      const { identity, parts, route } = prepared;
      const controller = uploadController.current;
      let target = session;
      if (!sessionId && createOnSend) {
        target = await draftTarget({
          // The created session carries the turn's model, so the open
          // conversation names it before the first turn reports back.
          ...route,
          mode: sessionModeForExecution(value.behavior.execution_mode),
          routing_mode: value.behavior.execution_mode === 'deep_research' ? 'experts' : 'auto',
          approval_mode: value.behavior.confirmation_policy,
          ...(value.spotterModel ? { spotter_model: value.spotterModel } : {}),
        });
        if (value.memoryOff) await repository.turnMemoryOff(target.id);
        if (value.unattendedTrust)
          await repository.updateSessionSettings(target.id, {
            [SETTING_KEYS.unattendedTrust]: value.unattendedTrust,
          });
      }
      const targetId = sessionId || target?.id;
      if (!targetId) throw new Error('Open a conversation before sending.');
      if (value.answersQuestionId && value.answersQuestionTask) {
        const result = await repository.answerQuestion(targetId, value.answersQuestionId, {
          answer: value.text,
          parts,
        });
        sendIdentities.current.accepted(identity, owner);
        return result;
      }
      if (value.delivery === 'queued') {
        const result = await repository.createQueuedMessage(
          targetId,
          queuedMessageInput(value, prepared),
        );
        sendIdentities.current.accepted(identity, owner);
        if (!sessionId && target) openStartedSession(target, controller);
        return result;
      }
      if (value.delivery === 'start') await reconcileTurnMode(value.behavior, target, origin);
      const result = await repository.submitMessage(targetId, {
        behavior: value.behavior,
        client_message_id: identity.clientMessageId,
        delivery: value.delivery,
        idempotency_key: identity.idempotencyKey,
        model: route,
        parts,
        ...(value.answersQuestionId
          ? {
              metadata: {
                answers_question_id: value.answersQuestionId,
              },
            }
          : {}),
      });
      sendIdentities.current.accepted(identity, owner);
      if (!sessionId && target) openStartedSession(target, controller);
      return result;
    },
    onSettled: (_result, _error, value, origin) => {
      const target = origin ?? captureMutationOrigin();
      const targetSessionId = target.sessionId || sessionId;
      const targetOrigin: SessionMutationOrigin = {
        ...target,
        sessionId: targetSessionId,
      };
      const targetInteractionRoot = target.interactionRootSessionId ?? interactionRootSessionId;
      invalidateSessionReads(value.delivery !== 'queued' || !targetSessionId, targetOrigin);
      if (value.answersQuestionId) {
        invalidateQueriesInBackground(queryClient, [
          queryKeys.pendingInteractions(targetOrigin.scope, targetInteractionRoot),
          queryKeys.pendingQuestions(targetOrigin.scope),
        ]);
      }
    },
  });

  // Adding to an open conversation's queue runs outside the page's send state:
  // nothing observes it here, so the page and its transcript don't re-render.
  // The composer follows it by key (`queryKeys.queueSend`).
  const queueMessage = useStableCallback((value: SessionSendInput) => {
    const origin = captureMutationOrigin();
    const owner = sendOwnerKey(origin.scope, origin.workspaceId, origin.sessionId);
    return new MutationObserver(queryClient, {
      mutationKey: queryKeys.queueSend(origin.endpoint, origin.scope, origin.sessionId),
      mutationFn: async (input: SessionSendInput) => {
        const prepared = await prepareSend(input, owner, origin);
        const result = await repository.createQueuedMessage(
          origin.sessionId,
          queuedMessageInput(input, prepared),
        );
        sendIdentities.current.accepted(prepared.identity, owner);
        return result;
      },
      onSettled: () =>
        invalidateQueriesInBackground(queryClient, [
          queryKeys.queuedMessages(origin.endpoint, origin.scope, origin.sessionId),
          ...(value.files?.length
            ? [queryKeys.workspaceResources(origin.endpoint, origin.scope, origin.workspaceId)]
            : []),
        ]),
    }).mutate(value);
  });
  /** The composer's send: a queued follow-up joins the queue without touching the page. */
  const sendMessage = useStableCallback(
    (value: SessionSendInput): Promise<unknown> =>
      value.delivery === 'queued' && sessionId && !value.answersQuestionId
        ? queueMessage(value)
        : send.mutateAsync(value),
  );

  // A command chosen in a draft runs in the conversation it starts, then opens it.
  const runDraftCommand = useMutation({
    mutationKey: queryKeys.sessionAction(settings.endpoint, sessionId, 'runDraftCommand'),
    mutationFn: async ({ commandId, input }: { commandId: string; input: string }) => {
      const controller = uploadController.current;
      const target = await draftTarget({
        ...(activeProvider && activeModel
          ? { provider_id: activeProvider, model_id: activeModel }
          : {}),
      });
      const result = await repository.dispatchCommand(target.id, commandId, input);
      const answer = result.result;
      // What it wrote for the person, or, when a behavior stopped it, what they typed.
      const text =
        answer?.type === CommandResultType.draft
          ? answer.text
          : answer?.type === CommandResultType.refused
            ? `/${commandId.replace(/^\//u, '')} ${input}`.trim()
            : '';
      if (text) {
        const box = composerDraftStorageKey(connectionScope(settings), target.id);
        writeComposerDraftForStorageKey(box, text, []);
        openWithCaret(target.id);
      }
      openStartedSession(target, controller);
      return result;
    },
  });

  // A new conversation's Browser address: the person's page starts the conversation
  // (no message needed), opens in it, and shows as its Browser tab there.
  const openDraftBrowserPage = useStableCallback(async (url: string): Promise<void> => {
    const controller = uploadController.current;
    const target = await draftTarget({
      ...(activeProvider && activeModel
        ? { provider_id: activeProvider, model_id: activeModel }
        : {}),
    });
    const page = await repository.openBrowserPage(target.id, url);
    // A page still opening has no title or host yet: its tab names the typed address.
    let typedHost = '';
    try {
      typedHost = new URL(url).host;
    } catch {
      // An address without a scheme keeps the page's own label.
    }
    const browserPage: DraftBrowserPageState = {
      scope: connectionScope(settings),
      pageId: page.id,
      sessionId: target.id,
      label: page.title || page.host || typedHost || page.label,
    };
    openStartedSession(target, controller, { browserPage });
  });

  const cancelPendingSteer = useMutation({
    mutationKey: [
      ...queryKeys.sessionAction(settings.endpoint, sessionId, 'cancelPendingSteer'),
      scope,
    ] as const,
    onMutate: captureMutationOrigin,
    mutationFn: (messageId: string) => repository.cancelPendingSteer(sessionId, messageId),
    onSuccess: (_result, _variables, origin) => invalidateSessionReads(true, origin),
  });

  const cancel = useMutation({
    mutationKey: [
      ...queryKeys.sessionAction(settings.endpoint, sessionId, 'cancel'),
      scope,
    ] as const,
    onMutate: captureMutationOrigin,
    mutationFn: (children?: StopChildren) =>
      repository.cancelSession(sessionId, undefined, children),
    onSuccess: (_result, _variables, origin) => invalidateSessionReads(true, origin),
  });

  const retry = useMutation({
    mutationKey: queryKeys.sessionAction(settings.endpoint, sessionId, 'retry'),
    mutationFn: (messageId: string) =>
      repository.retryTurn(sessionId, messageId, {
        execute: true,
        provider_id: activeProvider,
        model_id: activeModel,
      }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.transcript(scope, sessionId),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.key('sessions', settings.endpoint, workspaceId),
        }),
      ]);
    },
  });

  const updateSessionBehavior = useMutation({
    mutationKey: [
      ...queryKeys.sessionAction(settings.endpoint, sessionId, 'updateSessionBehavior'),
      scope,
    ] as const,
    onMutate: captureMutationOrigin,
    mutationFn: (patch: SessionBehaviorPatch) => repository.updateSession(sessionId, patch),
    onSuccess: async (updated, _variables, origin) => {
      const target = origin ?? captureMutationOrigin();
      if (isOriginConnection(target)) {
        replaceSnapshots({
          sessions: { ...useLiveStore.getState().entities.sessions, [updated.id]: updated },
        });
      }
      if (canInvalidateEndpointCache(target)) {
        await queryClient.invalidateQueries({
          queryKey: queryKeys.key('sessions', target.endpoint, target.workspaceId),
        });
      }
    },
  });

  const respondPermission = useMutation({
    mutationKey: queryKeys.sessionAction(settings.endpoint, sessionId, 'respondPermission'),
    onMutate: captureMutationOrigin,
    mutationFn: ({
      id,
      action,
    }: {
      id: string;
      action: 'allow' | 'deny' | 'allow_session' | 'allow_workspace' | 'allow_script';
    }) => repository.respondPermission(id, action),
    onSuccess: async (_result, _variables, origin) => {
      const target = origin ?? captureMutationOrigin();
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.pendingApprovals(target.scope),
        }),
        ...(canInvalidateEndpointCache(target)
          ? [
              queryClient.invalidateQueries({
                queryKey: queryKeys.key('sessions', target.endpoint, target.workspaceId),
              }),
            ]
          : []),
      ]);
    },
  });

  const answerQuestion = useMutation({
    mutationKey: queryKeys.sessionAction(settings.endpoint, sessionId, 'answerQuestion'),
    onMutate: captureMutationOrigin,
    mutationFn: ({
      id,
      answer,
    }: {
      id: string;
      answer: { answer?: string; selected_options?: string[] };
    }) => repository.answerQuestion(sessionId, id, answer),
    onSuccess: async (_result, _variables, origin) => {
      const target = origin ?? captureMutationOrigin();
      await Promise.all([
        // Pending questions are read across all active sessions per connection
        // scope (mirroring pending-approvals), so invalidate the scope prefix.
        queryClient.invalidateQueries({
          queryKey: queryKeys.pendingQuestions(target.scope),
        }),
        ...(canInvalidateEndpointCache(target)
          ? [
              queryClient.invalidateQueries({
                queryKey: queryKeys.key('sessions', target.endpoint, target.workspaceId),
              }),
            ]
          : []),
      ]);
    },
  });

  const cancelQuestion = useMutation({
    mutationKey: queryKeys.sessionAction(settings.endpoint, sessionId, 'cancelQuestion'),
    onMutate: captureMutationOrigin,
    mutationFn: (id: string) => repository.cancelQuestion(sessionId, id),
    onSuccess: async (_result, _variables, origin) => {
      const target = origin ?? captureMutationOrigin();
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.pendingQuestions(target.scope),
        }),
        ...(canInvalidateEndpointCache(target)
          ? [
              queryClient.invalidateQueries({
                queryKey: queryKeys.key('sessions', target.endpoint, target.workspaceId),
              }),
            ]
          : []),
      ]);
    },
  });

  const respondInteraction = useMutation({
    mutationKey: queryKeys.sessionAction(settings.endpoint, sessionId, 'respondInteraction'),
    mutationFn: ({
      interaction,
      response,
    }: {
      interaction: PendingInteraction;
      response: PendingInteractionResponse;
    }) => {
      if (supportsUnifiedInteractions) {
        return repository.respondInteraction(interactionRootSessionId, interaction.id, response);
      }
      return respondToLegacyInteraction(interaction, response, {
        answerQuestion: (ownerSessionId, questionId, answer) =>
          repository.answerQuestion(ownerSessionId, questionId, answer),
        cancelQuestion: (ownerSessionId, questionId) =>
          repository.cancelQuestion(ownerSessionId, questionId),
        respondPermission: (permissionId, action) =>
          repository.respondPermission(permissionId, action),
        a2uiAction: (ownerSessionId, message, correlation) =>
          repository.a2uiAction(ownerSessionId, message, correlation),
      });
    },
    onMutate: async ({ interaction, response }) => {
      const origin = captureMutationOrigin();
      // Immediately mark the interaction answered/denied in the local cache so the tool row
      // leaves its amber "waiting for you" state as soon as the user approves or denies.
      const key = queryKeys.pendingInteractions(origin.scope, origin.interactionRootSessionId);
      await queryClient.cancelQueries({ queryKey: key });
      const nextStatus: PendingInteraction['status'] =
        response.action === 'deny' ? 'denied' : 'answered';
      queryClient.setQueryData(key, (current: unknown) => {
        if (Array.isArray(current)) {
          return current.map((item: PendingInteraction) =>
            item.id === interaction.id ? { ...item, status: nextStatus } : item,
          );
        }
        if (
          current &&
          typeof current === 'object' &&
          Array.isArray((current as { interactions?: unknown }).interactions)
        ) {
          const snapshot = current as { interactions: PendingInteraction[] };
          return {
            ...snapshot,
            interactions: snapshot.interactions.map((item) =>
              item.id === interaction.id ? { ...item, status: nextStatus } : item,
            ),
          };
        }
        return current;
      });
      return origin;
    },
    onSuccess: async (_result, { interaction, response }, origin) => {
      const target = origin ?? captureMutationOrigin();
      const folderWorkspace = interaction.payload?.access?.workspace_id;
      if (!folderWorkspace || response.action !== 'allow_workspace') return;
      if (!canInvalidateEndpointCache(target)) return;
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.workspaces(target.endpoint) }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.workspaceFiles(target.endpoint, folderWorkspace),
        }),
        queryClient.invalidateQueries({
          queryKey: ['workspace-directory', target.endpoint, folderWorkspace],
        }),
      ]);
    },
    onSettled: async (_result, _error, { interaction }, origin) => {
      const target = origin ?? captureMutationOrigin();
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.pendingInteractions(target.scope, target.interactionRootSessionId),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.pendingApprovals(target.scope),
        }),
        queryClient.invalidateQueries({
          queryKey: queryKeys.pendingQuestions(target.scope),
        }),
        ...(canInvalidateEndpointCache(target)
          ? [
              queryClient.invalidateQueries({
                queryKey: queryKeys.allSessionReads(target.endpoint),
              }),
            ]
          : []),
        queryClient.invalidateQueries({
          queryKey: queryKeys.transcript(
            target.scope,
            interaction.owner_session_id,
            'pending-a2ui',
          ),
        }),
      ]);
    },
  });

  const actionCard = useActionCard(sessionId, workspaceId, openSubagent);

  return {
    actionCard,
    answerQuestion,
    claimDraft,
    cancel,
    cancelQuestion,
    cancelPendingSteer,
    pendingSteers,
    prepareFiles,
    discardFiles,
    openDraftBrowserPage,
    reconcileTurnMode,
    respondInteraction,
    respondPermission,
    retry,
    runDraftCommand,
    send,
    sendMessage,
    updateSessionBehavior,
  };
}
