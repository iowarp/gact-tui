import { useCallback, useEffect, useRef, useState } from 'react';
import { t } from '@lingui/core/macro';
import { ChevronDownIcon, ChevronRightIcon, ExternalLinkIcon, Loader2Icon } from 'lucide-react';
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
import { AddIcon, DeleteIcon, EditIcon, RetryIcon } from '@/lib/icon-vocabulary';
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
import type { VoiceModelId, VoiceProblem } from '@/tauri/voice';
import { InfoTip } from './info-tip';
import { IconButton } from './primitives/icon-button';
import { SegmentedControl } from './primitives/segmented-control';
import { SettingsRow } from './settings-row';
import { SettingsSectionHeading } from './settings-section-heading';
import {
  formatElevenLabsRemoveError,
  formatElevenLabsSaveError,
  formatModelActionError,
  formatModelError,
  formatVoiceBytes,
  formatVoiceProblemMessage,
  formatVoiceSpeed,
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

  // ElevenLabs key form state
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [savingKey, setSavingKey] = useState(false);
  const [removingKey, setRemovingKey] = useState(false);
  const [keyStatusError, setKeyStatusError] = useState<{
    message: string;
    showAccountLink: boolean;
  } | null>(null);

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

  const handleSaveKey = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = apiKeyInput.trim();
    if (!trimmed || savingKey) return;
    setSavingKey(true);
    setKeyStatusError(null);
    const result = await saveElevenLabsKey(trimmed);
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
    setRemovingKey(false);
    if (!result.ok) {
      setKeyStatusError({
        message: formatElevenLabsRemoveError(result),
        showAccountLink: false,
      });
    }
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
            title={t`Transcribe`}
            wideControl
          >
            {desktop ? (
              <SegmentedControl
                label={t`Transcribe`}
                onValueChange={(next: VoiceEngineKind) => updateSettings({ engine: next })}
                options={[
                  { value: 'local', label: t`On this computer` },
                  { value: 'elevenlabs', label: t`ElevenLabs` },
                ]}
                radiogroup
                value={effectiveEngine}
              />
            ) : (
              <span className="text-ui text-muted-foreground">{t`ElevenLabs`}</span>
            )}
          </SettingsRow>

          {desktop && effectiveEngine === 'local' ? (
            <>
              <div className={cn('grid gap-2 border-b border-border/70 py-3', SETTINGS_COLUMN)}>
                <div className="flex items-center gap-1.5">
                  <h2 className="text-ui font-normal text-foreground">{t`Models`}</h2>
                  <InfoTip label={t`Model licenses`}>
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
                  </InfoTip>
                </div>
                <div className="grid gap-2">
                  {(['en', 'ml'] as const).map((modelId: VoiceModelId) => {
                    const state = models[modelId];
                    const isCancelling = cancellingModels[modelId];
                    const actionError = modelActionErrors[modelId];
                    const meta = VOICE_MODEL_METADATA[modelId];
                    const isActive = settings.model === modelId;
                    const busy =
                      state.phase === 'downloading' ||
                      state.phase === 'checking' ||
                      state.phase === 'unpacking';
                    const percent =
                      state.total_bytes > 0
                        ? Math.min(100, Math.round((state.bytes_downloaded / state.total_bytes) * 100))
                        : 0;
                    const speed = formatVoiceSpeed(state.bytes_per_second);
                    const downloadSize = formatVoiceBytes(meta.downloadBytes);
                    const unpackedSize = `${meta.unpackedMb} MB`;

                    return (
                      <div
                        key={modelId}
                        className={cn(
                          'grid gap-2 rounded-lg border px-3 py-2.5',
                          isActive && state.phase === 'ready'
                            ? 'border-primary/60 bg-accent/30'
                            : 'border-border/80 bg-card/40',
                        )}
                        data-voice-model={modelId}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="grid min-w-0 gap-0.5">
                            <div className="flex items-center gap-2">
                              <span className="text-ui font-medium text-foreground">
                                {modelId === 'en' ? t`English` : t`Multilingual`}
                              </span>
                              <span className="text-micro text-muted-foreground tabular-nums">
                                {t`${downloadSize} download, ${unpackedSize} on disk`}
                              </span>
                            </div>
                            <span className="text-micro text-muted-foreground">
                              {modelId === 'en'
                                ? t`Fast offline English transcription`
                                : t`32 languages offline`}
                            </span>
                          </div>

                          <div className="flex items-center gap-2">
                            {state.phase === 'ready' ? (
                              <>
                                {isActive ? (
                                  <span className="text-micro font-medium text-primary">
                                    {t`Selected`}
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
                                <Button
                                  onClick={() => void removeModel(modelId)}
                                  size="sm"
                                  type="button"
                                  variant="ghost"
                                >
                                  {t`Remove`}
                                </Button>
                              </>
                            ) : busy ? (
                              <Button
                                disabled={isCancelling}
                                onClick={() => void cancelModelDownload(modelId)}
                                size="sm"
                                type="button"
                                variant="outline"
                              >
                                {isCancelling ? t`Cancelling…` : t`Cancel`}
                              </Button>
                            ) : (
                              <Button
                                onClick={() => {
                                  updateSettings({ model: modelId });
                                  void downloadModel(modelId);
                                }}
                                size="sm"
                                type="button"
                                variant={state.phase === 'failed' ? 'outline' : 'default'}
                              >
                                {state.phase === 'failed' ? t`Try again` : t`Download`}
                              </Button>
                            )}
                          </div>
                        </div>

                        {busy ? (
                          <div className="grid gap-1">
                            <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                              <div
                                className="h-full rounded-full bg-primary transition-[width] duration-150"
                                style={{ width: `${percent}%` }}
                              />
                            </div>
                            <div className="flex items-center justify-between text-micro text-muted-foreground tabular-nums">
                              <span>
                                {state.phase === 'checking'
                                  ? t`Checking download`
                                  : state.phase === 'unpacking'
                                    ? t`Unpacking model`
                                    : `${formatVoiceBytes(state.bytes_downloaded)} / ${formatVoiceBytes(state.total_bytes)}${speed ? `, ${speed}` : ''}`}
                              </span>
                              <span>{percent}%</span>
                            </div>
                          </div>
                        ) : null}

                        {state.phase === 'failed' ? (
                          <div className="text-micro text-destructive" role="alert">
                            {formatModelError(state)}
                          </div>
                        ) : actionError ? (
                          <div className="text-micro text-destructive" role="alert">
                            {formatModelActionError(actionError)}
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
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
                        {t`Check ElevenLabs account`}
                        <ExternalLinkIcon className="size-3" />
                      </a>
                    ) : null}
                  </span>
                ) : elevenLabsStatusError === 'vault_locked' ? (
                  formatElevenLabsSaveError({ ok: false, code: 'vault_locked' })
                ) : undefined
              }
              htmlFor="voice-settings-el-key"
              note={
                <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span>
                    {elevenLabsStatusError
                      ? null
                      : (
                        <>
                          {hasElevenLabsKey ? t`Key saved.` : t`No key saved.`}
                          {' '}
                        </>
                      )}
                    {hasCustomTerms && settings.strength !== 'off'
                      ? t`${basePrice} / hr (${vocabPrice} / hr with your vocabulary).`
                      : t`${basePrice} / hr.`}
                  </span>
                  <a
                    className="inline-flex items-center gap-1 underline underline-offset-4 hover:text-foreground"
                    href={ELEVENLABS_API_KEYS_URL}
                    rel="noreferrer"
                    target="_blank"
                  >
                    {t`Get a key`}
                    <ExternalLinkIcon className="size-3" />
                  </a>
                </span>
              }
              title={t`ElevenLabs API key`}
            >
              <form
                className="flex flex-wrap items-center gap-2"
                onSubmit={(event) => void handleSaveKey(event)}
              >
                <Input
                  autoComplete="off"
                  className="h-8 min-w-[12rem] flex-1"
                  disabled={savingKey}
                  id="voice-settings-el-key"
                  onChange={(event) => setApiKeyInput(event.target.value)}
                  placeholder={hasElevenLabsKey ? t`Replace saved key` : t`sk_...`}
                  spellCheck={false}
                  type="password"
                  value={apiKeyInput}
                />
                <Button disabled={!apiKeyInput.trim() || savingKey} size="sm" type="submit">
                  {savingKey ? <Loader2Icon className="mr-1.5 size-3.5 animate-spin" /> : null}
                  {t`Save`}
                </Button>
                {hasElevenLabsKey ? (
                  <Button
                    disabled={removingKey}
                    onClick={() => void handleRemoveKey()}
                    size="sm"
                    type="button"
                    variant="outline"
                  >
                    {t`Remove`}
                  </Button>
                ) : null}
              </form>
            </SettingsRow>
          )}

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
                      {t`Open Settings`}
                    </button>
                  ) : null}
                </span>
              ) : undefined
            }
            htmlFor="voice-device-select"
            note={
              preferredDeviceMissing
                ? t`${missingDeviceLabel} isn't plugged in — using System default`
                : undefined
            }
            title={t`Input`}
          >
            <div className="flex flex-wrap items-center gap-2">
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
                  className="w-full min-w-[13rem] flex-1 sm:w-56 sm:flex-none"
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
              <Button
                onClick={() => void handleToggleMicTest()}
                size="sm"
                type="button"
                variant={testingMic ? 'secondary' : 'outline'}
              >
                {testingMic ? t`Stop test` : t`Test microphone`}
              </Button>
              {testingMic ? <VoiceLevelMeter active levels={testLevels} /> : null}
            </div>
          </SettingsRow>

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

          <div className={cn('grid gap-3 py-3', SETTINGS_COLUMN)}>
            <div className="grid gap-0.5">
              <h2 className="text-ui font-normal text-foreground">{t`Your terms`}</h2>
              <p className="text-micro text-muted-foreground">
                {t`Add names, acronyms, and how they are often misheard. You can also select text in any prompt box and choose Add to vocabulary.`}
              </p>
            </div>

            <form className="flex flex-wrap items-center gap-2" onSubmit={handleAddTerm}>
              <Input
                aria-label={t`Term`}
                className="h-8 min-w-[9rem] flex-1"
                onChange={(event) => setNewTerm(event.target.value)}
                placeholder={t`Term (e.g. CTE)`}
                value={newTerm}
              />
              <Input
                aria-label={t`Sounds like`}
                className="h-8 min-w-[11rem] flex-[1.4]"
                onChange={(event) => setNewSounds(event.target.value)}
                placeholder={t`Sounds like, comma-separated`}
                value={newSounds}
              />
              <Button disabled={!newTerm.trim()} size="sm" type="submit">
                <AddIcon className="mr-1 size-3.5" />
                {t`Add`}
              </Button>
            </form>

            {settings.terms.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border/80 px-3 py-4 text-center text-meta text-muted-foreground">
                {t`No custom terms yet.`}
              </div>
            ) : (
              <div className="grid divide-y divide-border/70 rounded-lg border border-border/80">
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
    <div className="flex flex-wrap items-center gap-2 px-3 py-2" data-voice-term={item.term}>
      <span className="min-w-[7rem] flex-1 text-ui font-medium text-foreground">{item.term}</span>
      <Input
        aria-label={t`Sounds like for ${item.term}`}
        className="h-7 min-w-[10rem] flex-[1.5] text-meta"
        onBlur={commitSounds}
        onChange={(event) => setSoundsDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            commitSounds();
            event.currentTarget.blur();
          }
        }}
        placeholder={t`Sounds like…`}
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
