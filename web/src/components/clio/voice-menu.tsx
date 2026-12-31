import { useEffect, useId, useRef, useState } from 'react';
import { t } from '@lingui/core/macro';
import { CheckIcon, ExternalLinkIcon, Loader2Icon } from 'lucide-react';
import { Button } from '@clio/view-kit/react/button';
import { Input } from '@clio/view-kit/react/input';
import { Label } from '@clio/view-kit/react/label';
import { Popover, PopoverAnchor, PopoverContent } from '@clio/view-kit/react/popover';
import { vocab } from '@/lib/brand-vocabulary';
import { CloseIcon } from '@clio/view-kit/react/icon-vocabulary';
import {
  ELEVENLABS_ACCOUNT_URL,
  ELEVENLABS_API_KEYS_URL,
  ELEVENLABS_BASE_HOURLY_LABEL,
  ELEVENLABS_WITH_VOCABULARY_HOURLY_LABEL,
} from '@/lib/voice/pricing';
import { VOICE_MODEL_METADATA, type VoiceEngineKind } from '@/lib/voice/types';
import { useVoiceSettings, type VoiceStartOverride } from '@/providers/voice-settings-provider';
import type { VoiceModelId } from '@/tauri/voice';
import { SegmentedControl } from '@clio/view-kit/react/segmented-control';
import {
  formatElevenLabsRemoveError,
  formatElevenLabsSaveError,
  formatMicPermissionGuidance,
  formatModelActionError,
  formatModelError,
  formatVoiceBytes,
  formatVoiceEta,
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
  onStartDictation: (override?: VoiceStartOverride) => void;
  onOpenVoiceSettings: () => void;
  children: React.ReactNode;
}) {
  const { elevenLabsScopeKey } = useVoiceSettings();
  const titleId = useId();
  const anchorRef = useRef<HTMLSpanElement>(null);
  const closeActionRef = useRef<'dismiss' | 'start' | 'navigate'>('dismiss');

  return (
    <Popover onOpenChange={onOpenChange} open={open}>
      <PopoverAnchor asChild>
        <span className="inline-flex" ref={anchorRef}>
          {children}
        </span>
      </PopoverAnchor>
      <PopoverContent
        align="end"
        aria-labelledby={titleId}
        className="w-[min(372px,calc(100vw-1.5rem))] gap-0 overflow-hidden p-0 text-ui"
        collisionPadding={12}
        data-slot="voice-menu"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          const action = closeActionRef.current;
          closeActionRef.current = 'dismiss';
          if (action === 'dismiss') {
            anchorRef.current
              ?.querySelector<HTMLElement>('[data-slot="composer-voice-button"]')
              ?.focus();
          }
        }}
        side="top"
        sideOffset={8}
      >
        <VoiceMenuPanel
          key={elevenLabsScopeKey}
          closeActionRef={closeActionRef}
          onClose={() => onOpenChange(false)}
          onOpenVoiceSettings={onOpenVoiceSettings}
          onStartDictation={onStartDictation}
          open={open}
          reason={reason}
          titleId={titleId}
        />
      </PopoverContent>
    </Popover>
  );
}

function VoiceMenuPanel({
  open,
  reason,
  titleId,
  closeActionRef,
  onClose,
  onStartDictation,
  onOpenVoiceSettings,
}: {
  open: boolean;
  reason: VoiceMenuReason;
  titleId: string;
  closeActionRef: React.RefObject<'dismiss' | 'start' | 'navigate'>;
  onClose: () => void;
  onStartDictation: (override?: VoiceStartOverride) => void;
  onOpenVoiceSettings: () => void;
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
    removeElevenLabsKey,
    openMicSettings,
  } = useVoiceSettings();

  const [tabOverride, setTabOverride] = useState<VoiceEngineKind | null>(null);
  const [apiKey, setApiKey] = useState('');
  const [savingKey, setSavingKey] = useState(false);
  const [removingKey, setRemovingKey] = useState(false);
  const [submitKeyError, setSubmitKeyError] = useState<{
    message: string;
    showAccountLink: boolean;
  } | null>(null);
  const [keyAccepted, setKeyAccepted] = useState(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const tab: VoiceEngineKind = !desktop
    ? 'elevenlabs'
    : (tabOverride ?? (reason === 'bad_key' ? 'elevenlabs' : effectiveEngine));
  const showBadKey = reason === 'bad_key' && !keyAccepted;
  const keyError =
    submitKeyError ??
    (showBadKey
      ? {
          message: t`ElevenLabs didn't accept this key`,
          showAccountLink: false,
        }
      : null);

  const hasSavedKey = hasElevenLabsKey && !showBadKey;
  const localReady = models.en.phase === 'ready' || models.ml.phase === 'ready';
  const tabReady = tab === 'local' && desktop ? localReady : hasSavedKey;

  const hasCustomVocab =
    settings.strength !== 'off' && (settings.terms.length > 0 || settings.sessionNames);
  const basePrice = ELEVENLABS_BASE_HOURLY_LABEL;
  const vocabPrice = ELEVENLABS_WITH_VOCABULARY_HOURLY_LABEL;
  const product = vocab.product;

  const menuTitle =
    reason === 'mic_blocked'
      ? t`${product} can't use the microphone`
      : tabReady
        ? t`Ready to dictate`
        : t`Set up voice dictation`;

  const canOpenSystemMicSettings = desktop && (platform === 'macos' || platform === 'windows');

  const handleClose = () => {
    setTabOverride(null);
    setSubmitKeyError(null);
    setKeyAccepted(false);
    onClose();
  };

  const handleEngineSwitch = (next: VoiceEngineKind) => {
    setTabOverride(next);
    if (desktop) {
      updateSettings({ engine: next });
    }
  };

  const handleStartDownload = (modelId: VoiceModelId) => {
    updateSettings({ engine: 'local', model: modelId });
    void downloadModel(modelId);
  };

  const handleSaveKey = async (event: React.FormEvent) => {
    event.preventDefault();
    const trimmed = apiKey.trim();
    if (!trimmed || savingKey) return;
    setSavingKey(true);
    setSubmitKeyError(null);
    const result = await saveElevenLabsKey(trimmed);
    if (!mountedRef.current) return;
    setSavingKey(false);
    if (result.ok) {
      setApiKey('');
      setKeyAccepted(true);
      if (desktop) updateSettings({ engine: 'elevenlabs' });
      return;
    }
    setSubmitKeyError({
      message: formatElevenLabsSaveError(result),
      showAccountLink: result.code === 'quota_exceeded',
    });
  };

  const handleRemoveKey = async () => {
    if (removingKey) return;
    setRemovingKey(true);
    setSubmitKeyError(null);
    const result = await removeElevenLabsKey();
    if (!mountedRef.current) return;
    setRemovingKey(false);
    if (result.ok) {
      setKeyAccepted(false);
      return;
    }
    setSubmitKeyError({
      message: formatElevenLabsRemoveError(result),
      showAccountLink: false,
    });
  };

  const handleStart = () => {
    closeActionRef.current = 'start';
    if (tab === 'local' && desktop) {
      const targetModel: VoiceModelId =
        models[settings.model].phase === 'ready'
          ? settings.model
          : models.en.phase === 'ready'
            ? 'en'
            : 'ml';
      updateSettings({ engine: 'local', model: targetModel });
      handleClose();
      onStartDictation({ engine: 'local', model: targetModel });
      return;
    }
    if (desktop) {
      updateSettings({ engine: 'elevenlabs' });
    }
    handleClose();
    onStartDictation({ engine: 'elevenlabs' });
  };

  if (!open) return null;

  return (
    <>
      <div className="flex items-center justify-between gap-2 px-3.5 pt-2.5 pb-1.5">
        <h2 className="font-heading text-[15px] font-semibold text-foreground" id={titleId}>
          {menuTitle}
        </h2>
        <Button
          aria-label={t`Close`}
          className="size-7 rounded-md text-muted-foreground hover:bg-hover hover:text-foreground"
          onClick={handleClose}
          size="icon-sm"
          type="button"
          variant="ghost"
        >
          <CloseIcon className="size-4" />
        </Button>
      </div>

        {reason === 'mic_blocked' ? (
          <div>
            <p className="px-3.5 pb-3 text-meta leading-relaxed text-muted-foreground">
              {formatMicPermissionGuidance(platform)}
            </p>
            {canOpenSystemMicSettings ? (
              <div className="flex items-center justify-end border-t border-border/70 px-3.5 py-2.5">
                <Button onClick={() => void openMicSettings()} size="sm" type="button">
                  {t`Open system settings`}
                </Button>
              </div>
            ) : null}
          </div>
        ) : (
          <div>
            {desktop ? (
              <div className="px-3.5 pb-2">
                <SegmentedControl
                  label={t`Transcribe with`}
                  onValueChange={handleEngineSwitch}
                  options={[
                    { value: 'local', label: t`On this computer` },
                    { value: 'elevenlabs', label: t`ElevenLabs` },
                  ]}
                  radiogroup
                  value={tab}
                />
              </div>
            ) : null}

            {tab === 'local' && desktop ? (
              <div className="px-3.5">
                {(['en', 'ml'] as const).map((modelId) => {
                  const state = models[modelId];
                  const isCancelling = cancellingModels[modelId];
                  const actionError = modelActionErrors[modelId];
                  const meta = VOICE_MODEL_METADATA[modelId];
                  const title = modelId === 'en' ? t`English` : t`Multilingual`;
                  const sizeLabel = formatVoiceBytes(meta.downloadBytes);
                  const about =
                    modelId === 'en' ? sizeLabel : t`32 languages and regions, ${sizeLabel}`;
                  const busy =
                    state.phase === 'downloading' ||
                    state.phase === 'checking' ||
                    state.phase === 'unpacking';
                  const failed = state.phase === 'failed';
                  const isReady = state.phase === 'ready';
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
                      className="min-h-[60px] border-t border-border/70 py-2.5"
                      data-voice-menu-model={modelId}
                    >
                      <div className="flex items-center gap-2.5">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                            <span className="font-medium text-foreground">{title}</span>
                            {modelId === 'en' ? (
                              <span className="text-meta text-muted-foreground">
                                {t`Recommended`}
                              </span>
                            ) : null}
                          </div>
                          {!showBar && !failed ? (
                            <p className="text-meta text-muted-foreground">{about}</p>
                          ) : null}
                        </div>

                        {state.phase === 'not_installed' ? (
                          <Button
                            aria-label={
                              modelId === 'en' ? t`Download English` : t`Download Multilingual`
                            }
                            onClick={() => handleStartDownload(modelId)}
                            size="sm"
                            type="button"
                            variant={modelId === 'en' ? 'default' : 'outline'}
                          >
                            {t`Download`}
                          </Button>
                        ) : busy ? (
                          <div className="flex shrink-0 items-center gap-1.5">
                            <span className="text-[15px] font-medium text-foreground tabular-nums">
                              {percent}%
                            </span>
                            <Button
                              aria-label={isCancelling ? t`Cancelling…` : t`Cancel download`}
                              className="size-7 rounded-md text-muted-foreground hover:bg-hover hover:text-foreground"
                              disabled={isCancelling}
                              onClick={() => void cancelModelDownload(modelId)}
                              size="icon-sm"
                              type="button"
                              variant="ghost"
                            >
                              {isCancelling ? (
                                <Loader2Icon className="size-3.5 animate-spin" />
                              ) : (
                                <CloseIcon className="size-3.5" />
                              )}
                            </Button>
                          </div>
                        ) : failed ? (
                          <Button
                            aria-label={t`Retry ${title}`}
                            onClick={() => handleStartDownload(modelId)}
                            size="sm"
                            type="button"
                            variant="outline"
                          >
                            {t`Retry`}
                          </Button>
                        ) : isReady ? (
                          <span className="inline-flex shrink-0 items-center gap-1.5 text-meta text-muted-foreground">
                            <CheckIcon aria-hidden="true" className="size-3.5 text-primary" />
                            <span>{t`Ready`}</span>
                          </span>
                        ) : null}
                      </div>

                      {showBar ? (
                        <div className="mt-2 grid gap-1">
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
                          <div className="flex items-center justify-between gap-2 text-meta tabular-nums">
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
                        <p className="mt-1.5 text-meta text-destructive" role="alert">
                          {formatModelError(state)}
                        </p>
                      ) : null}

                      {actionError ? (
                        <p className="mt-1.5 text-micro text-destructive" role="alert">
                          {formatModelActionError(actionError)}
                        </p>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            ) : (
              <div className="grid gap-2 border-t border-border/70 px-3.5 py-3">
                {!hasSavedKey ? (
                  <form className="grid gap-2" onSubmit={(event) => void handleSaveKey(event)}>
                    <Label className="font-medium text-foreground" htmlFor="voice-menu-el-key">
                      {t`Your ElevenLabs key`}
                    </Label>
                    <div className="flex items-center gap-2">
                      <Input
                        autoComplete="off"
                        autoFocus
                        className="h-[30px] min-w-0 flex-1"
                        disabled={savingKey}
                        id="voice-menu-el-key"
                        onChange={(event) => {
                          setApiKey(event.target.value);
                          setSubmitKeyError(null);
                        }}
                        placeholder={t`Paste your key`}
                        spellCheck={false}
                        type="password"
                        value={apiKey}
                      />
                      <Button disabled={!apiKey.trim() || savingKey} size="sm" type="submit">
                        {savingKey ? t`Checking` : t`Save key`}
                      </Button>
                    </div>
                    {keyError ? (
                      <p className="grid gap-1 text-meta text-destructive" role="alert">
                        <span>{keyError.message}</span>
                        {keyError.showAccountLink ? (
                          <a
                            className="inline-flex items-center gap-1 font-medium underline underline-offset-4"
                            href={ELEVENLABS_ACCOUNT_URL}
                            rel="noreferrer"
                            target="_blank"
                          >
                            {t`ElevenLabs account`}
                            <ExternalLinkIcon className="size-3" />
                          </a>
                        ) : null}
                      </p>
                    ) : null}
                    <p className="text-meta text-muted-foreground">
                      {t`Saved securely and never shown again.`}{' '}
                      <a
                        className="text-primary underline-offset-4 hover:underline"
                        href={ELEVENLABS_API_KEYS_URL}
                        rel="noreferrer"
                        target="_blank"
                      >
                        {t`Get a key`}
                      </a>
                    </p>
                  </form>
                ) : (
                  <div className="grid gap-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 text-ui text-foreground">
                        <CheckIcon aria-hidden="true" className="size-3.5 text-primary" />
                        <span>{t`Key saved`}</span>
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
                    {submitKeyError ? (
                      <p className="text-meta text-destructive" role="alert">
                        {submitKeyError.message}
                      </p>
                    ) : null}
                  </div>
                )}
              </div>
            )}

            <div className="flex min-h-12 flex-wrap items-center gap-2 border-t border-border/70 px-3.5 py-2">
              <span className="min-w-0 flex-1 text-meta text-muted-foreground">
                {tab === 'local' && desktop
                  ? t`Stays on this computer`
                  : hasCustomVocab
                    ? t`Goes to ElevenLabs, ${basePrice} an hour, ${vocabPrice} with your vocabulary`
                    : t`Goes to ElevenLabs, ${basePrice} an hour`}
              </span>
              <Button
                onClick={() => {
                  closeActionRef.current = 'navigate';
                  handleClose();
                  onOpenVoiceSettings();
                }}
                size="sm"
                type="button"
                variant="ghost"
              >
                {t`Voice settings`}
              </Button>
              {tabReady ? (
                <Button onClick={handleStart} size="sm" type="button">
                  {t`Start`}
                </Button>
              ) : null}
            </div>
          </div>
        )}
    </>
  );
}
