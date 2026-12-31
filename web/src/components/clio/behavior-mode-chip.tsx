import { EyeIcon, CircleOffIcon } from 'lucide-react';
import { useSessionSettings } from '@/hooks/use-session-settings';
import { readModes } from '@/lib/behavior-modes';
import { SETTING_KEYS } from '@/lib/session-settings';
import { NamedTooltip } from './primitives/icon-button';
import { t } from '@lingui/core/macro';

/**
 * Says in the conversation's header that what plugins do by themselves is watched or switched
 * off for all of it; on is the ordinary state and says nothing.
 */
export function BehaviorModeChip({
  sessionId,
  onOpen,
}: {
  sessionId: string;
  onOpen: () => void;
}) {
  const { view } = useSessionSettings(sessionId);
  const { conversation } = readModes(view.data?.settings[SETTING_KEYS.behaviors]?.value);
  if (conversation === 'on') return null;
  const watched = conversation === 'watch';
  const Icon = watched ? EyeIcon : CircleOffIcon;
  const label = watched ? t`Behaviors only watched` : t`Behaviors off`;
  return (
    <NamedTooltip
      label={
        watched
          ? t`What plugins do by themselves runs here and changes nothing`
          : t`What plugins do by themselves does not run here`
      }
    >
      <button
        className="flex h-6 shrink-0 items-center gap-1.5 rounded-[6px] bg-muted px-2 text-xs whitespace-nowrap text-foreground outline-none hover:bg-hover focus-visible:ring-1 focus-visible:ring-ring"
        data-slot="behavior-mode-chip"
        onClick={onOpen}
        type="button"
      >
        <Icon aria-hidden="true" className="size-3.5 text-warning" />
        <span className="max-sm:sr-only">{label}</span>
      </button>
    </NamedTooltip>
  );
}
