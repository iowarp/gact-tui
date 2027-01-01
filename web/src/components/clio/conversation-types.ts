import type { PluginTabTarget } from './workbench-shared';
import type { QueryKey } from '@tanstack/react-query';
import type { ReplyRecoveryPoint } from './reply-failure';
import type { AttentionHeatView } from '@/lib/attention-segment-heat';
import type {
  ActionCardAction,
  Artifact,
  A2UIActionLifecycle,
  A2UISurface,
  AsyncProcess,
  AttentionAvailable,
  CheckpointRewind,
  ClioRepository,
  Message as DomainMessage,
  PendingCompaction,
  PendingInteraction,
  PendingInteractionResponse,
  SubagentRun,
  Task as DomainTask,
  ToolInvocation,
  WorkspaceReference,
  WorkspaceResource,
} from '@clio/core/v3';
import type { ConversationDisplayMode } from '@/providers/conversation-display-provider';
import type { McpAppResponseActivityData } from './mcp-app-surface';
import type { FileSearchLocation } from '@/lib/search-matches';
import type { EditMessage } from './message-edit';
import type { SubagentOpenTarget } from './subagent-card';
import type { TurnPreparationProps } from './turn-preparation';
import type { ConversationForkOrigin } from './conversation-fork-origin';
import type { ConversationTurnPresentation } from './conversation-turn-model';
import type { ConversationModelBoundary } from './conversation-model-boundaries';

/** Older messages of a paged transcript, loaded when the reader reaches the top. */
export interface EarlierMessagesControl {
  hasEarlier: boolean;
  loading: boolean;
  error?: string;
  load: () => void;
}

/** Newer evicted pages of a windowed transcript, refetched on scroll-down or jump to latest. */
export interface LaterMessagesControl {
  hasLater: boolean;
  loading: boolean;
  error?: string;
  load: () => void;
  jumpToLatest: () => Promise<void>;
}

export interface ClioConversationProps {
  messages: readonly DomainMessage[];
  loading?: boolean;
  /**
   * A cached transcript query whose fetches also count as loading. Only the
   * indicators that show it subscribe, so a background refetch leaves the turns alone.
   */
  loadingQueryKey?: QueryKey;
  /**
   * True only during a real catch-up the reader is waiting on (first load with
   * placeholder data, reconnect reconciliation, or manual reload). Routine
   * background polls leave this false so "Syncing history…" stays silent.
   */
  catchUpSyncing?: boolean;
  /** No transcript page has arrived yet, so an empty list is not yet a fact. */
  awaitingFirstPage?: boolean;
  error?: string;
  /** Reads the transcript again after `error`; offered as the error's Retry. */
  onReload?: () => void;
  /** Present when the transcript is paged and older messages can be read. */
  earlier?: EarlierMessagesControl;
  /** Present when newer pages were evicted and can be refetched on scroll-down. */
  later?: LaterMessagesControl;
  /**
   * True when the server returned an authoritative active-branch surface
   * projection (`scope === 'active'`), so surviving non-rollback preservation
   * carriers (e.g. compaction-only) stay active instead of being filtered as
   * rewinds.
   */
  authoritativeActiveSurfaces?: boolean;
  /**
   * The workspace this transcript is rendering, so a presentation block that
   * does not carry its own `workspace_id` (or a caller composing a message
   * outside the live session store) can still resolve which workspace a
   * `workspace_file` block's path belongs to.
   */
  workspaceId?: string;
  sessionId?: string;
  /** Recorded/catalog-resolved agent identity for this conversation, separate from the product. */
  agentName?: string;
  forkOrigin?: ConversationForkOrigin;
  tools: Record<string, ToolInvocation>;
  tasks: Record<string, DomainTask>;
  processes?: readonly AsyncProcess[];
  subagents: Record<string, SubagentRun>;
  artifacts: Record<string, Artifact>;
  surfaces: Record<string, A2UISurface>;
  /**
   * Server-truth footer state per surface (`a2ui.action.received|delivered|
   * consumed|failed|duplicate`, dispatcher slice S5), keyed by surface id —
   * `EntityState.a2ui_action_lifecycles`. Stream-only (no REST snapshot
   * backs it), so a caller not wired to the live store may omit it; the
   * footer (`a2ui-action-lifecycle.tsx`) then just stays absent.
   */
  actionLifecycles?: Record<string, A2UIActionLifecycle>;
  resources?: Record<string, WorkspaceResource>;
  /**
   * This session's live compactions (`EntityState.compactions`): a running one
   * renders as "Summarizing earlier messages…" where it started, a failed one as its
   * typed error. Stream-only, so a caller not wired to the live store omits it.
   */
  compactions?: readonly PendingCompaction[];
  onActionCardAction?: (action: ActionCardAction) => void | Promise<unknown>;
  onForkFromMessage?: (messageId: string) => void | Promise<unknown>;
  forkingMessageId?: string;
  markedMessageIds?: ReadonlySet<string>;
  markingMessageId?: string;
  onMarkMessage?: (messageId: string, marked: boolean) => Promise<void>;
  onRewindToMessage?: (messageId: string) => void | Promise<unknown>;
  /** Sends an edited text in place of a message the person sent. */
  onEditMessage?: EditMessage;
  /** Why no message can be edited now. */
  editUnavailable?: string;
  onRestoreCheckpoint?: (target: CheckpointRewind) => Promise<unknown>;
  rewindingMessageId?: string;
  onRetryMessage?: (messageId: string) => void | Promise<unknown>;
  retryingMessageId?: string;
  onOpenArtifact?: (artifact: Artifact) => void;
  /** Open the workbench Artifacts list filtered to one reply's files ("+N more"). */
  onOpenReplyArtifacts?: (artifacts: readonly Artifact[]) => void;
  onOpenFile?: (path: string) => void;
  onOpenFolder?: (path: string) => void;
  onOpenFileReference?: (path: string, location: FileSearchLocation) => void;
  /** Open a tab of a plugin at a place in it, from a link of the plugin's own. */
  onOpenPluginTab?: (tab: PluginTabTarget, place: string) => void;
  onOpenWork?: () => void;
  /** Open the conversation's background tasks (a `task` link then opens its row there). */
  onOpenTasks?: () => void;
  /** Open one call's details as a workbench tab, e.g. a long printed output. */
  onOpenToolCall?: (tool: ToolInvocation, label: string) => void;
  onOpenResource?: (
    resource: WorkspaceResource,
    relatedResources?: readonly WorkspaceResource[],
  ) => void;
  onOpenReference?: (reference: WorkspaceReference) => void;
  onOpenSubagent?: (subagent: SubagentRun, target: SubagentOpenTarget) => void;
  /** Open the flow run recorded under a task handle (a workflow, a council, ...). */
  onOpenFlow?: (handle: string, label?: string) => void;
  /** Open a run's record (log, questions, job) by its task handle, in `sessionId` when given. */
  onOpenRun?: (handle: string, label?: string, sessionId?: string) => void;
  pendingMessageIds?: ReadonlySet<string>;
  cancellablePendingMessageIds?: ReadonlySet<string>;
  cancellingPendingMessageId?: string;
  onCancelPendingSteer?: (messageId: string) => void | Promise<unknown>;
  bottomInset?: number;
  preparation?: Omit<TurnPreparationProps, 'messages'>;
  mcpAppRepository?: ClioRepository;
  interactions?: readonly PendingInteraction[];
  onInteractionResponse?: (
    interaction: PendingInteraction,
    response: PendingInteractionResponse,
  ) => Promise<void>;
  /** "Understand attention" result currently shown, if any (`useAttentionMode`, status `shown`). */
  attentionData?: AttentionAvailable;
  /** How that heat is painted: per source line (default) or per token. */
  attentionView?: AttentionHeatView;
}

export interface ConversationMessageRowProps extends Omit<ClioConversationProps, 'messages'> {
  /** Feedback consumed at recorded boundaries inside this response. */
  feedbackMessages?: readonly DomainMessage[];
  /** Harness entries displayed inside the following response's activity group. */
  injectionMessages?: readonly DomainMessage[];
  /** Retain the original message anchor without rendering a second injection row. */
  injectionsGrouped?: boolean;
  active?: boolean;
  /** Canonical first iteration of the latest live activity group, including joined continuations. */
  liveActivityId?: string;
  responseContinued?: boolean;
  /** A resumed segment of the same response, without a repeated sender header. */
  responseContinuation?: boolean;
  /** The reply that continued this interrupted one after a restart (no Retry then). */
  resumedBy?: string;
  /** Adjacent human bubbles share their sender header, retaining separate identities. */
  userContinuation?: boolean;
  userContinued?: boolean;
  /** Ordered activity joined across adjacent internal continuation turns. */
  turnPresentation?: ConversationTurnPresentation;
  displayMode: ConversationDisplayMode;
  message: DomainMessage;
  index: number;
  start?: number;
  recent: boolean;
  measureElement?: (element: Element | null) => void;
  virtualized?: boolean;
  onDisplayModeChange: (mode: ConversationDisplayMode) => void;
  mcpAppResponse?: McpAppResponseActivityData;
  /** The compactions positioned after this message's content. */
  messageCompactions?: readonly PendingCompaction[];
  /** The model changed at this prompt. */
  modelBoundary?: ConversationModelBoundary;
  /** Where to go back to, or copy from, when this reply failed on the saved history. */
  replyRecovery?: ReplyRecoveryPoint;
  /** False when a later failure in this transcript already renders the same provider's sign-in card. */
  showSignInCard?: boolean;
}
