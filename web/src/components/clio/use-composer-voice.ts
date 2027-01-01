import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { Message, TranscriptSnapshot } from '@clio/core/v3';
import { t } from '@lingui/core/macro';
import {
  composerDraftStorageKey,
  readComposerDraftForStorageKey,
  writeComposerDraftForStorageKey,
  type ComposerDraftPicks,
} from '@/hooks/use-composer-draft';
import { useRepository } from '@/hooks/use-repository';
import { usePluginCatalog } from '@/hooks/use-session-agent';
import type { InlineReferenceSelection } from '@/lib/composer-reference-domain';
import { connectionScope } from '@/lib/connection-scope';
import { formatLocale } from '@clio/view-kit/react/locale-format';
import { queryKeys } from '@/lib/query-keys';
import { QUERY_STALE_TIME_MS } from '@/lib/runtime-limits';
import { useShortcut } from '@/lib/shortcuts/hooks';
import { buildOrderedTerms } from '@/lib/voice/engine-terms';
import { resolveElevenLabsLanguageCode, resolveVoiceLanguage } from '@/lib/voice/languages';
import { voiceDictationController } from '@/lib/voice/session';
import { messageBoxOf, offerDictation } from '@/lib/voice/view-listening';
import {
  extractConversationTerms,
  extractMessagePlainTexts,
  extractPluginTerms,
  extractTermsFromWorkspaceReferences,
} from '@/lib/voice/session-terms';
import type { VoiceEngineKind, VoiceTerm } from '@/lib/voice/types';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useVoiceSettings, type VoiceStartOverride } from '@/providers/voice-settings-provider';
import { useLiveStore } from '@/store/live-store';
import type { VoiceModelId, VoiceProblem } from '@/tauri/voice';
import {
  editorSelectionOffsets,
  focusEditorAtOffset,
  selectEditorRange,
  type EditorSelectionOffsets,
} from './composer-editor-model';
import type { VoiceMenuReason } from './voice-menu';

interface UndoTermOperation {
  termId: string;
  previousTerm: VoiceTerm | null;
  replacementStart: number;
  replacementText: string;
  originalText: string;
}

/** How long the message box may take to be ready to send what was just dictated. Unit: ms. */
const SEND_READY_MS = 2_000;

/** Send the message box as Enter does, once its button can. `false`: it did not become ready. */
async function submitWhenReady(root: HTMLElement | null): Promise<boolean> {
  const until = performance.now() + SEND_READY_MS;
  while (performance.now() < until) {
    // The words have just been put there: the box is drawn with them first.
    await new Promise((done) => window.setTimeout(done, 16));
    const form = root?.querySelector('form');
    if (!form?.querySelector('button[type="submit"]:not([disabled])')) continue;
    form.requestSubmit();
    return true;
  }
  return false;
}

export interface UseComposerVoiceOptions {
  disabled?: boolean;
  ownerKey?: string;
  sessionId?: string;
  workspaceId: string;
  picks?: ComposerDraftPicks;
  input: string;
  latestInputRef: RefObject<string>;
  setInput: (value: string) => void;
  inlineReferences: readonly InlineReferenceSelection[];
  setInlineReferences: (references: readonly InlineReferenceSelection[]) => void;
  summonTargetNames: readonly string[];
  resourceNames: readonly string[];
  rootRef: RefObject<HTMLDivElement | null>;
  inputRef: RefObject<HTMLDivElement | null>;
}

/**
 * Stable per-composer dictation owner key and live listening state. Callers
 * that coordinate submit/pending-send readiness with voice can read this
 * before calling `useComposerVoice` and pass `ownerKey` through.
 */
export function useComposerVoiceOwner(workspaceId: string, sessionId?: string) {
  const composerId = useId();
  const { settings: connection } = useConnectionSettings();
  const scope = connectionScope(connection);
  const ownerKey = `${composerId}::${scope}::${workspaceId}::${sessionId ?? 'new'}`;
  const snapshot = useSyncExternalStore(
    voiceDictationController.subscribe,
    voiceDictationController.getSnapshot,
    voiceDictationController.getSnapshot,
  );
  const isListeningHere =
    snapshot.ownerKey === ownerKey &&
    (snapshot.phase === 'listening' || snapshot.phase === 'finishing');
  return { ownerKey, isListeningHere };
}

export function useComposerVoice({
  disabled = false,
  ownerKey: providedOwnerKey,
  sessionId,
  workspaceId,
  picks,
  input,
  latestInputRef,
  setInput,
  inlineReferences,
  setInlineReferences,
  summonTargetNames,
  resourceNames,
  rootRef,
  inputRef,
}: UseComposerVoiceOptions) {
  const composerId = useId();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const repository = useRepository();
  const { settings: connection } = useConnectionSettings();
  const locale = formatLocale();
  const {
    desktop,
    settings,
    effectiveEngine,
    models,
    hasElevenLabsKey,
    activeDownload,
    isReady,
    createEngine,
    addTerm,
    updateTerm,
    removeTerm,
  } = useVoiceSettings();

  // Bind ownership to the actual draft scope (composer + connection + workspace + session)
  // so switching connections, conversations or workspaces finishes only the departing owner
  // and routes any late-arriving text/references back to the original conversation draft.
  const scope = connectionScope(connection);
  const ownerKey =
    providedOwnerKey ??
    `${composerId}::${scope}::${workspaceId}::${sessionId ?? 'new'}`;

  const snapshot = useSyncExternalStore(
    voiceDictationController.subscribe,
    voiceDictationController.getSnapshot,
    voiceDictationController.getSnapshot,
  );
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuReason, setMenuReason] = useState<VoiceMenuReason>('setup');
  const [localProblemState, setLocalProblemState] = useState<{
    ownerKey: string;
    problem: VoiceProblem;
  } | null>(null);
  const [selectionState, setSelectionState] = useState<{
    ownerKey: string;
    value: EditorSelectionOffsets;
  } | null>(null);
  const [pinnedVocabSelection, setPinnedVocabSelection] = useState<{
    ownerKey: string;
    start: number;
    end: number;
    text: string;
    trimmed: string;
    rect: { left: number; top: number; width: number; height: number };
  } | null>(null);
  const [addedTermNoticeState, setAddedTermNoticeState] = useState<{
    ownerKey: string;
    term: string;
    undo: UndoTermOperation;
  } | null>(null);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');
  const [trackedOwnerKey, setTrackedOwnerKey] = useState(ownerKey);

  // Reset owner-scoped ephemeral UI state immediately on conversation/workspace change
  // so pinned selections, Undo notices, setup popovers, local errors, and live announcements
  // never carry over or resurrect on A→B→A.
  if (trackedOwnerKey !== ownerKey) {
    setTrackedOwnerKey(ownerKey);
    setMenuOpen(false);
    setLocalProblemState(null);
    setSelectionState(null);
    setPinnedVocabSelection(null);
    setAddedTermNoticeState(null);
    setLiveAnnouncement('');
  }

  if (disabled && menuOpen) {
    setMenuOpen(false);
  }

  const localProblem =
    localProblemState?.ownerKey === ownerKey ? localProblemState.problem : null;
  const selection = selectionState?.ownerKey === ownerKey ? selectionState.value : null;
  const addedTermNotice =
    addedTermNoticeState?.ownerKey === ownerKey ? addedTermNoticeState : null;

  const lastCaretRef = useRef<number | undefined>(undefined);
  const lastSelectionRef = useRef<EditorSelectionOffsets | null>(null);
  const pressedAtRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const activeOwnerKeyRef = useRef(ownerKey);
  const disabledRef = useRef(disabled);
  const setInputRef = useRef(setInput);
  const setInlineReferencesRef = useRef(setInlineReferences);
  const inlineReferencesRef = useRef(inlineReferences);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useLayoutEffect(() => {
    disabledRef.current = disabled;
    setInputRef.current = setInput;
    setInlineReferencesRef.current = setInlineReferences;
    inlineReferencesRef.current = inlineReferences;
  }, [disabled, inlineReferences, setInlineReferences, setInput]);

  useEffect(() => {
    if (!disabled) return;
    pressedAtRef.current = null;
    voiceDictationController.cancelPendingStart(ownerKey);
  }, [disabled, ownerKey]);

  // Preload workspace references, installed plugins, and MCP servers on workspace/session
  // open and change so dictation starts immediately without waiting on network requests.
  const workspaceFilesQuery = useQuery({
    enabled: settings.sessionNames && Boolean(workspaceId),
    queryKey: queryKeys.workspaceReferences(connection.endpoint, workspaceId, '', 'workspace_file'),
    queryFn: ({ signal }) =>
      repository.workspaceReferences(workspaceId, { kinds: ['workspace_file'] }, signal),
    staleTime: QUERY_STALE_TIME_MS,
  });

  const pluginCatalogQuery = usePluginCatalog(settings.sessionNames);

  const mcpServersQuery = useQuery({
    enabled: settings.sessionNames && Boolean(connection.endpoint),
    queryKey: queryKeys.key('mcp-servers', connection.endpoint, workspaceId || 'global', sessionId),
    queryFn: ({ signal }) =>
      repository.mcpServers(workspaceId || undefined, signal, { sessionId }),
    staleTime: QUERY_STALE_TIME_MS,
  });

  const allMessages = useLiveStore((state) => state.entities.messages);

  const connectionScopeKey = connectionScope(connection);
  const conversationPlainTexts = useMemo(() => {
    if (!settings.sessionNames || !sessionId) return [];
    const byId = new Map<string, Message>();
    const cached = queryClient.getQueryData<TranscriptSnapshot>(
      queryKeys.transcriptPage(connectionScopeKey, sessionId),
    );
    if (cached?.messages) {
      for (const message of cached.messages) {
        byId.set(message.id, message);
      }
    }
    for (const message of Object.values(allMessages)) {
      if (message.session_id === sessionId) {
        byId.set(message.id, message);
      }
    }
    const ordered = [...byId.values()].sort((a, b) => a.created_at.localeCompare(b.created_at));
    return extractMessagePlainTexts(ordered.slice(-30));
  }, [allMessages, connectionScopeKey, queryClient, sessionId, settings.sessionNames]);

  const workspaceTerms = useMemo(() => {
    if (!settings.sessionNames) return [];
    const references = [
      ...inlineReferences.map((ref) => ref.reference),
      ...(workspaceFilesQuery.data ?? []),
    ];
    return [
      ...extractTermsFromWorkspaceReferences(references),
      ...extractPluginTerms(resourceNames),
    ];
  }, [inlineReferences, resourceNames, settings.sessionNames, workspaceFilesQuery.data]);

  const pluginTerms = useMemo(() => {
    if (!settings.sessionNames) return [];
    const names: string[] = [...summonTargetNames];
    for (const plugin of pluginCatalogQuery.data?.plugins ?? []) {
      if (plugin.title) names.push(plugin.title);
      if (plugin.id) names.push(plugin.id);
      for (const server of plugin.mcp_servers) names.push(server);
      for (const subagent of plugin.subagents) names.push(subagent);
      for (const flow of plugin.flows) names.push(flow);
    }
    for (const server of mcpServersQuery.data ?? []) {
      if (server.name) names.push(server.name);
      if (server.id) names.push(server.id);
      if (server.plugin) names.push(server.plugin);
    }
    return extractPluginTerms(names);
  }, [mcpServersQuery.data, pluginCatalogQuery.data?.plugins, settings.sessionNames, summonTargetNames]);

  const precomputedTermsRef = useRef({
    conversationPlainTexts,
    workspaceTerms,
    pluginTerms,
  });
  useEffect(() => {
    precomputedTermsRef.current = {
      conversationPlainTexts,
      workspaceTerms,
      pluginTerms,
    };
  }, [conversationPlainTexts, pluginTerms, workspaceTerms]);

  const prevPhaseRef = useRef(snapshot.phase);
  const prevOwnedRef = useRef(snapshot.ownerKey === ownerKey);
  const prevSettledAnnouncementRef = useRef(snapshot.settledAnnouncement);

  // Subscribe to controller transitions for problem routing and screen-reader announcements
  // directly inside the external store callback (never cascading setState inside useEffect).
  useEffect(() => {
    const initial = voiceDictationController.getSnapshot();
    prevPhaseRef.current = initial.phase;
    prevOwnedRef.current = initial.ownerKey === ownerKey;
    prevSettledAnnouncementRef.current =
      initial.ownerKey === ownerKey ? initial.settledAnnouncement : '';

    return voiceDictationController.subscribe(() => {
      const next = voiceDictationController.getSnapshot();
      const owned = next.ownerKey === ownerKey;
      const wasOwned = prevOwnedRef.current;
      prevOwnedRef.current = owned;

      const prev = prevPhaseRef.current;
      prevPhaseRef.current = next.phase;

      const prevSettled = prevSettledAnnouncementRef.current;
      const departingToIdle = wasOwned && !owned && next.ownerKey === null;

      if (owned || departingToIdle) {
        prevSettledAnnouncementRef.current = next.settledAnnouncement;
      } else {
        prevSettledAnnouncementRef.current = '';
      }

      const hasNewSettled =
        (owned || departingToIdle) &&
        Boolean(next.settledAnnouncement) &&
        next.settledAnnouncement !== prevSettled;

      if (hasNewSettled) {
        setLiveAnnouncement(next.settledAnnouncement);
      } else if (owned) {
        if (prev !== 'listening' && next.phase === 'listening') {
          setLiveAnnouncement(t`Listening`);
        } else if (prev !== 'finishing' && next.phase === 'finishing') {
          setLiveAnnouncement(t`Finishing dictation`);
        } else if (prev !== 'idle' && next.phase === 'idle') {
          setLiveAnnouncement(t`Dictation stopped`);
        }
      } else if (wasOwned && prev !== 'idle' && (next.phase === 'idle' || next.ownerKey !== ownerKey)) {
        setLiveAnnouncement(t`Dictation stopped`);
      }

      const problem = owned || departingToIdle ? next.problem : null;
      if (!problem) return;
      if (problem.code === 'capture_superseded') {
        voiceDictationController.clearProblem();
        return;
      }
      if (problem.code === 'mic_permission_denied') {
        setMenuReason('mic_blocked');
        if (!disabledRef.current) setMenuOpen(true);
        setLocalProblemState(null);
        voiceDictationController.clearProblem();
        return;
      }
      if (problem.code === 'elevenlabs_key_rejected') {
        setMenuReason('bad_key');
        if (!disabledRef.current) setMenuOpen(true);
        setLocalProblemState(null);
        voiceDictationController.clearProblem();
        return;
      }
      setLocalProblemState({ ownerKey, problem });
      voiceDictationController.clearProblem();
    });
  }, [ownerKey]);

  const isOwnedHere = snapshot.ownerKey === ownerKey;
  const isListeningHere =
    isOwnedHere && (snapshot.phase === 'listening' || snapshot.phase === 'finishing');
  const isFinishingHere = isOwnedHere && snapshot.phase === 'finishing';

  // Auto-clear "{term} added · Undo" notice after 8 seconds.
  useEffect(() => {
    if (!addedTermNotice) return undefined;
    const timer = window.setTimeout(() => setAddedTermNoticeState(null), 8000);
    return () => window.clearTimeout(timer);
  }, [addedTermNotice]);

  // Finish cleanly only when THIS owner departs (conversation/workspace switch or unmount),
  // without stopping an unrelated composer that owns the active recording.
  useEffect(() => {
    activeOwnerKeyRef.current = ownerKey;
    lastSelectionRef.current = null;
    const departingOwnerKey = ownerKey;
    return () => {
      void voiceDictationController.finishIfOwner(departingOwnerKey);
    };
  }, [ownerKey]);

  const collectSessionTerms = useCallback(() => {
    const {
      conversationPlainTexts: messages,
      workspaceTerms: workspace,
      pluginTerms: plugins,
    } = precomputedTermsRef.current;

    const conversation = settings.sessionNames
      ? extractConversationTerms(latestInputRef.current, messages)
      : [];

    return buildOrderedTerms(
      {
        mine: settings.terms,
        conversation,
        workspace,
        plugins,
      },
      settings.sessionNames,
    );
  }, [latestInputRef, settings.sessionNames, settings.terms]);

  const startDictation = useCallback(
    async (override?: VoiceStartOverride): Promise<boolean> => {
      if (disabled) return false;
      setLocalProblemState(null);
      setAddedTermNoticeState(null);

      const targetEngine: VoiceEngineKind = desktop
        ? (override?.engine ?? effectiveEngine)
        : 'elevenlabs';
      const targetModel: VoiceModelId = override?.model ?? settings.model;
      const targetReady =
        targetEngine === 'elevenlabs'
          ? hasElevenLabsKey
          : desktop && models[targetModel].phase === 'ready';

      if (!targetReady) {
        setPinnedVocabSelection(null);
        setSelectionState(null);
        setMenuReason('setup');
        setMenuOpen(true);
        return false;
      }

      const currentText = latestInputRef.current;
      // Capture the real editor selection BEFORE dismissing the vocabulary popover.
      const liveSelection = editorSelectionOffsets(inputRef.current);
      const activeSelection =
        liveSelection && liveSelection.end > liveSelection.start
          ? liveSelection
          : lastSelectionRef.current &&
              lastSelectionRef.current.end > lastSelectionRef.current.start
            ? lastSelectionRef.current
            : null;
      setPinnedVocabSelection(null);
      setSelectionState(null);
      lastSelectionRef.current = null;

      const insertAt = Math.min(
        Math.max(0, liveSelection?.end ?? lastCaretRef.current ?? currentText.length),
        currentText.length,
      );
      const selectionStart = activeSelection
        ? Math.min(Math.max(0, activeSelection.start), currentText.length)
        : insertAt;
      const selectionEnd = activeSelection
        ? Math.min(Math.max(selectionStart, activeSelection.end), currentText.length)
        : insertAt;

      const { fixList, engineTerms } = collectSessionTerms();
      const language =
        targetEngine === 'local'
          ? targetModel === 'ml'
            ? resolveVoiceLanguage(settings.language, locale)
            : undefined
          : resolveElevenLabsLanguageCode(settings.language);

      const capturedOwnerKey = ownerKey;
      const capturedDraftBridge = picks?.draft ?? null;
      const capturedStorageKey =
        sessionId && connection.endpoint
          ? composerDraftStorageKey(scope, sessionId)
          : null;

      const started = await voiceDictationController.start({
        engine: createEngine({ engine: targetEngine, model: targetModel }),
        shouldStart: () =>
          mountedRef.current &&
          activeOwnerKeyRef.current === capturedOwnerKey &&
          !disabledRef.current &&
          rootRef.current !== null &&
          rootRef.current.offsetParent !== null,
        target: {
          ownerKey: capturedOwnerKey,
          beforeText: currentText,
          beforeReferences: [...inlineReferencesRef.current],
          selectionStart,
          selectionEnd,
          readCurrent: () => {
            if (mountedRef.current && activeOwnerKeyRef.current === capturedOwnerKey) {
              return {
                text: latestInputRef.current,
                references: [...inlineReferencesRef.current],
              };
            }
            if (capturedDraftBridge) {
              return capturedDraftBridge.read();
            }
            if (capturedStorageKey) {
              return readComposerDraftForStorageKey(capturedStorageKey);
            }
            return null;
          },
          apply: (nextText, nextReferences) => {
            if (mountedRef.current && activeOwnerKeyRef.current === capturedOwnerKey) {
              setInputRef.current(nextText);
              setInlineReferencesRef.current(nextReferences);
            } else if (capturedDraftBridge) {
              // Routes directly into the same held draft (including non-persisted new-conversation
              // drafts across layout remounts) without persisting transient drafts or leaking to
              // a different workspace.
              capturedDraftBridge.write(nextText, nextReferences);
            } else if (capturedStorageKey) {
              writeComposerDraftForStorageKey(capturedStorageKey, nextText, nextReferences);
            }
          },
          focusAt: (offset) => {
            window.requestAnimationFrame(() => {
              if (mountedRef.current && activeOwnerKeyRef.current === capturedOwnerKey) {
                focusEditorAtOffset(inputRef.current, offset);
              }
            });
          },
        },
        startOptions: {
          language,
          terms: engineTerms,
          strength: settings.strength,
        },
        fixList,
      });
      if (started) {
        window.requestAnimationFrame(() => {
          if (mountedRef.current && activeOwnerKeyRef.current === capturedOwnerKey) {
            inputRef.current?.focus();
          }
        });
      }
      return started;
    },
    [
      collectSessionTerms,
      connection.endpoint,
      createEngine,
      desktop,
      disabled,
      effectiveEngine,
      hasElevenLabsKey,
      inputRef,
      latestInputRef,
      locale,
      models,
      ownerKey,
      picks,
      rootRef,
      scope,
      sessionId,
      settings.language,
      settings.model,
      settings.strength,
    ],
  );

  // A plugin's view of this conversation may ask for this same dictation (`clio/listen`), and so
  // may one open in a new conversation: what is said there is sent as its first message.
  const startRef = useRef(startDictation);
  useLayoutEffect(() => {
    startRef.current = startDictation;
  });
  useEffect(
    () =>
      offerDictation({
        messageBox: messageBoxOf(workspaceId, sessionId),
        ownerKey,
        start: () => startRef.current(),
        send: () => submitWhenReady(rootRef.current),
      }),
    [ownerKey, rootRef, sessionId, workspaceId],
  );

  const finishDictation = useCallback(() => {
    if (voiceDictationController.cancelPendingStart(ownerKey)) return;
    if (!isListeningHere) return;
    void voiceDictationController.finish();
  }, [isListeningHere, ownerKey]);

  const discardDictation = useCallback(() => {
    if (voiceDictationController.cancelPendingStart(ownerKey)) return;
    if (!isListeningHere) return;
    void voiceDictationController.discard();
  }, [isListeningHere, ownerKey]);

  const handleMicClick = useCallback(() => {
    if (voiceDictationController.cancelPendingStart(ownerKey)) return;
    if (isListeningHere) {
      finishDictation();
      return;
    }
    if (disabled) return;
    if (activeDownload && !isReady) {
      setMenuReason('setup');
      setMenuOpen((open) => !open);
      return;
    }
    void startDictation();
  }, [activeDownload, disabled, finishDictation, isListeningHere, isReady, ownerKey, startDictation]);

  const handleMenuOpenChange = useCallback(
    (nextOpen: boolean) => {
      setMenuOpen(disabled ? false : nextOpen);
    },
    [disabled],
  );

  const openVoiceSettings = useCallback(() => {
    const from = `${location.pathname}${location.search}`;
    void navigate('/settings/voice', { state: { from } });
  }, [location.pathname, location.search, navigate]);

  // Global / composer dictation shortcut with push-to-talk release detection.
  useShortcut(
    'dictate',
    () => {
      // Only handle if this composer is mounted and visible.
      if (!rootRef.current || rootRef.current.offsetParent === null) return;
      if (voiceDictationController.cancelPendingStart(ownerKey)) {
        pressedAtRef.current = null;
        return;
      }
      if (isListeningHere) {
        pressedAtRef.current = null;
        finishDictation();
        return;
      }
      pressedAtRef.current = performance.now();
      void startDictation();
    },
    {
      enabled: !disabled,
      allowInTextField: true,
      onRelease: (reason) => {
        const pressedAt = pressedAtRef.current;
        pressedAtRef.current = null;
        if (!settings.pushToTalk || pressedAt === null) return;
        const heldLongEnough =
          reason === 'blur' || performance.now() - pressedAt >= settings.holdMs;
        if (!heldLongEnough) return;
        if (voiceDictationController.cancelPendingStart(ownerKey)) return;
        const current = voiceDictationController.getSnapshot();
        if (current.ownerKey === ownerKey && current.phase === 'listening') {
          void voiceDictationController.finish();
        }
      },
    },
  );

  // Compute eligible selection for "Add to vocabulary".
  const liveVocabSelection = useMemo(() => {
    if (
      disabled ||
      !isReady ||
      isListeningHere ||
      !selection ||
      !selection.rect ||
      selection.containsReference
    ) {
      return null;
    }
    if (selection.end <= selection.start) return null;
    const raw = input.slice(selection.start, selection.end);
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 60) return null;
    return {
      start: selection.start,
      end: selection.end,
      text: raw,
      trimmed,
      rect: selection.rect,
    };
  }, [disabled, input, isListeningHere, isReady, selection]);

  const activePinnedVocabSelection = useMemo(() => {
    if (disabled || !pinnedVocabSelection || !isReady || isListeningHere) return null;
    if (pinnedVocabSelection.ownerKey !== ownerKey) return null;
    if (input.slice(pinnedVocabSelection.start, pinnedVocabSelection.end) !== pinnedVocabSelection.text) {
      return null;
    }
    return pinnedVocabSelection;
  }, [disabled, input, isListeningHere, isReady, ownerKey, pinnedVocabSelection]);

  const vocabSelection = activePinnedVocabSelection ?? liveVocabSelection;

  const handleExpandVocabularyPopover = useCallback(() => {
    if (liveVocabSelection) {
      setPinnedVocabSelection({ ownerKey, ...liveVocabSelection });
    }
  }, [liveVocabSelection, ownerKey]);

  const handleUnpinVocabularySelection = useCallback(() => {
    setPinnedVocabSelection(null);
    setSelectionState(null);
    lastSelectionRef.current = null;
  }, []);

  const handleDismissVocabularyTrigger = useCallback(() => {
    const prev = vocabSelection;
    setPinnedVocabSelection(null);
    setSelectionState(null);
    lastSelectionRef.current = null;
    window.requestAnimationFrame(() => {
      focusEditorAtOffset(inputRef.current, prev?.end);
    });
  }, [inputRef, vocabSelection]);

  const dismissLocalProblem = useCallback(() => {
    setLocalProblemState(null);
    window.requestAnimationFrame(() => {
      focusEditorAtOffset(inputRef.current);
    });
  }, [inputRef]);

  const handleAddVocabularyTerm = useCallback(
    (replacement: string) => {
      if (!vocabSelection) return;
      const existing =
        settings.terms.find(
          (item) => item.term.toLowerCase() === replacement.trim().toLowerCase(),
        ) ?? null;
      const delta = replacement.length - (vocabSelection.end - vocabSelection.start);
      const nextText =
        latestInputRef.current.slice(0, vocabSelection.start) +
        replacement +
        latestInputRef.current.slice(vocabSelection.end);
      const nextRefs = inlineReferencesRef.current.map((ref) =>
        ref.offset > vocabSelection.start
          ? { ...ref, offset: Math.max(vocabSelection.start, ref.offset + delta) }
          : ref,
      );
      const sounds =
        vocabSelection.trimmed.toLowerCase() !== replacement.trim().toLowerCase()
          ? [vocabSelection.trimmed]
          : [];
      const saved = addTerm(replacement, sounds);
      const undo: UndoTermOperation = {
        termId: existing ? existing.id : saved.id,
        previousTerm: existing ? { ...existing, sounds: [...existing.sounds] } : null,
        replacementStart: vocabSelection.start,
        replacementText: replacement,
        originalText: vocabSelection.text,
      };
      setInput(nextText);
      setInlineReferences(nextRefs);
      setPinnedVocabSelection(null);
      setSelectionState(null);
      lastSelectionRef.current = null;
      setLocalProblemState(null);
      setAddedTermNoticeState({ ownerKey, term: replacement, undo });
      window.requestAnimationFrame(() => {
        focusEditorAtOffset(inputRef.current, vocabSelection.start + replacement.length);
      });
    },
    [
      addTerm,
      inputRef,
      latestInputRef,
      ownerKey,
      setInlineReferences,
      setInput,
      settings.terms,
      vocabSelection,
    ],
  );

  const handleCancelVocabularyPopover = useCallback(() => {
    const prev = vocabSelection;
    setPinnedVocabSelection(null);
    setSelectionState(null);
    lastSelectionRef.current = null;
    if (prev) {
      window.requestAnimationFrame(() => {
        selectEditorRange(inputRef.current, prev.start, prev.end);
      });
    }
  }, [inputRef, vocabSelection]);

  const handleUndoAddedTerm = useCallback(() => {
    if (!addedTermNotice || addedTermNotice.ownerKey !== ownerKey) return;
    const { undo } = addedTermNotice;

    // Revert ONLY the term that this action added or merged, preserving any other terms.
    if (undo.previousTerm) {
      updateTerm(undo.previousTerm.id, {
        term: undo.previousTerm.term,
        sounds: [...undo.previousTerm.sounds],
      });
    } else {
      removeTerm(undo.termId);
    }

    // Splice ONLY the replaced span if it is still intact, preserving any subsequent typing
    // and shifting only inline references that come after the replaced span.
    const currentText = latestInputRef.current;
    const spanEnd = undo.replacementStart + undo.replacementText.length;
    if (currentText.slice(undo.replacementStart, spanEnd) === undo.replacementText) {
      const revertedText =
        currentText.slice(0, undo.replacementStart) +
        undo.originalText +
        currentText.slice(spanEnd);
      const delta = undo.originalText.length - undo.replacementText.length;
      const revertedRefs = inlineReferencesRef.current.map((ref) =>
        ref.offset > undo.replacementStart
          ? { ...ref, offset: Math.max(undo.replacementStart, ref.offset + delta) }
          : ref,
      );
      setInput(revertedText);
      setInlineReferences(revertedRefs);
      window.requestAnimationFrame(() => {
        focusEditorAtOffset(inputRef.current, undo.replacementStart + undo.originalText.length);
      });
    } else {
      window.requestAnimationFrame(() => {
        focusEditorAtOffset(inputRef.current);
      });
    }
    setAddedTermNoticeState(null);
  }, [
    addedTermNotice,
    inputRef,
    latestInputRef,
    ownerKey,
    removeTerm,
    setInlineReferences,
    setInput,
    updateTerm,
  ]);

  const handleSelectionChange = useCallback(
    (next: EditorSelectionOffsets | null) => {
      lastSelectionRef.current = next;
      setSelectionState(next ? { ownerKey, value: next } : null);
    },
    [ownerKey],
  );

  return {
    ownerKey,
    isReady,
    isListeningHere,
    isFinishingHere,
    levels: snapshot.bars,
    elapsedMs: snapshot.elapsedSeconds * 1000,
    unsettledRange: isOwnedHere ? snapshot.unsettledRange : null,
    activeDownload,
    menuOpen: disabled ? false : menuOpen,
    menuReason,
    setMenuOpen: handleMenuOpenChange,
    localProblem,
    dismissLocalProblem,
    addedTermNotice,
    liveAnnouncement,
    vocabSelection,
    onCaretChange: (offset: number | undefined) => {
      if (offset !== undefined) lastCaretRef.current = offset;
    },
    onSelectionChange: handleSelectionChange,
    handleMicClick,
    startDictation,
    finishDictation,
    discardDictation,
    openVoiceSettings,
    handleAddVocabularyTerm,
    handleCancelVocabularyPopover,
    handleDismissVocabularyTrigger,
    handleExpandVocabularyPopover,
    handleUnpinVocabularySelection,
    handleUndoAddedTerm,
  };
}
