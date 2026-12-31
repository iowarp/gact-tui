type QueryKeyPart = string | number | boolean | null | undefined;

export type ClioQueryNamespace =
  | 'a2ui-reference'
  | 'a2ui-reference-bytes'
  | 'agent-resolution'
  | 'agent-draft'
  | 'agents'
  | 'all-scheduled-turns'
  | 'all-sessions'
  | 'artifact-attachment-image'
  | 'artifact-card-image'
  | 'artifact-card-text'
  | 'artifact-detail'
  | 'artifact-image'
  | 'artifact-lineage'
  | 'artifact-mesh'
  | 'artifact-raster'
  | 'artifact-grid-info'
  | 'artifact-section'
  | 'artifact-table-preview'
  | 'artifact-table-query'
  | 'artifact-text'
  | 'artifact-text-probe'
  | 'auth-credentials'
  | 'auth-delegation-sites'
  | 'auth-delegations'
  | 'auth-delegations-pending'
  | 'auth-posture'
  | 'unified-auth-subject'
  | 'unified-auth-subjects'
  | 'capabilities'
  | 'code-repo'
  | 'source-build-comparison'
  | 'commands'
  | 'connectors'
  | 'connector-logo'
  | 'summon-targets'
  | 'connection-availability'
  | 'served-endpoint-probe'
  | 'document-content'
  | 'document-editor-health'
  | 'comment-crop'
  | 'comment-threads'
  | 'latex-report'
  | 'document-manifest'
  | 'document-pdf'
  | 'execution-provenance'
  | 'hdf5-reference-rows'
  | 'hook-inspection'
  | 'language-model-configuration'
  | 'latest-release'
  | 'machine-attention'
  | 'machine-compute'
  | 'machine-facts'
  | 'mcp-server'
  | 'mcp-server-log-runs'
  | 'mcp-server-resource'
  | 'mcp-configuration'
  | 'mcp-server-inventory'
  | 'mcp-configurations'
  | 'fleet'
  | 'mcp-servers'
  | 'offer-list'
  | 'memory-events'
  | 'session-recall-search'
  | 'memory-statistics'
  | 'pending-approvals'
  | 'pending-interactions'
  | 'pending-questions'
  | 'permissions'
  | 'permission-policies'
  | 'policy-effective'
  | 'policy-template'
  | 'policy-wire-preview'
  | 'telemetry-status'
  | 'org-reports'
  | 'prompt'
  | 'prompts'
  | 'provider-models'
  | 'provider-auth-status'
  | 'provider-catalog'
  | 'provider-components'
  | 'provider-component-update'
  | 'activity-snapshot'
  | 'compute-sites'
  | 'compute-jobs'
  | 'provider-install-jobs'
  | 'provenance-providers'
  | 'providers'
  | 'relay-status'
  | 'task-flow'
  | 'science-log'
  | 'stream-rows'
  | 'study-source'
  | 'flow-task-time'
  | 'flow-task-input'
  | 'flow-task-record'
  | 'message-assignment'
  | 'flow-questions'
  | 'task-child-session'
  | 'run-child-session'
  | 'run-log'
  | 'run-snapshot'
  | 'run-conversation'
  | 'run-owner'
  | 'run-question-tasks'
  | 'run-tree-tasks'
  | 'run-turn'
  | 'runs-landing'
  | 'transform-record'
  | 'tasks'
  | 'runtime-metrics'
  | 'runtime-packages'
  | 'runtime-package-history'
  | 'runtime-settings'
  | 'sandbox-setup'
  | 'sandbox-status'
  | 'saved-servers'
  | 'schedule-runs'
  | 'scheduled-turns'
  | 'search-settings'
  | 'service-health'
  | 'session'
  | 'session-agent'
  | 'session-artifacts'
  | 'session-context'
  | 'session-defaults'
  | 'session-diffs'
  | 'session-observability'
  | 'session-settings'
  | 'session-toolset'
  | 'session-directory'
  | 'session-pages'
  | 'sessions'
  | 'spotter-availability'
  | 'pending-steers'
  | 'plugin-marketplaces'
  | 'plugin-marketplace-updates'
  | 'plugin-inspection'
  | 'plugin-conversations'
  | 'plugin-files'
  | 'plugin-question'
  | 'plugins'
  | 'queued-messages'
  | 'tools'
  | 'transcript'
  | 'response-feedback'
  | 'variant-runs'
  | 'workspace-file'
  | 'workspace-file-bytes'
  | 'workspace-file-integrity'
  | 'workspace-file-magic'
  | 'workspace-file-preview'
  | 'workspace-file-preview-pdf'
  | 'workspace-file-text-probe'
  | 'workspace-files'
  | 'workspace-resources'
  | 'workspace-references'
  | 'workspace-resource-derivatives'
  | 'workspace-resource-derivative-content'
  | 'workspace-resource-deliveries'
  | 'workspace-resource-preview'
  | 'workspace-resource-structure'
  | 'workspace-resource-structure-node'
  | 'workspace-memory-search'
  | 'workspace-warmup'
  | 'working-context'
  | 'workspaces';

/** Canonical TanStack Query keys shared by reads, mutations, and live invalidation. */
export const queryKeys = {
  key: <const Parts extends readonly QueryKeyPart[]>(
    namespace: ClioQueryNamespace,
    ...parts: Parts
  ) => [namespace, ...parts] as const,
  capabilities: (endpoint: string, scope: string) => ['capabilities', endpoint, scope] as const,
  languageModelConfiguration: (endpoint: string, scope: string) =>
    ['language-model-configuration', endpoint, scope] as const,
  pendingApprovals: (scope: string, target?: string) =>
    target
      ? (['pending-approvals', scope, target] as const)
      : (['pending-approvals', scope] as const),
  pendingInteractions: (scope: string, rootSessionId?: string) =>
    rootSessionId
      ? (['pending-interactions', scope, rootSessionId] as const)
      : (['pending-interactions', scope] as const),
  pendingQuestions: (scope: string, target?: string) =>
    target
      ? (['pending-questions', scope, target] as const)
      : (['pending-questions', scope] as const),
  providerModels: (endpoint: string, scope: string, providerId?: string) =>
    providerId
      ? (['provider-models', endpoint, scope, providerId] as const)
      : (['provider-models', endpoint, scope] as const),
  workingContext: (endpoint: string, scope: string, providerId: string, modelId: string) =>
    ['working-context', endpoint, scope, providerId, modelId] as const,
  providerCatalog: (endpoint: string, scope: string) =>
    ['provider-catalog', endpoint, scope] as const,
  pendingSteers: (endpoint: string, scope: string, sessionId: string) =>
    ['pending-steers', endpoint, scope, sessionId] as const,
  queuedMessages: (endpoint: string, scope: string, sessionId: string) =>
    ['queued-messages', endpoint, scope, sessionId] as const,
  /** Mutation key of a message being added to a session's queue. */
  queueSend: (endpoint: string, scope: string, sessionId: string) =>
    ['queue-send', endpoint, scope, sessionId] as const,
  /** Scopes a conversation's mutation state, so it resets when the page opens another one. */
  sessionAction: (endpoint: string, sessionId: string, action: string) =>
    ['session-action', endpoint, sessionId, action] as const,
  /** Scopes session defaults by connection identity without embedding raw credentials. */
  sessionDefaults: (endpoint: string, scope: string) =>
    ['session-defaults', endpoint, scope] as const,
  provenanceProviders: (endpoint: string, scope: string) =>
    ['provenance-providers', endpoint, scope] as const,
  executionProvenance: (
    scope: string,
    sessionId: string,
    provider: string,
    limit: number,
    provenanceScope: 'active' | 'audit' = 'active',
  ) => ['execution-provenance', scope, sessionId, provider, limit, provenanceScope] as const,
  sessionArtifacts: (scope: string, sessionId: string, artifactScope?: 'active' | 'durable') =>
    artifactScope
      ? (['session-artifacts', scope, sessionId, artifactScope] as const)
      : (['session-artifacts', scope, sessionId] as const),
  sessionContext: (scope: string, sessionId: string) =>
    ['session-context', scope, sessionId] as const,
  sessionContextState: (scope: string, sessionId: string, agentScope: string) =>
    [...queryKeys.sessionContext(scope, sessionId), 'state', agentScope] as const,
  sessionObservability: (scope: string, sessionId: string) =>
    ['session-observability', scope, sessionId] as const,
  sessionObservabilityDetail: (
    scope: string,
    sessionId: string,
    detail:
      | 'agent-iterations'
      | 'agent-tasks'
      | 'context-files'
      | 'context-frames'
      | 'diffs'
      | 'processes',
  ) => [...queryKeys.sessionObservability(scope, sessionId), detail] as const,
  sessions: (endpoint: string, scope: string) => ['sessions', endpoint, scope] as const,
  /** Every bounded session read of one service (family, waiting): a refresh after a change. */
  allSessionReads: (endpoint: string) => ['sessions', endpoint] as const,
  /** The open conversation's tree (`GET /v1/sessions?family_of=`). */
  sessionFamily: (endpoint: string, sessionId: string) =>
    ['sessions', endpoint, 'family', sessionId] as const,
  /** Sessions waiting on a person, with their ancestors (`?waiting_on_person=true`). */
  sessionsWaiting: (endpoint: string) => ['sessions', endpoint, 'waiting'] as const,
  /** The conversation view's newest page; older pages merge into the live store. */
  transcriptPage: (scope: string, sessionId: string) =>
    ['transcript', scope, sessionId, 'latest-page'] as const,
  transcript: (scope: string, sessionId: string, view?: string) =>
    view
      ? (['transcript', scope, sessionId, view] as const)
      : (['transcript', scope, sessionId] as const),
  workspaceFile: (scope: string, workspaceId: string, path: string) =>
    ['workspace-file', scope, workspaceId, path] as const,
  /** Ranged windows of a large text file; nested under the file so its invalidation covers them. */
  workspaceFileWindow: (
    scope: string,
    workspaceId: string,
    path: string,
    window: 'head' | 'tail',
  ) => ['workspace-file', scope, workspaceId, path, 'window', window] as const,
  shownFile: (scope: string, uri: string) => ['shown-file', scope, uri] as const,
  workspaceFileBytes: (scope: string, workspaceId: string, path: string) =>
    ['workspace-file-bytes', scope, workspaceId, path] as const,
  workspaceFiles: (endpoint: string, workspaceId: string) =>
    ['workspace-files', endpoint, workspaceId] as const,
  workspaceResources: (endpoint: string, scope: string, workspaceId: string) =>
    ['workspace-resources', endpoint, scope, workspaceId] as const,
  workspaceReferences: (endpoint: string, workspaceId: string, query: string, kinds: string = '') =>
    ['workspace-references', endpoint, workspaceId, query, kinds] as const,
  workspaceResourceDeliveries: (endpoint: string, workspaceId: string) =>
    ['workspace-resource-deliveries', endpoint, workspaceId] as const,
  // Each shorter form is the prefix an invalidation uses: without a revision it
  // matches every revision of one resource (what a reprocess changes), and
  // without a resource it matches every resource in one workspace (what a
  // workspace-scoped stream event changes).
  workspaceResourceDerivatives: (
    endpoint: string,
    workspaceId: string,
    resourceId?: string,
    revision?: number,
  ) =>
    resourceId === undefined
      ? (['workspace-resource-derivatives', endpoint, workspaceId] as const)
      : revision === undefined
        ? (['workspace-resource-derivatives', endpoint, workspaceId, resourceId] as const)
        : ([
            'workspace-resource-derivatives',
            endpoint,
            workspaceId,
            resourceId,
            revision,
          ] as const),
  workspaceResourceDerivativeContent: (
    endpoint: string,
    workspaceId: string,
    resourceId: string,
    derivativeId: string,
  ) =>
    [
      'workspace-resource-derivative-content',
      endpoint,
      workspaceId,
      resourceId,
      derivativeId,
    ] as const,
  workspaceResourcePreview: (
    endpoint: string,
    workspaceId: string,
    resourceId: string,
    revision?: number,
  ) =>
    revision === undefined
      ? (['workspace-resource-preview', endpoint, workspaceId, resourceId] as const)
      : (['workspace-resource-preview', endpoint, workspaceId, resourceId, revision] as const),
  workspaceResourceStructure: (
    endpoint: string,
    workspaceId: string,
    resourceId?: string,
    revision?: number,
  ) =>
    resourceId === undefined
      ? (['workspace-resource-structure', endpoint, workspaceId] as const)
      : revision === undefined
        ? (['workspace-resource-structure', endpoint, workspaceId, resourceId] as const)
        : (['workspace-resource-structure', endpoint, workspaceId, resourceId, revision] as const),
  workspaceResourceStructureNode: (
    endpoint: string,
    workspaceId: string,
    resourceId?: string,
    collection?: string,
    index?: number,
  ) =>
    resourceId === undefined
      ? (['workspace-resource-structure-node', endpoint, workspaceId] as const)
      : collection === undefined
        ? (['workspace-resource-structure-node', endpoint, workspaceId, resourceId] as const)
        : ([
            'workspace-resource-structure-node',
            endpoint,
            workspaceId,
            resourceId,
            collection,
            index,
          ] as const),
  workspaces: (endpoint: string, scope?: string) =>
    scope ? (['workspaces', endpoint, scope] as const) : (['workspaces', endpoint] as const),
} as const;

export type ClioQueryKey = ReturnType<(typeof queryKeys)[keyof typeof queryKeys]>;
