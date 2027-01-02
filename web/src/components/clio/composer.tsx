import {
  CommandResultType,
  type MessageDelivery,
  type UnattendedTrust,
  type WorkspaceReference,
  type WorkspaceResource,
} from '@clio/core/v3';
import { useQueryClient } from '@tanstack/react-query';
import { appendToDraft, withDraftAfter } from '@/hooks/use-composer-draft';
import { connectionScope } from '@/lib/connection-scope';
import { LocalStartupContext } from '@/lib/local-startup-context';
import { useConnectionSettings } from '@/providers/connection-provider';
import {
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { toast } from 'sonner';
import { useComposerBehavior } from '@/hooks/use-composer-behavior';
import { behaviorRefusal, refusalTitle } from '@/lib/behavior-refusal';
import { useShortcut } from '@/lib/shortcuts/hooks';
import { brand } from '@brand';
import { welcomePlaceholder } from '@/lib/brand-vocabulary';
import { PromptInput, PromptInputFooter } from '@/components/ai-elements/prompt-input';
import { TooltipProvider } from '@clio/view-kit/react/tooltip';
import { ComposerSubmitControls } from './composer-submit-controls';
import { useSlowSend } from './use-slow-send';
import { composerDelivery } from '@/hooks/use-composer-delivery';
import { useStableCallback } from '@/hooks/use-stable-callback';
import { ComposerToolbarControls } from './composer-toolbar-controls';
import { ComposerToolbarStatus } from './composer-toolbar-status';
import {
  useComposerArrivalSend,
  useComposerHeldSend,
  type ArrivalSendRecord,
  type HeldSendRecord,
} from './use-composer-held-send';
import { ModelFitNotice } from './model-fit-notice';
import { useComposerModelSelection } from './use-composer-model-selection';
import { useSpotterAvailability } from '@/hooks/use-spotter-availability';
import { useSpotterModelSelection } from '@/hooks/use-spotter-model-selection';
import { cn } from '@clio/view-kit/react/cn';
import { COMPOSER_ATTACHMENT_MAX_BYTES } from '@/lib/composer-paste';
import { formatBytes } from '@clio/view-kit/react/format';
import { compactModelName, type ClioModelOption } from '@/lib/model-options';
import { useConnectionIndicatorState } from '@/hooks/use-connection-indicator-state';
import {
  composerFailureReason,
  humanFailureText,
  storeRefusal,
  unreadableReply,
} from './composer-failure';
import { ComposerStoreRefusal } from './composer-store-refusal';
import { BackgroundMcpStatus } from './background-mcp-status';
import { ClioComposerAttachments, type ResourceUploadFailure } from './composer-attachments';
import { ClioComposerQueue } from './composer-queue';
import { ComposerRunAnnouncer } from './composer-run-announcer';
import { defaultReasoningLabel } from '@/lib/reasoning-levels';
import type { ResourceUploadProgress, UploadableFilePart } from '@/lib/upload-workspace-resources';
import { ClioComposerCommandMenu } from './composer-command-menu';
import { commandForName } from '@/lib/command-table';
import { ClioComposerReferenceMenu } from './composer-references';
import { useComposerReferenceController } from './composer-reference-controller';
import {
  isSourceAttachment,
  summonReferences,
  toMessagePart,
  typedPluginItems,
  typedSummons,
  withReferenceMentions,
  type InlineReferenceSelection,
} from '@/lib/composer-reference-domain';
import { ComposerInlineReferenceEditor } from './composer-inline-reference-editor';
import { focusEditorAtOffset as focusComposerEditor } from './composer-editor-model';
import { ClioComposerFileUpload } from './composer-file-upload';
import { ClioComposerAnnotations } from './composer-annotations';
import { commentSessionParts } from '@/lib/composer-annotations';
import { setModelImageInput } from '@/lib/model-image-input';
import { useCommentSessionAttachment } from './comments/use-comment-session-attachment';
import { useComposerSources } from './use-composer-sources';
import { registerComposerReferenceTarget } from '@/lib/composer-reference-requests';
import { useComposerSourceAttachments } from './use-composer-source-attachments';
import { useSummonTargets } from '@/hooks/use-summon-targets';
import { listedPluginItems, usePluginMentions } from '@/hooks/use-plugin-mentions';
import type { ClioComposerProps } from './composer-types';
import { useComposerDraftInsertion } from './use-composer-draft-insertion';
import { useComposerFocus } from './use-composer-focus';
import { useComposerPrompts } from './use-composer-prompts';
import { ComposerPromptList } from './composer-prompt-list';
import { ComposerReturnedNotice } from './composer-returned-notice';
import { useComposerFiles } from '@/hooks/use-composer-files';
import { changeDraftAttachments, readDraftAttachments } from '@/lib/composer-attachments';
import { neededElsewhere, uploadedFile } from '@/lib/kept-attachments';
import { useComposerVoice, useComposerVoiceOwner } from './use-composer-voice';
import { AddToVocabularyPopover } from './add-to-vocabulary';
import { VoiceButton, VoiceInlineNotice, VoiceListeningControls } from './voice-button';
import { plural, t, ph } from '@lingui/core/macro';
import { formatLocale } from '@clio/view-kit/react/locale-format';

export type { ClioComposerProps } from './composer-types';

const NO_MODEL_OPTIONS: NonNullable<ClioComposerProps['modelOptions']> = [];

export function ClioComposer({
  state,
  attachments,
  provider,
  model,
  modelCatalogStatus = 'ready',
  effort,
  configuredEffort,
  executionMode = 'execute',
  confirmationPolicy = 'ask',
  modelOptions = NO_MODEL_OPTIONS,
  disabled,
  sending = false,
  connecting = false,
  catalogPreparing = false,
  contextReferences = false,
  capabilitiesPending = false,
  workspaceId = '',
  fileWorkspaceId,
  sessionId,
  externalAgentControl,
  commands = [],
  commandsState = 'ready',
  summonTargets: summonTargetsProp,
  onSubmit,
  onBehaviorChange,
  picks,
  spotterModel = '',
  onSpotterModelChange,
  onPrepareFiles,
  onDiscardFiles,
  onStop,
  onCommand,
  onRetryModelCatalog,
  onModelChange,
  onHeightChange,
  activityControl,
  workSummary,
  pendingInteractions,
  queuedMessages = [],
  resources = [],
  queueBusy,
  queuePaused = false,
  onDeleteQueuedMessage,
  onPromoteQueuedMessage,
  onOpenResource,
  onOpenReference,
  onReorderQueuedMessages,
  onUpdateQueuedMessage,
  value,
  onValueChange,
  references,
  onReferencesChange,
  annotations = [],
  onAnnotationsChange,
  focusRequestKey,
  autoFocus = false,
  sendOnArrival = false,
  onArrivalBeforeDispatch,
  onArrivalCancel,
  onHeldChange,
  initiallyHeld = false,
  variant = 'docked',
  placeholder = variant === 'welcome'
    ? welcomePlaceholder()
    : state === 'running' || state === 'queued'
      ? t`Reply, or steer the run`
      : t`Reply`,
}: ClioComposerProps) {
  const spotterAvailability = useSpotterAvailability(workspaceId);
  const {
    explicit: explicitModelSelection,
    missing: missingModel,
    selectedOption: resolvedSelectedOption,
    selectModel,
  } = useComposerModelSelection(modelOptions, provider, model, connecting, picks, !sessionId);
  // While the catalog is still loading for a conversation that already ran on a
  // model, keep displaying that model rather than flashing "Choose a model".
  const selectedOption =
    resolvedSelectedOption ??
    (modelCatalogStatus === 'loading' && missingModel
      ? {
          providerId: missingModel.providerId,
          providerName: missingModel.providerId,
          id: missingModel.modelId,
          label: compactModelName(missingModel.modelId, missingModel.modelId),
          available: true,
        }
      : undefined);
  // Never a bare "Choose a model" when we know why there is none.
  const modelProblem =
    modelCatalogStatus === 'error' && !selectedOption
      ? {
          label: t`Models unavailable`,
          detail: t`The model list couldn't be loaded. Open the picker to retry.`,
        }
      : modelCatalogStatus === 'ready' && missingModel
        ? {
            label: t`${ph({ model: compactModelName(missingModel.modelId, missingModel.modelId) })} unavailable`,
            detail: humanFailureText(missingModel.reason)
              ? t`${ph({ reason: humanFailureText(missingModel.reason) ?? '' })} Choose another model.`
              : t`${ph({ model: missingModel.modelId })} isn't available right now. Choose another model.`,
          }
        : undefined;
  useEffect(() => {
    setModelImageInput(Boolean(selectedOption?.modalities?.includes('image')));
  }, [selectedOption?.modalities]);
  const { messageBehavior, unrecognizedEffort, choose, keepOfferedEffort } = useComposerBehavior({
    confirmationPolicy,
    executionMode,
    effort,
    reasoning: selectedOption?.reasoning,
    onBehaviorChange,
    picks,
  });
  const spotter = useSpotterModelSelection(spotterModel, onSpotterModelChange);
  const [trustChoice, setTrustChoice] = useState<UnattendedTrust>();
  const unattendedTrust = useMemo(
    () => ({ value: trustChoice, onChange: setTrustChoice }),
    [trustChoice],
  );
  const [uploadProgress, setUploadProgress] = useState<ResourceUploadProgress>();
  const [fileUploadOpen, setFileUploadOpen] = useState(false);
  const [removingAttachment, setRemovingAttachment] = useState(false);
  const [localFiles, setLocalFiles] = useState(false);
  const [internalReferences, setInternalReferences] = useState<readonly InlineReferenceSelection[]>(
    [],
  );
  const selectedReferences = references ?? internalReferences;
  const setSelectedReferences = useCallback(
    (next: readonly InlineReferenceSelection[]) => {
      if (references === undefined) setInternalReferences(next);
      onReferencesChange?.(next);
    },
    [onReferencesChange, references],
  );
  const [uploadFailure, setUploadFailure] = useState<ResourceUploadFailure>();
  // A send the store refused stays in view until one is accepted (MC-F3).
  const [refused, setRefused] = useState<string>();
  // The attachment in flight when a submit is rejected; the progress state is
  // cleared on the way out, so the name is kept separately.
  const uploadingFilenameRef = useRef<string>(undefined);
  const nextDeliveryRef = useRef<MessageDelivery | 'queued' | undefined>(undefined);
  const controlsDisabled = disabled || connecting;
  const [internalInput, setInternalInput] = useState('');
  const input = value ?? internalInput;
  const latestInputRef = useRef(input);
  const inputRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    latestInputRef.current = input;
  }, [input]);
  const setInput = useCallback(
    (nextValue: string) => {
      latestInputRef.current = nextValue;
      if (value === undefined) setInternalInput(nextValue);
      onValueChange?.(nextValue);
    },
    [onValueChange, value],
  );
  useComposerDraftInsertion({ input, latestInputRef, setInput, inputRef });
  useCommentSessionAttachment(annotations, onAnnotationsChange);
  const rootRef = useRef<HTMLDivElement>(null);
  // While the service can't be reached or the stream is opening, resuming or catching up,
  // the draft stays editable and Enter holds the send until it is live again, like a send
  // typed while connecting. The run state is only current on a live stream, so a send
  // never picks its delivery from a stale one.
  const stream = useConnectionIndicatorState();
  // A send the service is slow to take greys the draft; the row says why.
  const sendingSlow = useSlowSend(sending);
  const offline = stream === 'offline' || stream === 'reconnecting' || stream === 'gapped';
  const streamOpening = stream === 'connecting';
  const awaitingService = connecting || offline || streamOpening;
  const attachmentRefused = (error: { code: string; message: string; files?: string[] }) => {
    if (error.code === 'max_file_size') {
      const [first, ...rest] = error.files ?? [];
      const fileCount = error.files?.length ?? 0;
      toast.error(
        first && rest.length === 0
          ? t`${first} is too large`
          : fileCount
            ? plural(fileCount, { one: '# file is too large', other: '# files are too large' })
            : t`Some files are too large`,
        {
          description: t`Files up to ${ph({ size: formatBytes(COMPOSER_ATTACHMENT_MAX_BYTES) })} can be attached.`,
        },
      );
      return;
    }
    toast.error(t`Attachment was not added`, { description: error.message });
  };
  const focusEditorSoon = useCallback((offset?: number) => {
    window.requestAnimationFrame(() => focusComposerEditor(inputRef.current, offset));
  }, []);

  const fetchedTargets = useSummonTargets(summonTargetsProp ? '' : (sessionId ?? ''));
  const summonTargets = summonTargetsProp ?? fetchedTargets;
  const summonRows = useMemo(() => summonReferences(summonTargets), [summonTargets]);
  const queryClient = useQueryClient();
  const { settings } = useConnectionSettings();
  const localStartup = useContext(LocalStartupContext);
  const mentions = usePluginMentions(contextReferences ? workspaceId : '', sessionId);
  const commandQuery = input.trimStart();
  const showCommands = commandQuery.startsWith('/') && !commandQuery.includes(' ');
  const commandPopoverId = `${useId()}-composer-commands`;
  const storedDraftKey = picks?.draft?.storageKey;
  const sourceAttachments = useComposerSourceAttachments(
    selectedReferences,
    setSelectedReferences,
    workspaceId,
    storedDraftKey,
  );
  const referenceWorkspaceId = fileWorkspaceId ?? workspaceId;
  const composerReferences = useComposerReferenceController({
    contextReferences,
    editorRef: inputRef,
    focusEditor: focusEditorSoon,
    input,
    mentions,
    selectedReferences: sourceAttachments.inlineReferences,
    setInput,
    setSelectedReferences: sourceAttachments.setInlineReferences,
    workspaceId: referenceWorkspaceId,
  });
  const showReferences = composerReferences.open;
  const connectedSources = useComposerSources(
    workspaceId,
    (reference) =>
      isSourceAttachment(reference)
        ? sourceAttachments.add(reference)
        : composerReferences.select(reference),
    attachments ? () => setFileUploadOpen(true) : undefined,
    sessionId,
    storedDraftKey,
  );
  const [commandMenuOpen, setCommandMenuOpen] = useState(true);
  const popoverOpen = (showCommands && commandMenuOpen) || showReferences;
  // Esc (or ⌘ . on a Mac) stops the run while focus is in the composer or its queue.
  useShortcut('stop', () => onStop?.(), {
    enabled: Boolean(onStop) && (state === 'running' || state === 'queued'),
    region: rootRef,
  });
  const connection = localStartup ? 'local-startup' : connectionScope(settings);
  const draftKey = `${connection}:${sessionId ?? `new:${workspaceId}`}`;
  const { ownerKey: voiceOwnerKey, isListeningHere: voiceListening } = useComposerVoiceOwner(
    workspaceId,
    sessionId,
  );
  const catalogBlocking = catalogPreparing && state !== 'running';
  const draftFiles = useComposerFiles(storedDraftKey, `${connection}:${workspaceId}`);
  const hasAttachedFiles = draftFiles ? draftFiles.files.length > 0 : localFiles;
  const submitBlocked = Boolean(disabled || connectedSources.pending || removingAttachment);
  const submitOrVoiceBlocked = submitBlocked || voiceListening;
  const hasDraftContent = Boolean(input.trim() || selectedReferences.length || annotations.length);
  const hasSendableContent = hasDraftContent || hasAttachedFiles;
  const modelLoading = !awaitingService && modelCatalogStatus === 'loading' && !selectedOption;
  const modelSettling =
    !input.trim().startsWith('/') && modelCatalogStatus === 'loading' && !selectedOption;
  const holdableWait = awaitingService || catalogBlocking || modelSettling;
  const canHoldSend = hasSendableContent && !submitOrVoiceBlocked && holdableWait;
  const readyToSubmit = !holdableWait && !submitOrVoiceBlocked && hasSendableContent;
  const heldSend = useComposerHeldSend({
    ready: readyToSubmit,
    hasContent: hasSendableContent,
    scopeKey: draftKey,
    rootRef,
    nextDeliveryRef,
    initiallyHeld,
    onHeldChange,
    slot: picks?.slot<HeldSendRecord | null>('held-send'),
  });
  const arrivalNeedsModel = !input.trim().startsWith('/') && !selectedOption;
  const arrivalSend = useComposerArrivalSend({
    sendOnArrival,
    ready: readyToSubmit,
    hasContent: hasSendableContent,
    needsModel: arrivalNeedsModel,
    state,
    rootRef,
    nextDeliveryRef,
    slot: picks?.slot<ArrivalSendRecord | null>('arrival-send'),
    onBeforeDispatch: onArrivalBeforeDispatch,
    onCancel: onArrivalCancel,
  });
  const pendingSend = heldSend.held || arrivalSend.pending;
  const voiceDisabled = Boolean(disabled || pendingSend);
  const waitingForModel =
    arrivalSend.pending && arrivalNeedsModel && modelCatalogStatus !== 'loading';
  const { cancel: cancelHeldSend } = heldSend;
  const { cancel: cancelArrivalSend } = arrivalSend;
  const cancelPendingSend = useCallback(() => {
    cancelHeldSend();
    cancelArrivalSend();
    focusEditorSoon();
  }, [cancelArrivalSend, cancelHeldSend, focusEditorSoon]);
  const retrySend = (delivery: MessageDelivery | 'queued' | undefined) => {
    if (voiceListening) return;
    const form = rootRef.current?.querySelector('form');
    const submit = form?.querySelector<HTMLButtonElement>('button[type="submit"]');
    if (!form || !submit) return;
    if (submit.disabled || holdableWait) {
      if (canHoldSend && !arrivalSend.pending) {
        heldSend.hold(delivery ?? composerDelivery(state, false));
      }
      return;
    }
    heldSend.cancel();
    arrivalSend.cancel();
    nextDeliveryRef.current = delivery;
    form.requestSubmit();
  };
  useShortcut('composer-focus', () => focusComposerEditor(inputRef.current), {
    enabled: !disabled,
  });
  const addReferenceRef = useRef<(reference: WorkspaceReference) => void>(() => undefined);
  useEffect(() => {
    addReferenceRef.current = (reference) =>
      isSourceAttachment(reference)
        ? sourceAttachments.add(reference)
        : composerReferences.select(reference);
  });
  useEffect(() => {
    if (!contextReferences || !referenceWorkspaceId) return undefined;
    return registerComposerReferenceTarget({
      workspaceId: referenceWorkspaceId,
      add: (reference) => addReferenceRef.current(reference),
    });
  }, [contextReferences, referenceWorkspaceId]);

  const { restoreFocusAfterSubmitRef, restoreInputFocusWhenReady } = useComposerFocus({
    inputRef,
    sessionId,
    focusRequestKey,
    autoFocus,
    disabled,
  });

  const summonTargetNames = useMemo(() => summonRows.map((target) => target.label), [summonRows]);
  const resourceNames = useMemo(
    () => resources.map((resource) => resource.name ?? '').filter(Boolean),
    [resources],
  );
  const voice = useComposerVoice({
    disabled: voiceDisabled,
    ownerKey: voiceOwnerKey,
    sessionId,
    workspaceId,
    picks,
    input,
    latestInputRef,
    setInput,
    inlineReferences: sourceAttachments.inlineReferences,
    setInlineReferences: sourceAttachments.setInlineReferences,
    summonTargetNames,
    resourceNames,
    rootRef,
    inputRef,
  });

  const prompts = useComposerPrompts({
    annotations,
    connection,
    disabled,
    filesOffered: attachments || capabilitiesPending,
    inputRef,
    latestInputRef,
    menuOpen: popoverOpen || voiceListening,
    draftKey: storedDraftKey,
    ready: !awaitingService,
    references: selectedReferences,
    rootRef,
    sessionId,
    setAnnotations: onAnnotationsChange,
    setInput,
    setReferences: setSelectedReferences,
    workspaceId,
  });
  const { amend, bringing, canSave, releaseFile, returned, saveAndClear, takeMessage, takeSaved } =
    prompts;
  const filePrepared = useStableCallback((id: string, resource: WorkspaceResource) => {
    if (storedDraftKey === undefined) return;
    const moved = readDraftAttachments(storedDraftKey).files.find((file) => file.id === id)?.from;
    changeDraftAttachments(storedDraftKey, (held) => ({
      files: held.files.map((file) =>
        file.id === id && !file.resource ? uploadedFile(file, resource) : file,
      ),
    }));
    // It is uploaded here now: the workspace it came from need not keep the unsent copy.
    if (moved)
      releaseFile({
        id: moved.resource_id,
        media_type: '',
        name: '',
        origin: moved.origin,
        resource: { id: moved.resource_id, revision: '' },
        upload_id: moved.upload_id,
      });
  });
  const fileLost = useStableCallback((id: string, reason: string) => {
    amend((prompt) => ({ ...prompt, files: prompt.files.filter((file) => file.id !== id) }));
    returned.say([reason]);
  });
  const discardFiles = useStableCallback(
    async (files: readonly UploadableFilePart[]): Promise<void> =>
      onDiscardFiles?.(
        // A saved prompt or another draft still counts on an upload it shares.
        files.filter(({ kept }) => !kept || !neededElsewhere(kept, storedDraftKey)),
      ),
  );
  const promptList = useMemo(
    () => (
      <ComposerPromptList
        canSave={canSave}
        onReturnFocus={focusEditorSoon}
        onSave={saveAndClear}
        onTakeMessage={takeMessage}
        onTakeSaved={takeSaved}
        resources={resources}
        sessionId={sessionId}
      />
    ),
    [canSave, focusEditorSoon, resources, saveAndClear, sessionId, takeMessage, takeSaved],
  );

  // Stable handlers for the memoized toolbar, so a keystroke doesn't re-render its menus.
  const openSources = useStableCallback(() => connectedSources.open?.());
  const openReferencePicker = useStableCallback(() => composerReferences.openPicker());
  const chooseBehavior = useStableCallback(choose);
  const setSpotterModel = useStableCallback(spotter.set);
  const retryModelCatalog = useStableCallback((providerId?: string) =>
    onRetryModelCatalog?.(providerId),
  );
  const changeModel = useStableCallback((option: ClioModelOption) => {
    selectModel(option);
    keepOfferedEffort(option.reasoning);
    onModelChange?.(option);
  });
  const confirmModel = useStableCallback((option: ClioModelOption) => {
    selectModel(option);
    onModelChange?.(option);
  });
  // PromptInput's attachment context depends on this; a fresh one per keystroke
  // re-rendered every attachment consumer.
  const onAttachmentError = useStableCallback(attachmentRefused);

  useLayoutEffect(() => {
    const element = rootRef.current;
    if (variant !== 'docked' || !element || !onHeightChange) return;
    // Layout animations transform the composer visually while it moves. Measure
    // its layout box so the transcript inset never captures a transient scale.
    const reportHeight = () => onHeightChange(Math.ceil(element.offsetHeight));
    reportHeight();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(reportHeight);
    observer.observe(element);
    return () => observer.disconnect();
  }, [onHeightChange, variant]);

  return (
    <div
      data-slot="clio-composer-stack"
      className={cn(
        'relative',
        variant === 'docked'
          ? cn(
              'clio-composer-docked pointer-events-none flex max-h-full min-h-0 flex-col pb-3 *:pointer-events-auto *:max-w-none',
              showCommands || showReferences ? 'overflow-visible' : 'overflow-hidden',
            )
          : 'w-full',
      )}
      onKeyDown={(event) => {
        if (voice.isListeningHere && event.key === 'Escape') {
          event.preventDefault();
          voice.discardDictation();
        }
      }}
      ref={rootRef}
    >
      <span aria-live="polite" className="sr-only" role="status">
        {voice.liveAnnouncement}
      </span>
      {voice.vocabSelection ? (
        <AddToVocabularyPopover
          key={voice.ownerKey}
          anchorRect={voice.vocabSelection.rect}
          onCancel={voice.handleCancelVocabularyPopover}
          onDismissOutside={voice.handleUnpinVocabularySelection}
          onDismissTrigger={voice.handleDismissVocabularyTrigger}
          onExpand={voice.handleExpandVocabularyPopover}
          onSubmit={voice.handleAddVocabularyTerm}
          onTabBackward={voice.handleCancelVocabularyPopover}
          onTabForward={() => {
            voice.handleUnpinVocabularySelection();
            const nextControl = rootRef.current?.querySelector<HTMLElement>(
              '[data-slot="composer-voice-notice"] button:not([disabled]), [data-slot="composer-voice-problem"] button:not([disabled]), [data-slot="composer-toolbar"] button:not([disabled])',
            );
            nextControl?.focus();
          }}
          selectedText={voice.vocabSelection.trimmed}
        />
      ) : null}
      <ComposerRunAnnouncer queued={queuedMessages.length} sending={sending} state={state} />
      {showCommands ? (
        <ClioComposerCommandMenu
          commands={commands}
          commandsState={commandsState}
          onPick={(command) => {
            setInput(`${command.id} `);
            window.requestAnimationFrame(() => focusComposerEditor(inputRef.current));
          }}
          onRun={(command) => {
            setInput(command.id);
            // The form reads the committed text, so submit on the next frame.
            window.requestAnimationFrame(() => {
              const form = rootRef.current?.querySelector('form');
              const submit = form?.querySelector<HTMLButtonElement>('button[type="submit"]');
              if (!form || submit?.disabled) return;
              heldSend.cancel();
              nextDeliveryRef.current = composerDelivery(state, false);
              form.requestSubmit();
            });
          }}
          onOpenChange={setCommandMenuOpen}
          popoverId={commandPopoverId}
          query={commandQuery}
        />
      ) : null}
      {showReferences && !showCommands ? (
        // Portals into the overlay container above the composer box; the popup
        // carries `popoverId`, the editor's aria-controls target.
        <ClioComposerReferenceMenu
          handleRef={composerReferences.menuRef}
          key={composerReferences.pickerOpen ? 'picker' : 'mention'}
          mentions={mentions}
          onDismiss={composerReferences.dismiss}
          onRestoreFocus={composerReferences.restoreEditorFocus}
          onSelect={composerReferences.select}
          popoverId={composerReferences.popoverId}
          query={composerReferences.query}
          searchInput={composerReferences.pickerOpen}
          sessionId={sessionId}
          summonTargets={summonTargets}
          summons={summonRows}
          workspaceId={workspaceId}
        />
      ) : null}
      {pendingInteractions}
      {connectedSources.picker}
      {queuedMessages.length > 0 &&
      onDeleteQueuedMessage &&
      onPromoteQueuedMessage &&
      onReorderQueuedMessages &&
      onUpdateQueuedMessage ? (
        <ClioComposerQueue
          busy={queueBusy}
          paused={queuePaused}
          messages={queuedMessages}
          onDelete={onDeleteQueuedMessage}
          onOpenResource={onOpenResource}
          onPromote={onPromoteQueuedMessage}
          onReorder={onReorderQueuedMessages}
          onUpdate={onUpdateQueuedMessage}
          promoteDelivery={state === 'running' ? 'steer' : 'start'}
          resources={resources}
        />
      ) : null}
      {sessionId ? <BackgroundMcpStatus sessionId={sessionId} /> : null}
      <PromptInput
        attachments={draftFiles}
        data-evidence-composer
        data-slot="clio-composer"
        data-tour="composer"
        className="mx-auto w-full max-w-4xl shrink-0 [&>[data-slot=input-group]]:rounded-[12px] [&>[data-slot=input-group]]:pt-[14px] [&>[data-slot=input-group]]:pr-[10px] [&>[data-slot=input-group]]:pb-[8px] [&>[data-slot=input-group]]:pl-[14px] [&>[data-slot=input-group]]:shadow-none [&>[data-slot=input-group]>*]:px-0"
        maxFileSize={COMPOSER_ATTACHMENT_MAX_BYTES}
        multiple
        onError={onAttachmentError}
        onSubmit={async ({ files, text }) => {
          if (voiceListening) {
            throw new Error('Finish dictation before sending.');
          }
          if (holdableWait) {
            if (canHoldSend && !arrivalSend.pending)
              heldSend.hold(nextDeliveryRef.current ?? composerDelivery(state, false));
            throw new Error('Composer is waiting to finish connecting before sending.');
          }
          heldSend.cancel();
          arrivalSend.cancel();
          if (connectedSources.pending)
            throw new Error('Wait for the folder attachment or remove it before sending.');
          if (bringing) throw new Error('Wait for what was attached to the message.');
          if (removingAttachment) throw new Error('Wait for the attachment to be removed.');
          const trimmed = text.trim();
          if (trimmed || files.length > 0 || selectedReferences.length > 0 || annotations.length) {
            if (trimmed.startsWith('/')) {
              nextDeliveryRef.current = undefined;
              const [enteredId = '', ...parts] = trimmed.split(/\s+/);
              const { command, qualified } = commandForName(commands, enteredId);
              if (qualified) {
                const alternatives = new Intl.ListFormat(formatLocale(), {
                  type: 'disjunction',
                }).format(qualified);
                toast.error(t`${enteredId} is ambiguous; use ${alternatives}`);
                return;
              }
              if (!command) {
                toast.error(t`${enteredId} is not a command here`);
                return;
              }
              if (!command.enabled) {
                toast.error(t`${ph({ command: command.title })} is unavailable`, {
                  description: command.disabled_detail || command.disabled_reason,
                });
                return;
              }
              if (!onCommand) {
                toast.error(t`Commands are unavailable for this session`);
                return;
              }
              const commandDraft = picks?.draft;
              const commandSubmission = commandDraft?.captureSubmission?.(trimmed);
              restoreFocusAfterSubmitRef.current = true;
              let stopped = false;
              try {
                const answer = await onCommand({ commandId: command.id, input: parts.join(' ') });
                if (answer?.type === CommandResultType.refused) {
                  // Not a failure: what was typed stays, to be written another way.
                  toast.info(refusalTitle(answer), { description: answer.message });
                  stopped = true;
                  throw new Error(answer.message);
                }
                if (commandSubmission) {
                  commandSubmission.clearIfUnchanged();
                } else if (latestInputRef.current.trim() === trimmed) {
                  setInput('');
                }
                if (answer?.type === CommandResultType.draft) {
                  // Into the box of the conversation it ran in, wherever the person is now.
                  if (commandDraft) appendToDraft(commandDraft, answer.text);
                  else setInput(withDraftAfter(latestInputRef.current, answer.text));
                }
              } catch (error) {
                // PromptInput swallows a rejected submit so the draft survives;
                // without this the refusal would never reach the person.
                if (!stopped) {
                  toast.error(t`${ph({ command: command.title })} was not run`, {
                    description: composerFailureReason(error, t`The service rejected it.`),
                  });
                }
                throw error;
              } finally {
                commandSubmission?.release();
                restoreInputFocusWhenReady();
              }
              return;
            }
            const picked = selectedReferences.map(({ reference }) => toMessagePart(reference));
            const typed = typedSummons(text, summonTargets, picked);
            const listed = listedPluginItems(
              queryClient,
              settings.endpoint,
              sessionId ?? '',
              workspaceId,
            );
            const draftSubmission = picks?.draft?.captureSubmission?.(trimmed);
            restoreFocusAfterSubmitRef.current = true;
            setUploadFailure(undefined);
            uploadingFilenameRef.current = undefined;
            try {
              const comments = await commentSessionParts(annotations);
              try {
                await onSubmit({
                  behavior: messageBehavior,
                  delivery:
                    state !== 'running'
                      ? 'start'
                      : // A send held from before the run began queues behind it.
                        nextDeliveryRef.current && nextDeliveryRef.current !== 'start'
                        ? nextDeliveryRef.current
                        : 'queued',
                  files,
                  references: [
                    ...picked,
                    // An `@name` typed in full that exactly names a summon target, or what a
                    // plugin adds, is one too.
                    ...typed,
                    ...typedPluginItems(text, listed, [...picked, ...typed]),
                    ...comments,
                  ],
                  // Each typed reference stays where it was typed, as `@path` /
                  // `@label`; attached sources live in the tray, not the sentence.
                  text: withReferenceMentions(text, sourceAttachments.inlineReferences).trim(),
                  provider:
                    selectedOption?.providerId ??
                    (explicitModelSelection ? missingModel?.providerId : undefined),
                  model:
                    selectedOption?.id ??
                    (explicitModelSelection ? missingModel?.modelId : undefined),
                  onUploadProgress: (progress) => {
                    uploadingFilenameRef.current = progress.filename;
                    setUploadProgress(progress);
                  },
                  ...(variant === 'welcome' &&
                  spotter.value &&
                  messageBehavior.confirmation_policy === 'spotter-ai'
                    ? { spotterModel: spotter.value }
                    : {}),
                  ...(!sessionId && trustChoice ? { unattendedTrust: trustChoice } : {}),
                });
              } catch (error) {
                const stopped = behaviorRefusal(error);
                if (stopped) {
                  // Not a failure: the message stays, to be written another way.
                  toast.info(refusalTitle(stopped), {
                    description: t`${ph({ reason: stopped.reason })} Your message is still here.`,
                  });
                  throw error;
                }
                setRefused(storeRefusal(error));
                const reason = composerFailureReason(error, t`The service rejected it.`);
                const failedFile = uploadingFilenameRef.current;
                const retryDelivery = nextDeliveryRef.current;
                setUploadProgress(undefined);
                setUploadFailure({ filename: failedFile, message: reason });
                toast.error(
                  failedFile
                    ? t`${failedFile} could not be uploaded`
                    : unreadableReply(error)
                      ? t`Message may have been sent`
                      : state === 'running'
                        ? t`Message was not accepted`
                        : t`Message was not sent`,
                  {
                    description: t`${reason} Your message is still here.`,
                    action: { label: t`Retry`, onClick: () => retrySend(retryDelivery) },
                  },
                );
                throw error;
              } finally {
                setUploadProgress(undefined);
                restoreInputFocusWhenReady();
              }
              nextDeliveryRef.current = undefined;
              setRefused(undefined);
              returned.dismiss();
              await sourceAttachments.keep();
              if (draftSubmission) {
                draftSubmission.clearIfUnchanged();
                if (draftSubmission.isOriginActive()) {
                  window.dispatchEvent(new Event('clio:message-sent'));
                }
              } else {
                if (latestInputRef.current.trim() === trimmed) {
                  setInput('');
                  setSelectedReferences([]);
                  onAnnotationsChange?.([]);
                }
                window.dispatchEvent(new Event('clio:message-sent'));
              }
            } finally {
              draftSubmission?.release();
            }
          }
        }}
      >
        <ClioComposerFileUpload
          enabled={attachments}
          onOpenChange={setFileUploadOpen}
          open={fileUploadOpen}
          onFolderFiles={connectedSources.drop}
        />
        <ClioComposerAttachments
          onHasFilesChange={setLocalFiles}
          onLostFile={fileLost}
          onPrepareFiles={onPrepareFiles}
          onPreparedFile={filePrepared}
          onDiscardFiles={discardFiles}
          onForgetFile={({ kept }) => {
            if (kept) releaseFile(kept);
          }}
          onRemovingChange={setRemovingAttachment}
          resources={resources}
          uploadFailure={uploadFailure}
          uploadProgress={uploadProgress}
        />
        {sourceAttachments.tray(onOpenReference, connectedSources.openReference)}
        {connectedSources.attachments}
        {uploadProgress ? (
          <div className="px-3 pt-1 text-xs text-muted-foreground" role="status">
            {uploadProgress.total > 0
              ? t`Uploading ${ph({ filename: uploadProgress.filename })} ${ph({ percent: Math.round((uploadProgress.loaded / uploadProgress.total) * 100) })}%`
              : t`Uploading ${ph({ filename: uploadProgress.filename })}`}
          </div>
        ) : null}
        {/* Always mounted, so a screen reader hears the line that appears in it. */}
        <div className="w-full text-meta text-muted-foreground not-empty:pb-1.5" role="status">
          {bringing ? t`Bringing back what was attached…` : prompts.notice}
        </div>
        <ComposerReturnedNotice onDismiss={returned.dismiss} problems={returned.problems} />
        <ComposerStoreRefusal message={refused} />
        {sessionId ? (
          <ModelFitNotice
            modelId={selectedOption?.id}
            providerId={selectedOption?.providerId}
            sessionId={sessionId}
          />
        ) : null}
        <ClioComposerAnnotations
          annotations={annotations}
          onChange={(next) => onAnnotationsChange?.(next)}
        />
        <ComposerInlineReferenceEditor
          attachmentsEnabled={attachments}
          activeOptionId={composerReferences.activeOptionId}
          ariaLabel={t`Ask ${ph({ name: brand.name })}`}
          className="min-h-6 p-0 text-ui leading-6"
          disabled={disabled}
          expanded={popoverOpen}
          onCaretChange={(offset) => {
            composerReferences.onCaretChange(offset);
            voice.onCaretChange(offset);
          }}
          onChange={setInput}
          onOpenReference={onOpenReference}
          onReferencesChange={sourceAttachments.setInlineReferences}
          onSelectionChange={voice.onSelectionChange}
          placeholder={voice.isListeningHere ? t`Listening` : placeholder}
          popoverId={showCommands ? commandPopoverId : composerReferences.popoverId}
          readOnly={voice.isListeningHere}
          ref={inputRef}
          references={sourceAttachments.inlineReferences}
          unsettledRange={voice.unsettledRange}
          value={input}
          onKeyDown={(event) => {
            if (voice.isListeningHere) {
              if (event.key === 'Escape') {
                event.preventDefault();
                voice.discardDictation();
                return;
              }
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                voice.finishDictation();
                return;
              }
              return;
            }
            if (composerReferences.handleKeyDown(event)) return;
            if (
              event.key === 'Tab' &&
              !event.shiftKey &&
              !event.ctrlKey &&
              !event.altKey &&
              !event.metaKey &&
              !popoverOpen &&
              voice.vocabSelection
            ) {
              event.preventDefault();
              voice.handleExpandVocabularyPopover();
              const trigger = document.querySelector<HTMLElement>(
                '[data-slot="add-to-vocabulary-trigger"]',
              );
              if (trigger) {
                trigger.focus();
              } else {
                window.requestAnimationFrame(() => {
                  document
                    .querySelector<HTMLElement>('[data-slot="add-to-vocabulary-trigger"]')
                    ?.focus();
                });
              }
              return;
            }
            if (
              event.key === 'Escape' &&
              !popoverOpen &&
              pendingSend &&
              state !== 'running' &&
              state !== 'queued'
            ) {
              event.preventDefault();
              cancelPendingSend();
              return;
            }
            if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            const form = event.currentTarget.closest('form');
            const submit = form?.querySelector<HTMLButtonElement>('button[type="submit"]');
            // No submit square (Stop shows while work runs with nothing typed): nothing to send.
            if (!submit) return;
            const delivery = composerDelivery(state, event.ctrlKey || event.metaKey);
            if (submit.disabled || holdableWait) {
              if (canHoldSend && !arrivalSend.pending) heldSend.hold(delivery);
              return;
            }
            heldSend.cancel();
            arrivalSend.cancel();
            nextDeliveryRef.current = delivery;
            form?.requestSubmit();
          }}
        />
        {!voice.isListeningHere && (voice.localProblem || voice.addedTermNotice) ? (
          <div className="pt-1.5">
            <VoiceInlineNotice
              addedTerm={voice.addedTermNotice}
              onDismiss={voice.dismissLocalProblem}
              onOpenVoiceSettings={voice.openVoiceSettings}
              onRetry={() => void voice.startDictation()}
              onUndoTerm={voice.handleUndoAddedTerm}
              problem={voice.localProblem}
              retryDisabled={voiceDisabled}
            />
          </div>
        ) : null}
        <TooltipProvider>
          <PromptInputFooter
            className="@container/composer mt-3 -ml-1.5 min-h-[30px] w-[calc(100%+0.375rem)] min-w-0 cursor-default flex-nowrap justify-start gap-[2px] p-0 font-normal group-has-[>input]/input-group:pb-0"
            data-slot="composer-toolbar"
          >
            <ComposerToolbarControls
              attachments={attachments}
              contextReferences={contextReferences}
              capabilitiesPending={capabilitiesPending}
              sourcesOffered={Boolean(connectedSources.open)}
              sourcesPending={connectedSources.probing}
              disabled={controlsDisabled}
              onOpenSources={openSources}
              onOpenReferences={openReferencePicker}
              onReturnFocus={focusEditorSoon}
              executionMode={messageBehavior.execution_mode}
              confirmationPolicy={messageBehavior.confirmation_policy}
              reasoningEffort={messageBehavior.reasoning_effort}
              onBehaviorChange={chooseBehavior}
              activityControl={activityControl}
              workSummary={workSummary}
              externalAgentControl={externalAgentControl}
              sessionId={sessionId}
              unattendedTrust={unattendedTrust}
              spotterAvailability={spotterAvailability}
              spotterModel={spotter.value}
              onSpotterModelChange={setSpotterModel}
              modelCatalogStatus={modelCatalogStatus}
              modelLoading={modelLoading}
              modelOptions={modelOptions}
              onRetryModelCatalog={onRetryModelCatalog ? retryModelCatalog : undefined}
              selectedModel={selectedOption}
              modelProblemLabel={modelProblem?.label}
              modelProblemDetail={modelProblem?.detail}
              onModelChange={changeModel}
              onModelReselect={!sessionId ? confirmModel : undefined}
              reasoningPending={
                (connecting || modelCatalogStatus === 'loading') &&
                !selectedOption?.reasoning?.levels?.length
              }
              defaultEffortLabel={defaultReasoningLabel(
                configuredEffort,
                selectedOption?.reasoning,
              )}
              unrecognizedEffort={unrecognizedEffort}
              promptList={promptList}
              voiceListeningControl={
                voice.isListeningHere ? (
                  <VoiceListeningControls
                    elapsedMs={voice.elapsedMs}
                    finishing={voice.isFinishingHere}
                    levels={voice.levels}
                    onDiscard={voice.discardDictation}
                  />
                ) : undefined
              }
            />
            {!voice.isListeningHere || pendingSend ? (
              <ComposerToolbarStatus
                connecting={connecting || (streamOpening && pendingSend)}
                held={pendingSend}
                loadingModels={modelSettling && pendingSend}
                offline={offline}
                onCancelPending={pendingSend ? cancelPendingSend : undefined}
                sending={sendingSlow && !uploadProgress}
                preparing={catalogBlocking}
                waitingForModel={waitingForModel}
              />
            ) : null}
            <VoiceButton
              ready={voice.isReady}
              active={voice.isListeningHere}
              activeDownload={voice.activeDownload}
              disabled={disabled || (pendingSend && !voice.isListeningHere)}
              finishing={voice.isFinishingHere}
              menuOpen={voice.menuOpen}
              menuReason={voice.menuReason}
              onClick={voice.handleMicClick}
              onMenuOpenChange={voice.setMenuOpen}
              onOpenVoiceSettings={voice.openVoiceSettings}
              onStartDictation={(override) => void voice.startDictation(override)}
            />
            <ComposerSubmitControls
              state={state}
              hasContent={hasDraftContent}
              referenced={selectedReferences.length > 0 || annotations.length > 0}
              disabled={submitOrVoiceBlocked || bringing}
              onSubmit={(event) => {
                const delivery = composerDelivery(state, event.ctrlKey || event.metaKey);
                // Send while the service is starting, reconnecting, or settling keeps the
                // message and sends it once ready, as Enter does.
                if (holdableWait) {
                  event.preventDefault();
                  if (canHoldSend && !arrivalSend.pending) heldSend.hold(delivery);
                  return;
                }
                heldSend.cancel();
                arrivalSend.cancel();
                nextDeliveryRef.current = delivery;
              }}
              onStop={onStop}
            />
          </PromptInputFooter>
        </TooltipProvider>{' '}
      </PromptInput>
    </div>
  );
}
