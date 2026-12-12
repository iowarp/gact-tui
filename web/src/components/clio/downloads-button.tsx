import { DownloadIcon } from 'lucide-react';
import { HeaderIconButton } from '@/components/clio/primitives/icon-button';
import { useShortcut } from '@/lib/shortcuts/hooks';
import { inTauri } from '@/lib/transport/tauri-runtime';
import { showDownloads } from './show-downloads';
import { t } from '@lingui/core/macro';

/** Opens the desktop's Downloads panel on both draft and saved conversations. */
export function ClioDownloadsButton() {
  const desktop = inTauri();
  useShortcut('downloads', showDownloads, { enabled: desktop });
  if (!desktop) return null;
  return (
    <HeaderIconButton
      hoverLabel={t`Downloads`}
      icon={<DownloadIcon aria-hidden="true" />}
      label={t`Open downloads`}
      onClick={showDownloads}
      shortcut="downloads"
    />
  );
}
