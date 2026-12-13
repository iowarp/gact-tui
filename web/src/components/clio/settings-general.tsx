import { useState } from 'react';
import { Switch } from '@/components/ui/switch';
import { announce } from '@/lib/announce';
import { inTauri } from '@/lib/transport/tauri-runtime';
import { useAppearancePreferences } from '@/providers/appearance-provider';
import { SaveBar } from './primitives/save-bar';
import { AppUpdateSettings, WebUpdateSettings } from './settings-app-updates';
import { SettingsNumberField } from './settings-general-number-field';
import { SettingsRow } from './settings-row';
import { SettingsSectionHeading } from './settings-section-heading';
import { plural, t } from '@lingui/core/macro';

interface TypedDraft {
  paste?: string;
  preview?: string;
}

function wholeNumber(value: string): number | undefined {
  const trimmed = value.trim();
  return /^\d+$/u.test(trimmed) ? Number(trimmed) : undefined;
}

/** App preferences shared by both hosts, with native controls gated by runtime. */
export function GeneralSettings() {
  const {
    collapseThreshold,
    setCollapseThreshold,
    hideDotFiles,
    setHideDotFiles,
    pasteSourceThreshold,
    setPasteSourceThreshold,
  } = useAppearancePreferences();
  const [draft, setDraft] = useState<TypedDraft>({});
  const paste = draft.paste ?? String(pasteSourceThreshold);
  const preview = draft.preview ?? String(collapseThreshold);
  const pasteValue = wholeNumber(paste);
  const previewValue = wholeNumber(preview);
  const pasteError = pasteValue === undefined ? t`Enter 0 or more.` : undefined;
  const previewError =
    previewValue === undefined || previewValue < 1 || previewValue > 50
      ? t`Enter 1 to 50.`
      : undefined;
  const pasteDirty = draft.paste !== undefined && pasteValue !== pasteSourceThreshold;
  const previewDirty = draft.preview !== undefined && previewValue !== collapseThreshold;
  const count = Number(pasteDirty) + Number(previewDirty);

  return (
    <div>
      <SettingsSectionHeading
        title={t`General`}
        description={t`App preferences for this device.`}
      />
      <SettingsRow
        info={t`Text pastes at or above this many characters become clickable .txt attachments under Sources. Use 0 to keep all pastes inline.`}
        dirty={pasteDirty}
        error={pasteDirty ? pasteError : undefined}
        htmlFor="paste-source-threshold"
        title={t`Paste as source after`}
      >
        <SettingsNumberField
          className="w-[8.5rem]"
          id="paste-source-threshold"
          invalid={pasteDirty && Boolean(pasteError)}
          min={0}
          onChange={(next) => setDraft((current) => ({ ...current, paste: next }))}
          unit={t`chars`}
          value={paste}
        />
      </SettingsRow>
      <SettingsRow
        info={t`Show more opens the full result. Diff previews use twice this limit.`}
        dirty={previewDirty}
        error={previewDirty ? previewError : undefined}
        htmlFor="transcript-preview-lines"
        title={t`Transcript preview lines`}
      >
        <SettingsNumberField
          className="w-[8.5rem]"
          id="transcript-preview-lines"
          invalid={previewDirty && Boolean(previewError)}
          max={50}
          min={1}
          onChange={(next) => setDraft((current) => ({ ...current, preview: next }))}
          unit={t`lines`}
          value={preview}
        />
      </SettingsRow>
      <SettingsRow
        info={t`Hide dot-prefixed paths from the workspace Files view.`}
        htmlFor="hide-dot-files"
        inlineControl
        title={t`Hide dot files and folders`}
      >
        <Switch id="hide-dot-files" checked={hideDotFiles} onCheckedChange={setHideDotFiles} />
      </SettingsRow>
      {inTauri() ? <AppUpdateSettings /> : <WebUpdateSettings />}
      <SaveBar
        count={count}
        invalid={Boolean((pasteDirty && pasteError) || (previewDirty && previewError))}
        onDiscard={() => setDraft({})}
        onSave={() => {
          if (pasteDirty && pasteValue !== undefined) setPasteSourceThreshold(pasteValue);
          if (previewDirty && previewValue !== undefined) setCollapseThreshold(previewValue);
          setDraft({});
          announce(plural(count, { 1: 'Change saved', other: '# changes saved' }));
        }}
      />
    </div>
  );
}
