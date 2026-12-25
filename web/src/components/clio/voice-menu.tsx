import { useState } from 'react';
import { t } from '@lingui/core/macro';
import { ExternalLinkIcon, Loader2Icon } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Popover, PopoverAnchor, PopoverContent } from '@/components/ui/popover';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Label } from '@/components/ui/label';
import { SegmentedControl } from './primitives/segmented-control';
import { useVoiceSettings } from '@/providers/voice-settings-provider';
import {
  ELEVENLABS_ACCOUNT_URL,
  ELEVENLABS_API_KEYS_URL,
  ELEVENLABS_BASE_HOURLY_LABEL,
  ELEVENLABS_WITH_VOCABULARY_HOURLY_LABEL,
} from '@/lib/voice/pricing';
import { VOICE_MODEL_METADATA, type VoiceEngineKind } from '@/lib/voice/types';
import type { VoiceModelId } from '@/tauri/voice';
import {
  formatElevenLabsSaveError,
  formatMicPermissionGuidance,
  formatModelActionError,
  formatModelError,
  formatVoiceBytes,
  formatVoiceSpeed,
} from './voice-copy';

export type VoiceMenuReason = 'setup' | 'mic_blocked' | 'bad_key';

export function VoiceMenu({
  open,
  reason = 'setup',
  onOpenChange,
  onStartDictation,
  onOpenVoiceSettings,
  children,
}: {
  open: boolean;
  reason?: VoiceMenuReason;
  onOpenChange: (open: boolean) => void;
  onStartDictation: () => void;
  onOpenVoiceSettings: () => void;
  children: React.ReactNode;
}) {
  const {
    desktop,
    settings,
    effectiveEngine,
    models,
    cancellingModels,
    modelActionErrors,
    platform,
    hasElevenLabsKey,
    updateSettings,
    downloadModel,
    cancelModelDownload,
    saveElevenLabsKey,
    openMicSettings,
  } = useVoiceSettings();

  const [tabOverride, setTabOverride] = useState<VoiceEngineKind | null>(null);
  const [selectedModelOverride, setSelectedModelOverride] = useState<VoiceModelId | null>(null);
  const [apiKey, setApiKey] = useState('');
  const [savingKey, setSavingKey] = useState(false);
  const [submitKeyError, setSubmitKeyError] = useState<{
    message: string;
    showAccountLink: boolean;
  } | null>(null);
  const [startedDownloadModel, setStartedDownloadModel] = useState<VoiceModelId | null>(null);

  const tab: VoiceEngineKind = !desktop
    ? 'elevenlabs'
    : (tabOverride ?? (reason === 'bad_key' ? 'elevenlabs' : effectiveEngine));
  const selectedModel: VoiceModelId = selectedModelOverride ?? settings.model;
  const keyError =
    submitKeyError ??
    (reason === 'bad_key'
      ? {
          message: t`ElevenLabs didn't accept this key.`,
          showAccountLink: false,
        }
      : null);

  const modelState = models[selectedModel];
  const isCancellingModel = cancellingModels[selectedModel];
  const modelActionError = modelActionErrors[selectedModel];
  const isDownloading =
    modelState.phase === 'downloading' ||
    modelState.phase === 'checking' ||
    modelState.phase === 'unpacking';
  const downloadedWhileOpen =
    startedDownloadModel === selectedModel && modelState.phase === 'ready';

  const hasCustomVocab = settings.strength !== 'off' && settings.terms.length > 0;
  const basePrice = ELEVENLABS_BASE_HOURLY_LABEL;
  const vocabPrice = ELEVENLABS_WITH_VOCABULARY_HOURLY_LABEL;

  const handleOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      setTabOverride(null);
      setSelectedModelOverride(null);
      setSubmitKeyError(null);
      setStartedDownloadModel(null);
    }
    onOpenChange(nextOpen);
  };

  const handleEngineSwitch = (next: VoiceEngineKind) => {
    setTabOverride(next);
    if (desktop) {
      updateSettings({ engine: next });
    }
  };

  const handleStartDownload = () => {
    setStartedDownloadModel(selectedModel);
    updateSettings({ engine: 'local', model: selectedModel });
    void downloadModel(selectedModel);
  };

  const handleSaveKey = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = apiKey.trim();
    if (!trimmed || savingKey) return;
    setSavingKey(true);
    setSubmitKeyError(null);
    const result = await saveElevenLabsKey(trimmed);
    setSavingKey(false);
    if (result.ok) {
      setApiKey('');
      if (desktop) updateSettings({ engine: 'elevenlabs' });
      handleOpenChange(false);
      onStartDictation();
      return;
    }
    setSubmitKeyError({
      message: formatElevenLabsSaveError(result),
      showAccountLink: result.code === 'quota_exceeded',
    });
  };

  const percent =
    modelState.total_bytes > 0
      ? Math.min(100, Math.round((modelState.bytes_downloaded / modelState.total_bytes) * 100))
      : 0;
  const speedText = formatVoiceSpeed(modelState.bytes_per_second);

  return (
    <Popover onOpenChange={handleOpenChange} open={open}>
      <PopoverAnchor asChild>
        <span className="inline-flex">{children}</span>
      </PopoverAnchor>
      <PopoverContent
        align="end"
        className="w-[min(320px,calc(100vw-2rem))] p-3.5 text-ui"
        data-slot="voice-menu"
        side="top"
        sideOffset={8}
      >
        {reason === 'mic_blocked' ? (
          <div className="grid gap-3">
            <div className="grid gap-1">
              <div className="font-medium text-foreground">{t`Microphone access is off`}</div>
              <p className="text-meta leading-relaxed text-muted-foreground">
                {formatMicPermissionGuidance(platform)}
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {desktop ? (
                <Button
                  onClick={() => void openMicSettings()}
                  size="sm"
                  type="button"
                  variant="outline"
                >
                  {t`Open Settings`}
                </Button>
              ) : null}
              <Button
                onClick={() => {
                  onOpenChange(false);
                  onStartDictation();
                }}
                size="sm"
                type="button"
              >
                {t`Try again`}
              </Button>
            </div>
          </div>
        ) : (
          <div className="grid gap-3">
            {desktop ? (
              <SegmentedControl
                fill
                label={t`Speech recognition engine`}
                onValueChange={handleEngineSwitch}
                options={[
                  { value: 'local', label: t`On this computer` },
                  { value: 'elevenlabs', label: t`ElevenLabs` },
                ]}
                radiogroup
                value={tab}
              />
            ) : (
              <div className="font-medium text-foreground">{t`Dictate with ElevenLabs`}</div>
            )}

            {tab === 'local' && desktop ? (
              isDownloading ? (
                <div className="grid gap-2.5">
                  <div className="flex items-center justify-between gap-2 text-meta">
                    <span className="font-medium text-foreground">
                      {modelState.phase === 'checking'
                        ? t`Checking download`
                        : modelState.phase === 'unpacking'
                          ? t`Unpacking model`
                          : selectedModel === 'en'
                            ? t`Downloading English`
                            : t`Downloading Multilingual`}
                    </span>
                    <span className="tabular-nums text-muted-foreground">{percent}%</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-primary transition-[width] duration-150"
                      style={{ width: `${percent}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between gap-2 text-micro text-muted-foreground tabular-nums">
                    <span>
                      {formatVoiceBytes(modelState.bytes_downloaded)} /{' '}
                      {formatVoiceBytes(modelState.total_bytes)}
                      {speedText ? `, ${speedText}` : ''}
                    </span>
                    <span>{t`You can keep typing`}</span>
                  </div>
                  {modelActionError ? (
                    <div className="text-micro text-destructive" role="alert">
                      {formatModelActionError(modelActionError)}
                    </div>
                  ) : null}
                  <div className="flex items-center justify-end">
                    <Button
                      disabled={isCancellingModel}
                      onClick={() => void cancelModelDownload(selectedModel)}
                      size="sm"
                      type="button"
                      variant="outline"
                    >
                      {isCancellingModel ? t`Cancelling…` : t`Cancel`}
                    </Button>
                  </div>
                </div>
              ) : modelState.phase === 'failed' ? (
                <div className="grid gap-2.5">
                  <div className="rounded-md bg-destructive/10 px-2.5 py-2 text-meta text-destructive">
                    {formatModelError(modelState)}
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <Button
                      onClick={handleStartDownload}
                      size="sm"
                      type="button"
                    >
                      {t`Try again`}
                    </Button>
                  </div>
                </div>
              ) : downloadedWhileOpen || modelState.phase === 'ready' ? (
                <div className="grid gap-2.5">
                  <div className="text-meta text-foreground">{t`Ready to dictate`}</div>
                  <div className="flex items-center justify-end gap-2">
                    <Button
                      onClick={() => {
                        updateSettings({ engine: 'local', model: selectedModel });
                        onOpenChange(false);
                        onStartDictation();
                      }}
                      size="sm"
                      type="button"
                    >
                      {t`Start`}
                    </Button>
                  </div>
                </div>
              ) : (
                <div className="grid gap-3">
                  <p className="text-meta leading-relaxed text-muted-foreground">
                    {t`Voice stays on this computer. Download a speech model once to dictate offline.`}
                  </p>
                  <RadioGroup
                    className="grid gap-2"
                    onValueChange={(value) => setSelectedModelOverride(value === 'ml' ? 'ml' : 'en')}
                    value={selectedModel}
                  >
                    <Label
                      className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border/80 px-2.5 py-2 has-[[data-state=checked]]:border-primary/60 has-[[data-state=checked]]:bg-accent/40"
                      htmlFor="voice-menu-model-en"
                    >
                      <RadioGroupItem className="mt-0.5" id="voice-menu-model-en" value="en" />
                      <span className="grid min-w-0 flex-1 gap-0.5">
                        <span className="flex items-center justify-between gap-2 text-ui font-medium text-foreground">
                          <span>{t`English`}</span>
                          <span className="text-micro font-normal text-muted-foreground tabular-nums">
                            {formatVoiceBytes(VOICE_MODEL_METADATA.en.downloadBytes)}
                          </span>
                        </span>
                        <span className="text-micro font-normal text-muted-foreground">
                          {t`Fast, offline English transcription`}
                        </span>
                      </span>
                    </Label>
                    <Label
                      className="flex cursor-pointer items-start gap-2.5 rounded-md border border-border/80 px-2.5 py-2 has-[[data-state=checked]]:border-primary/60 has-[[data-state=checked]]:bg-accent/40"
                      htmlFor="voice-menu-model-ml"
                    >
                      <RadioGroupItem className="mt-0.5" id="voice-menu-model-ml" value="ml" />
                      <span className="grid min-w-0 flex-1 gap-0.5">
                        <span className="flex items-center justify-between gap-2 text-ui font-medium text-foreground">
                          <span>{t`Multilingual`}</span>
                          <span className="text-micro font-normal text-muted-foreground tabular-nums">
                            {formatVoiceBytes(VOICE_MODEL_METADATA.ml.downloadBytes)}
                          </span>
                        </span>
                        <span className="text-micro font-normal text-muted-foreground">
                          {t`32 languages, offline`}
                        </span>
                      </span>
                    </Label>
                  </RadioGroup>
                  <div className="flex items-center justify-between gap-2">
                    <button
                      className="text-micro text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                      onClick={() => {
                        onOpenChange(false);
                        onOpenVoiceSettings();
                      }}
                      type="button"
                    >
                      {t`Voice settings`}
                    </button>
                    <Button onClick={handleStartDownload} size="sm" type="button">
                      {t`Download`}
                    </Button>
                  </div>
                </div>
              )
            ) : (
              <form className="grid gap-3" onSubmit={(event) => void handleSaveKey(event)}>
                <p className="text-meta leading-relaxed text-muted-foreground">
                  {hasCustomVocab
                    ? t`Audio streams directly to ElevenLabs (${basePrice} / hr, ${vocabPrice} / hr with your vocabulary).`
                    : t`Audio streams directly to ElevenLabs (${basePrice} / hr).`}
                </p>
                {keyError ? (
                  <div
                    className="grid gap-1.5 rounded-md bg-destructive/10 px-2.5 py-2 text-meta text-destructive"
                    role="alert"
                  >
                    <span>{keyError.message}</span>
                    {keyError.showAccountLink ? (
                      <a
                        className="inline-flex items-center gap-1 text-micro font-medium underline underline-offset-4"
                        href={ELEVENLABS_ACCOUNT_URL}
                        rel="noreferrer"
                        target="_blank"
                      >
                        {t`Check ElevenLabs account`}
                        <ExternalLinkIcon className="size-3" />
                      </a>
                    ) : null}
                  </div>
                ) : null}
                {hasElevenLabsKey && reason !== 'bad_key' ? (
                  <div className="flex items-center justify-between gap-2">
                    <button
                      className="text-micro text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                      onClick={() => {
                        onOpenChange(false);
                        onOpenVoiceSettings();
                      }}
                      type="button"
                    >
                      {t`Voice settings`}
                    </button>
                    <Button
                      onClick={() => {
                        if (desktop) updateSettings({ engine: 'elevenlabs' });
                        onOpenChange(false);
                        onStartDictation();
                      }}
                      size="sm"
                      type="button"
                    >
                      {t`Start`}
                    </Button>
                  </div>
                ) : (
                  <>
                    <div className="grid gap-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <Label className="text-meta" htmlFor="voice-menu-el-key">
                          {t`ElevenLabs API key`}
                        </Label>
                        <a
                          className="inline-flex items-center gap-1 text-micro text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                          href={ELEVENLABS_API_KEYS_URL}
                          rel="noreferrer"
                          target="_blank"
                        >
                          {t`Get a key`}
                          <ExternalLinkIcon className="size-3" />
                        </a>
                      </div>
                      <Input
                        autoComplete="off"
                        autoFocus
                        disabled={savingKey}
                        id="voice-menu-el-key"
                        onChange={(event) => setApiKey(event.target.value)}
                        placeholder={t`sk_...`}
                        spellCheck={false}
                        type="password"
                        value={apiKey}
                      />
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <button
                        className="text-micro text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                        onClick={() => {
                          onOpenChange(false);
                          onOpenVoiceSettings();
                        }}
                        type="button"
                      >
                        {t`Voice settings`}
                      </button>
                      <Button disabled={!apiKey.trim() || savingKey} size="sm" type="submit">
                        {savingKey ? <Loader2Icon className="mr-1.5 size-3.5 animate-spin" /> : null}
                        {t`Save and start`}
                      </Button>
                    </div>
                  </>
                )}
              </form>
            )}
          </div>
        )}
      </PopoverContent>
    </Popover>
  );
}
