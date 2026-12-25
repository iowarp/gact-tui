import { useCallback, useEffect, useRef, useState } from 'react';
import { plural, t } from '@lingui/core/macro';
import { CheckIcon, ChevronDownIcon, ChevronRightIcon, ExternalLinkIcon, Loader2Icon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { CloseIcon, DeleteIcon, EditIcon, RetryIcon } from '@/lib/icon-vocabulary';
import { vocab } from '@/lib/brand-vocabulary';
import { SETTINGS_COLUMN } from '@/lib/settings-fold';
import { useShortcutPresentation } from '@/lib/shortcuts/hooks';
import { chordFromEvent } from '@/lib/shortcuts/keys';
import {
  detectKeyPlatform,
  findShortcutConflict,
  hasCustomShortcut,
  resetCustomShortcut,
  setCustomShortcut,
  setShortcutCaptureActive,
} from '@/lib/shortcuts/registry';
import { cn } from '@/lib/utils';
import { formatLocale } from '@/lib/locale-format';
import { MULTILINGUAL_VOICE_LANGUAGES, resolveVoiceLanguage } from '@/lib/voice/languages';
import {
  ELEVENLABS_ACCOUNT_URL,
  ELEVENLABS_API_KEYS_URL,
  ELEVENLABS_BASE_HOURLY_LABEL,
  ELEVENLABS_WITH_VOCABULARY_HOURLY_LABEL,
} from '@/lib/voice/pricing';
import {
  VOICE_MODEL_METADATA,
  type VoiceEngineKind,
  type VoiceStrength,
  type VoiceTerm,
} from '@/lib/voice/types';
import { useVoiceSettings } from '@/providers/voice-settings-provider';
import type {
  VoiceElevenLabsRemoveResult,
  VoiceElevenLabsSaveResult,
  VoiceModelId,
  VoiceProblem,
} from '@/tauri/voice';
import { IconButton } from './primitives/icon-button';
import { SegmentedControl } from './primitives/segmented-control';
import { SettingsGroupLabel, SettingsRow } from './settings-row';
import { SettingsSectionHeading } from './settings-section-heading';
import {
  formatElevenLabsRemoveError,
  formatElevenLabsSaveError,
  formatModelActionError,
  formatModelError,
  formatVoiceBytes,
  formatVoiceEta,
  formatVoiceProblemMessage,
} from './voice-copy';
import { VoiceLevelMeter } from './voice-level-meter';

type VoiceSettingsTab = 'setup' | 'vocabulary';

const SYSTEM_DEFAULT_VALUE = '__system_default__';

function strengthNote(
  strength: VoiceStrength,
  showElevenLabsVocabNote: boolean,
  vocabPrice: string,
): string {
  switch (strength) {
    case 'off':
      return t`Terms are only fixed after you speak.`;
    case 'light':
      return showElevenLabsVocabNote
        ? t`Leans slightly towards your terms. ElevenLabs charges ${vocabPrice} / hr with your vocabulary.`
        : t`Leans slightly towards your terms.`;
    case 'normal':
      return showElevenLabsVocabNote
        ? t`Leans towards your terms. ElevenLabs charges ${vocabPrice} / hr with your vocabulary.`
        : t`Leans towards your terms.`;
    case 'strong':
      return showElevenLabsVocabNote
        ? t`May put your terms where you didn't say them. ElevenLabs charges ${vocabPrice} / hr with your vocabulary.`
        : t`May put your terms where you didn't say them.`;
  }
}

export function VoiceSettings() {
  const locale = formatLocale();
  const {
    desktop,
    settings,
    effectiveEngine,
    models,
    cancellingModels,
    modelActionErrors,
    elevenLabsScopeKey,
    hasElevenLabsKey,
    elevenLabsStatusError,
    devices,
    mediaControlMode,
    preferredDeviceMissing,
    updateSettings,
    addTerm,
    updateTerm,
    removeTerm,
    downloadModel,
    cancelModelDownload,
    removeModel,
    saveElevenLabsKey,
    removeElevenLabsKey,
    openMicSettings,
    startMicTest,
  } = useVoiceSettings();

  const [tab, setTab] = useState<VoiceSettingsTab>('setup');
  const [advancedOpen, setAdvancedOpen] = useState(false);

  // Microphone test state
  const [testingMic, setTestingMic] = useState(false);
  const [testLevels, setTestLevels] = useState<number[]>(() => new Array<number>(9).fill(0.12));
  const [testProblem, setTestProblem] = useState<VoiceProblem | null>(null);
  const stopTestRef = useRef<(() => Promise<void>) | null>(null);

  // Shortcut recording state
  const [recordingShortcut, setRecordingShortcut] = useState(false);
  const [shortcutError, setShortcutError] = useState<string | null>(null);
  const dictatePresentation = useShortcutPresentation('dictate');
  const dictateCustomized = hasCustomShortcut('dictate');

  // Vocabulary add form state
  const [newTerm, setNewTerm] = useState('');
  const [newSounds, setNewSounds] = useState('');

  const stopMicTest = useCallback(async () => {
    const stop = stopTestRef.current;
    stopTestRef.current = null;
    setTestingMic(false);
    setTestLevels(new Array<number>(9).fill(0.12));
    if (stop) {
      await stop().catch(() => {});
    }
  }, []);

  useEffect(() => {
    return () => {
      void stopMicTest();
    };
  }, [stopMicTest]);

  // Shortcut capture listener
  useEffect(() => {
    if (!recordingShortcut) return undefined;
    setShortcutCaptureActive(true);
    const onKeyDown = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') {
        setRecordingShortcut(false);
        setShortcutError(null);
        return;
      }
      const chord = chordFromEvent(event, detectKeyPlatform());
      if (!chord) return;
      const conflict = findShortcutConflict(chord, 'dictate');
      if (conflict) {
        const conflictLabel = conflict.name;
        setShortcutError(t`Already used by ${conflictLabel}.`);
        return;
      }
      setCustomShortcut('dictate', chord);
      setShortcutError(null);
      setRecordingShortcut(false);
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      setShortcutCaptureActive(false);
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, [recordingShortcut]);

  const handleToggleMicTest = async () => {
    if (testingMic) {
      await stopMicTest();
      return;
    }
    setTestProblem(null);
    setTestingMic(true);
    const started = await startMicTest(
      (level) => {
        setTestLevels((prev) => [...prev.slice(1), Math.max(0.08, Math.min(1, level))]);
      },
      (problem) => {
        setTestProblem(problem);
        void stopMicTest();
      },
    );
    if (!started.ok) {
      setTestingMic(false);
      setTestProblem(started.problem);
      return;
    }
    stopTestRef.current = started.stop;
  };

  const handleAddTerm = (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = newTerm.trim();
    if (!trimmed) return;
    const sounds = newSounds
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
    addTerm(trimmed, sounds);
    setNewTerm('');
    setNewSounds('');
  };

  const product = vocab.product;
  const basePrice = ELEVENLABS_BASE_HOURLY_LABEL;
  const vocabPrice = ELEVENLABS_WITH_VOCABULARY_HOURLY_LABEL;
  const hasCustomTerms = settings.terms.length > 0;
  const resolvedLanguage = resolveVoiceLanguage(settings.language, locale);
  const selectedDeviceValue = settings.deviceId ?? SYSTEM_DEFAULT_VALUE;
  const missingDeviceLabel = settings.deviceName ?? t`Saved microphone`;

  return (
    <div className="grid min-w-0 grid-cols-1 gap-4" data-settings-anchor="voice">
      <SettingsSectionHeading
        actions={
          <SegmentedControl
            label={t`Voice sections`}
            onValueChange={setTab}
            options={[
              { value: 'setup', label: t`Setup` },
              { value: 'vocabulary', label: t`Vocabulary` },
            ]}
            radiogroup
            value={tab}
          />
        }
        info={t`Dictate into any prompt box. Audio is never sent to ${product} or saved to disk.`}
        title={t`Voice`}
      />

      {tab === 'setup' ? (
        <div className="grid min-w-0 grid-cols-1 gap-0">
          <SettingsRow
            description={
              desktop
                ? t`Choose whether transcription runs locally on this computer or streams directly to ElevenLabs.`
                : t`In a browser, dictation streams directly from your microphone to ElevenLabs.`
            }
            note={
              effectiveEngine === 'local' && desktop
                ? t`Stays on this computer`
                : hasCustomTerms && settings.strength !== 'off'
                  ? t`Goes to ElevenLabs, ${basePrice} an hour, ${vocabPrice} with your vocabulary`
                  : t`Goes to ElevenLabs, ${basePrice} an hour`
            }
            title={t`Transcribe`}
            wideControl
          >
            {desktop ? (
              <SegmentedControl
                label={t`Transcribe`}
                onValueChange={(next: VoiceEngineKind) => updateSettings({ engine: next })}
                options={[
                  { value: 'local', label: t`On this computer` },
                  { value: 'elevenlabs', label: t`With ElevenLabs` },
                ]}
                radiogroup
                value={effectiveEngine}
              />
            ) : (
              <span className="text-ui text-muted-foreground">{t`With ElevenLabs`}</span>
            )}
          </SettingsRow>

          {desktop && effectiveEngine === 'local' ? (
            <>
              <SettingsGroupLabel
                className={SETTINGS_COLUMN}
                info={
                  <div className="grid gap-1.5">
                    <div>{t`Speech models are downloaded once and run locally.`}</div>
                    <div className="flex flex-wrap gap-2">
                      <a
                        className="inline-flex items-center gap-1 underline underline-offset-4"
                        href={VOICE_MODEL_METADATA.en.licenseUrl}
                        rel="noreferrer"
                        target="_blank"
                      >
                        {VOICE_MODEL_METADATA.en.licenseName}
                        <ExternalLinkIcon className="size-3" />
                      </a>
                      <a
                        className="inline-flex items-center gap-1 underline underline-offset-4"
                        href={VOICE_MODEL_METADATA.ml.licenseUrl}
                        rel="noreferrer"
                        target="_blank"
                      >
                        {VOICE_MODEL_METADATA.ml.licenseName}
                        <ExternalLinkIcon className="size-3" />
                      </a>
                    </div>
                  </div>
                }
              >
                {t`Models`}
              </SettingsGroupLabel>
              <div className={cn('grid gap-0', SETTINGS_COLUMN)}>
                {(['en', 'ml'] as const).map((modelId: VoiceModelId) => {
                  const state = models[modelId];
                  const isCancelling = cancellingModels[modelId];
                  const actionError = modelActionErrors[modelId];
                  const meta = VOICE_MODEL_METADATA[modelId];
                  const title = modelId === 'en' ? t`English` : t`Multilingual`;
                  const isActive = settings.model === modelId;
                  const busy =
                    state.phase === 'downloading' ||
                    state.phase === 'checking' ||
                    state.phase === 'unpacking';
                  const failed = state.phase === 'failed';
                  const totalBytes = state.total_bytes > 0 ? state.total_bytes : meta.downloadBytes;
                  const percent =
                    totalBytes > 0
                      ? Math.min(100, Math.round((state.bytes_downloaded / totalBytes) * 100))
                      : 0;
                  const hasPartialResume =
                    failed &&
                    state.bytes_downloaded > 0 &&
                    state.error_code !== 'insufficient_space';
                  const showBar = busy || hasPartialResume;
                  const downloadSize = formatVoiceBytes(meta.downloadBytes);
                  const unpackedSize = `${meta.unpackedMb} MB`;
                  const downloadedText = formatVoiceBytes(state.bytes_downloaded);
                  const totalText = formatVoiceBytes(totalBytes);
                  const etaText =
                    state.phase === 'downloading'
                      ? formatVoiceEta(state.bytes_downloaded, totalBytes, state.bytes_per_second)
                      : null;
                  const leftStatus =
                    state.phase === 'checking'
                      ? t`Checking the download`
                      : state.phase === 'unpacking'
                        ? t`Unpacking`
                        : failed
                          ? formatModelError(state)
                          : t`${downloadedText} of ${totalText}`;
                  const rightStatus =
                    state.phase === 'downloading'
                      ? etaText
                      : hasPartialResume && percent > 0 && percent < 100
                        ? t`Continues from ${percent}%`
                        : null;

                  return (
                    <div
                      key={modelId}
                      className="grid gap-1.5 border-b border-border/70 py-2.5"
                      data-voice-model={modelId}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="grid min-w-0 flex-1 gap-0.5">
                          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                            <span className="text-ui font-normal text-foreground">{title}</span>
                            {modelId === 'en' ? (
                              <span className="text-meta text-muted-foreground">
                                {t`Recommended`}
                              </span>
                            ) : null}
                          </div>
                          {!showBar ? (
                            <span className="text-label text-muted-foreground tabular-nums">
                              {state.phase === 'ready'
                                ? modelId === 'en'
                                  ? t`On disk, ${unpackedSize}`
                                  : t`32 languages and regions, ${unpackedSize} on disk`
                                : modelId === 'en'
                                  ? downloadSize
                                  : t`32 languages and regions, ${downloadSize}`}
                            </span>
                          ) : null}
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          {state.phase === 'ready' ? (
                            <>
                              {isActive ? (
                                <span className="inline-flex items-center gap-1.5 text-meta text-muted-foreground">
                                  <CheckIcon aria-hidden="true" className="size-3.5 text-primary" />
                                  <span>{t`In use`}</span>
                                </span>
                              ) : (
                                <Button
                                  onClick={() => updateSettings({ model: modelId })}
                                  size="sm"
                                  type="button"
                                  variant="outline"
                                >
                                  {t`Use`}
                                </Button>
                              )}
                              <IconButton
                                icon={<DeleteIcon className="size-3.5" />}
                                label={
                                  modelId === 'en'
                                    ? t`Remove English`
                                    : t`Remove Multilingual`
                                }
                                onClick={() => void removeModel(modelId)}
                                size="sm"
                              />
                            </>
                          ) : busy ? (
                            <>
                              <span className="text-[14px] font-medium text-foreground tabular-nums">
                                {percent}%
                              </span>
                              <IconButton
                                disabled={isCancelling}
                                icon={
                                  isCancelling ? (
                                    <Loader2Icon className="size-3.5 animate-spin" />
                                  ) : (
                                    <CloseIcon className="size-3.5" />
                                  )
                                }
                                label={isCancelling ? t`Cancelling…` : t`Cancel download`}
                                onClick={() => void cancelModelDownload(modelId)}
                                size="sm"
                              />
                            </>
                          ) : (
                            <Button
                              onClick={() => {
                                updateSettings({ model: modelId });
                                void downloadModel(modelId);
                              }}
                              size="sm"
                              type="button"
                              variant={failed ? 'outline' : 'outline'}
                            >
                              {failed ? t`Retry` : t`Download`}
                            </Button>
                          )}
                        </div>
                      </div>

                      {showBar ? (
                        <div className="grid gap-1">
                          <div
                            aria-label={title}
                            aria-valuemax={100}
                            aria-valuemin={0}
                            aria-valuenow={percent}
                            className="h-1 w-full overflow-hidden rounded-full bg-border"
                            role="progressbar"
                          >
                            <div
                              className="h-full rounded-full bg-primary transition-[width] duration-150"
                              style={{ width: `${percent}%` }}
                            />
                          </div>
                          <div className="flex items-center justify-between gap-2 text-label tabular-nums">
                            <span
                              className={failed ? 'text-destructive' : 'text-muted-foreground'}
                              role={failed ? 'alert' : undefined}
                            >
                              {leftStatus}
                            </span>
                            {rightStatus ? (
                              <span className="shrink-0 text-muted-foreground">{rightStatus}</span>
                            ) : null}
                          </div>
                        </div>
                      ) : failed ? (
                        <div className="text-label text-destructive" role="alert">
                          {formatModelError(state)}
                        </div>
                      ) : null}

                      {actionError ? (
                        <div className="text-micro text-destructive" role="alert">
                          {formatModelActionError(actionError)}
                        </div>
                      ) : null}
                    </div>
                  );
                })}
              </div>

              {settings.model === 'ml' ? (
                <SettingsRow
                  description={t`Defaults to your interface language.`}
                  htmlFor="voice-language-select"
                  title={t`Language`}
                >
                  <Select
                    onValueChange={(value) => updateSettings({ language: value })}
                    value={resolvedLanguage}
                  >
                    <SelectTrigger className="w-full sm:w-56" id="voice-language-select">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {MULTILINGUAL_VOICE_LANGUAGES.map((entry) => (
                        <SelectItem key={entry.code} value={entry.code}>
                          {entry.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </SettingsRow>
              ) : null}
            </>
          ) : (
            <SettingsElevenLabsKeySection
              key={elevenLabsScopeKey}
              elevenLabsStatusError={elevenLabsStatusError}
              hasElevenLabsKey={hasElevenLabsKey}
              removeElevenLabsKey={removeElevenLabsKey}
              saveElevenLabsKey={saveElevenLabsKey}
            />
          )}

          <SettingsGroupLabel className={SETTINGS_COLUMN}>{t`Microphone`}</SettingsGroupLabel>
          <SettingsRow
            htmlFor="voice-device-select"
            note={
              preferredDeviceMissing
                ? t`${missingDeviceLabel} isn't plugged in — using System default`
                : undefined
            }
            title={t`Input`}
          >
            <Select
              onValueChange={(value) => {
                if (value === SYSTEM_DEFAULT_VALUE) {
                  updateSettings({ deviceId: null, deviceName: null });
                } else {
                  const match = devices.find((d) => d.id === value);
                  updateSettings({ deviceId: value, deviceName: match?.name ?? null });
                }
              }}
              value={selectedDeviceValue}
            >
              <SelectTrigger
                className="w-full min-w-[13rem] sm:w-56"
                id="voice-device-select"
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={SYSTEM_DEFAULT_VALUE}>{t`System default`}</SelectItem>
                {devices.map((device) => (
                  <SelectItem key={device.id} value={device.id}>
                    {device.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </SettingsRow>

          <SettingsRow
            error={
              testProblem ? (
                <span className="inline-flex flex-wrap items-center gap-2">
                  <span>{formatVoiceProblemMessage(testProblem)}</span>
                  {testProblem.code === 'mic_permission_denied' && desktop ? (
                    <button
                      className="underline underline-offset-4"
                      onClick={() => void openMicSettings()}
                      type="button"
                    >
                      {t`Open system settings`}
                    </button>
                  ) : null}
                </span>
              ) : undefined
            }
            inlineControl
            title={t`Test microphone`}
          >
            <div className="flex items-center gap-2.5">
              <VoiceLevelMeter active={testingMic} levels={testLevels} />
              <Button
                onClick={() => void handleToggleMicTest()}
                size="sm"
                type="button"
                variant="outline"
              >
                {testingMic ? t`Stop` : t`Test`}
              </Button>
            </div>
          </SettingsRow>

          <SettingsGroupLabel className={SETTINGS_COLUMN}>{t`Dictation`}</SettingsGroupLabel>
          <SettingsRow
            description={t`Press to start dictation anywhere a prompt box is visible.`}
            error={shortcutError}
            note={recordingShortcut ? t`Press your new shortcut, or Escape to cancel.` : undefined}
            title={t`Shortcut`}
          >
            <div className="flex flex-wrap items-center gap-1.5">
              {recordingShortcut ? (
                <span className="rounded border border-primary/60 bg-accent/40 px-2 py-1 text-micro font-medium text-foreground">
                  {t`Listening for keys…`}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1" aria-label={dictatePresentation?.aria}>
                  {(dictatePresentation?.labels[0] ?? []).map((cap, idx) => (
                    <kbd
                      key={`${cap}-${idx}`}
                      className="inline-flex min-w-6 items-center justify-center rounded border border-border bg-muted/60 px-1.5 py-0.5 font-mono text-micro text-foreground"
                    >
                      {cap}
                    </kbd>
                  ))}
                </span>
              )}
              <IconButton
                icon={<EditIcon className="size-3.5" />}
                label={recordingShortcut ? t`Cancel recording shortcut` : t`Change shortcut`}
                onClick={() => {
                  setShortcutError(null);
                  setRecordingShortcut((current) => !current);
                }}
                size="sm"
              />
              {dictateCustomized ? (
                <IconButton
                  icon={<RetryIcon className="size-3.5" />}
                  label={t`Reset shortcut to default`}
                  onClick={() => {
                    resetCustomShortcut('dictate');
                    setShortcutError(null);
                  }}
                  size="sm"
                />
              ) : null}
            </div>
          </SettingsRow>

          <SettingsRow
            description={t`Hold the shortcut to speak and release to finish; tap quickly to toggle hands-free.`}
            htmlFor="voice-push-to-talk"
            inlineControl
            note={t`Hold the shortcut to speak; release to finish`}
            title={t`Push to talk`}
          >
            <Switch
              checked={settings.pushToTalk}
              id="voice-push-to-talk"
              onCheckedChange={(checked) => updateSettings({ pushToTalk: checked })}
            />
          </SettingsRow>

          {mediaControlMode !== null ? (
            <SettingsRow
              description={
                mediaControlMode === 'mute'
                  ? t`Temporarily mutes system output while dictation is active and restores it when finished.`
                  : t`Pauses playing media while dictation is active and resumes it when finished.`
              }
              htmlFor="voice-pause-media"
              inlineControl
              title={
                mediaControlMode === 'mute'
                  ? t`Mute other sound while I speak`
                  : t`Pause media while I speak`
              }
            >
              <Switch
                checked={settings.pauseMedia}
                id="voice-pause-media"
                onCheckedChange={(checked) => updateSettings({ pauseMedia: checked })}
              />
            </SettingsRow>
          ) : null}

          <div className={cn('pt-3', SETTINGS_COLUMN)}>
            <button
              aria-expanded={advancedOpen}
              className="inline-flex items-center gap-1.5 text-meta font-medium text-muted-foreground hover:text-foreground"
              onClick={() => setAdvancedOpen((current) => !current)}
              type="button"
            >
              {advancedOpen ? (
                <ChevronDownIcon className="size-4" />
              ) : (
                <ChevronRightIcon className="size-4" />
              )}
              <span>{t`Advanced`}</span>
            </button>
          </div>

          {advancedOpen ? (
            <div className="grid grid-cols-1 gap-0 pt-1">
              <SettingsRow
                description={t`How long you must hold the shortcut before releasing it finishes dictation.`}
                htmlFor="voice-hold-ms"
                title={t`Hold time (ms)`}
              >
                <Input
                  className="h-8 w-28 tabular-nums"
                  id="voice-hold-ms"
                  max={2000}
                  min={50}
                  onChange={(event) => {
                    const value = Number(event.target.value);
                    if (Number.isFinite(value)) {
                      updateSettings({ holdMs: Math.max(50, Math.min(2000, Math.round(value))) });
                    }
                  }}
                  step={50}
                  type="number"
                  value={settings.holdMs}
                />
              </SettingsRow>

              {desktop ? (
                <>
                  <SettingsRow
                    description={t`Minutes to keep the local speech model in memory between dictations.`}
                    htmlFor="voice-keep-loaded"
                    title={t`Keep model loaded (minutes)`}
                  >
                    <Input
                      className="h-8 w-28 tabular-nums"
                      id="voice-keep-loaded"
                      max={120}
                      min={0}
                      onChange={(event) => {
                        const value = Number(event.target.value);
                        if (Number.isFinite(value)) {
                          updateSettings({
                            keepLoadedMinutes: Math.max(0, Math.min(120, Math.round(value))),
                          });
                        }
                      }}
                      step={1}
                      type="number"
                      value={settings.keepLoadedMinutes}
                    />
                  </SettingsRow>
                  <SettingsRow
                    description={t`CPU threads used by the local speech model.`}
                    htmlFor="voice-threads"
                    title={t`Threads`}
                  >
                    <Input
                      className="h-8 w-28 tabular-nums"
                      id="voice-threads"
                      max={16}
                      min={1}
                      onChange={(event) => {
                        const value = Number(event.target.value);
                        if (Number.isFinite(value)) {
                          updateSettings({ threads: Math.max(1, Math.min(16, Math.round(value))) });
                        }
                      }}
                      step={1}
                      type="number"
                      value={settings.threads}
                    />
                  </SettingsRow>
                </>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : (
        <div className="grid min-w-0 grid-cols-1 gap-0">
          <SettingsRow
            description={t`Automatically hints file names, tool names, and identifiers from the active conversation and workspace.`}
            htmlFor="voice-session-names"
            inlineControl
            title={t`Use names from the current conversation`}
          >
            <Switch
              checked={settings.sessionNames}
              id="voice-session-names"
              onCheckedChange={(checked) => updateSettings({ sessionNames: checked })}
            />
          </SettingsRow>

          <SettingsRow
            note={strengthNote(
              settings.strength,
              effectiveEngine === 'elevenlabs' && (hasCustomTerms || settings.sessionNames),
              vocabPrice,
            )}
            title={t`Strength`}
            wideControl
          >
            <SegmentedControl
              label={t`Vocabulary strength`}
              onValueChange={(next: VoiceStrength) => updateSettings({ strength: next })}
              options={[
                { value: 'off', label: t`Off` },
                { value: 'light', label: t`Light` },
                { value: 'normal', label: t`Normal` },
                { value: 'strong', label: t`Strong` },
              ]}
              radiogroup
              value={settings.strength}
            />
          </SettingsRow>

          <SettingsGroupLabel className={SETTINGS_COLUMN}>{t`Your terms`}</SettingsGroupLabel>
          <div className={cn('grid gap-2.5 pb-3', SETTINGS_COLUMN)}>
            <form
              className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_auto] sm:items-center"
              onSubmit={handleAddTerm}
            >
              <Input
                aria-label={t`Term`}
                className="h-[30px]"
                onChange={(event) => setNewTerm(event.target.value)}
                placeholder={t`Term, as it is written`}
                value={newTerm}
              />
              <Input
                aria-label={t`Sounds like`}
                className="h-[30px]"
                onChange={(event) => setNewSounds(event.target.value)}
                placeholder={t`Sounds like (optional)`}
                value={newSounds}
              />
              <Button disabled={!newTerm.trim()} size="sm" type="submit">
                {t`Add`}
              </Button>
            </form>

            {settings.terms.length === 0 ? (
              <div className="border-t border-border/70 py-3 text-meta text-muted-foreground">
                {t`No terms yet.`}
              </div>
            ) : (
              <div className="grid">
                <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_28px] items-center gap-2 border-b border-border/70 py-1.5 text-label text-muted-foreground">
                  <span>
                    {plural(settings.terms.length, {
                      one: '# term',
                      other: '# terms',
                    })}
                  </span>
                  <span>{t`Sounds like`}</span>
                  <span />
                </div>
                {settings.terms.map((item: VoiceTerm) => (
                  <VoiceTermRow
                    key={`${item.id}:${item.sounds.join(',')}`}
                    item={item}
                    onRemove={() => removeTerm(item.id)}
                    onUpdate={(sounds) => updateTerm(item.id, { sounds })}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function SettingsElevenLabsKeySection({
  hasElevenLabsKey,
  elevenLabsStatusError,
  saveElevenLabsKey,
  removeElevenLabsKey,
}: {
  hasElevenLabsKey: boolean;
  elevenLabsStatusError: 'vault_locked' | null;
  saveElevenLabsKey: (apiKey: string) => Promise<VoiceElevenLabsSaveResult>;
  removeElevenLabsKey: () => Promise<VoiceElevenLabsRemoveResult>;
}) {
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [savingKey, setSavingKey] = useState(false);
  const [removingKey, setRemovingKey] = useState(false);
  const [keyStatusError, setKeyStatusError] = useState<{
    message: string;
    showAccountLink: boolean;
  } | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleSaveKey = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = apiKeyInput.trim();
    if (!trimmed || savingKey) return;
    setSavingKey(true);
    setKeyStatusError(null);
    const result = await saveElevenLabsKey(trimmed);
    if (!mountedRef.current) return;
    setSavingKey(false);
    if (result.ok) {
      setApiKeyInput('');
      return;
    }
    setKeyStatusError({
      message: formatElevenLabsSaveError(result),
      showAccountLink: result.code === 'quota_exceeded',
    });
  };

  const handleRemoveKey = async () => {
    if (removingKey) return;
    setRemovingKey(true);
    setKeyStatusError(null);
    const result = await removeElevenLabsKey();
    if (!mountedRef.current) return;
    setRemovingKey(false);
    if (!result.ok) {
      setKeyStatusError({
        message: formatElevenLabsRemoveError(result),
        showAccountLink: false,
      });
    }
  };

  return (
    <>
      <SettingsGroupLabel className={SETTINGS_COLUMN}>{t`ElevenLabs`}</SettingsGroupLabel>
      <SettingsRow
        description={t`Stored encrypted on this machine and verified before saving. Never shown again after saving.`}
        error={
          keyStatusError ? (
            <span className="inline-flex flex-wrap items-center gap-2">
              <span>{keyStatusError.message}</span>
              {keyStatusError.showAccountLink ? (
                <a
                  className="inline-flex items-center gap-1 underline underline-offset-4"
                  href={ELEVENLABS_ACCOUNT_URL}
                  rel="noreferrer"
                  target="_blank"
                >
                  {t`ElevenLabs account`}
                  <ExternalLinkIcon className="size-3" />
                </a>
              ) : null}
            </span>
          ) : elevenLabsStatusError === 'vault_locked' ? (
            formatElevenLabsSaveError({ ok: false, code: 'vault_locked' })
          ) : undefined
        }
        htmlFor={hasElevenLabsKey ? undefined : 'voice-settings-el-key'}
        note={
          hasElevenLabsKey ? (
            t`Saved securely and never shown again.`
          ) : (
            <span>
              {t`Saved securely and never shown again.`}{' '}
              <a
                className="text-primary underline-offset-4 hover:underline"
                href={ELEVENLABS_API_KEYS_URL}
                rel="noreferrer"
                target="_blank"
              >
                {t`Get a key`}
              </a>
            </span>
          )
        }
        title={t`API key`}
      >
        {hasElevenLabsKey ? (
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 text-meta text-muted-foreground">
              <CheckIcon aria-hidden="true" className="size-3.5 text-primary" />
              <span>{t`Saved`}</span>
            </span>
            <Button
              disabled={removingKey}
              onClick={() => void handleRemoveKey()}
              size="sm"
              type="button"
              variant="ghost"
            >
              {t`Remove key`}
            </Button>
          </div>
        ) : (
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(event) => void handleSaveKey(event)}
          >
            <Input
              autoComplete="off"
              className="h-[30px] min-w-[12rem] flex-1"
              disabled={savingKey}
              id="voice-settings-el-key"
              onChange={(event) => {
                setApiKeyInput(event.target.value);
                setKeyStatusError(null);
              }}
              placeholder={t`Paste your key`}
              spellCheck={false}
              type="password"
              value={apiKeyInput}
            />
            <Button disabled={!apiKeyInput.trim() || savingKey} size="sm" type="submit">
              {savingKey ? t`Checking` : t`Save key`}
            </Button>
          </form>
        )}
      </SettingsRow>
    </>
  );
}

function VoiceTermRow({
  item,
  onUpdate,
  onRemove,
}: {
  item: VoiceTerm;
  onUpdate: (sounds: string[]) => void;
  onRemove: () => void;
}) {
  const [soundsDraft, setSoundsDraft] = useState(item.sounds.join(', '));

  const commitSounds = () => {
    const parsed = soundsDraft
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean);
    onUpdate(parsed);
  };

  return (
    <div
      className="grid min-h-10 grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)_28px] items-center gap-2 border-b border-border/70 py-1"
      data-voice-term={item.term}
    >
      <span className="min-w-0 truncate text-ui text-foreground">{item.term}</span>
      <Input
        aria-label={t`Sounds like for ${item.term}`}
        className="h-7 border-transparent bg-transparent px-1.5 text-meta shadow-none hover:border-border/70 focus-visible:border-ring focus-visible:bg-background"
        onBlur={commitSounds}
        onChange={(event) => setSoundsDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commitSounds();
            event.currentTarget.blur();
          }
        }}
        placeholder={t`As it is written`}
        value={soundsDraft}
      />
      <IconButton
        icon={<DeleteIcon className="size-3.5" />}
        label={t`Remove ${item.term}`}
        onClick={onRemove}
        size="sm"
      />
    </div>
  );
}
