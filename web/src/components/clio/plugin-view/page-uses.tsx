import { CameraIcon, MicIcon, SendIcon, type LucideIcon } from 'lucide-react';
import type { PageCapability } from '@clio/core/v3';
import { SaveIcon } from '@clio/view-kit/react/icon-vocabulary';
import { Switch } from '@/components/ui/switch';
import type { PageUse } from './requests/access';
import { t } from '@lingui/core/macro';

/** What a use says, by whether the person has it on and whether the page uses it now. */
function wordsOf({ capability, on, active }: PageUse): { icon: LucideIcon; words: string } {
  if (capability === 'camera')
    return {
      icon: CameraIcon,
      words: !on
        ? t`Your camera is off for this view`
        : active
          ? t`This view sees your camera now`
          : t`This view may use your camera`,
    };
  if (capability === 'send_messages')
    return {
      icon: SendIcon,
      words: on
        ? t`What you say here is sent when you stop talking`
        : t`What you say here waits in the message box`,
    };
  if (capability === 'save_changes')
    return {
      icon: SaveIcon,
      words: on
        ? t`What you change here is saved as you work`
        : t`What you change here waits for you to save it`,
    };
  return {
    icon: MicIcon,
    words: !on
      ? t`Your microphone is off for this view`
      : active
        ? t`This view hears your microphone now`
        : t`This view may use your microphone`,
  };
}

/**
 * What the page may use of the person's, in words and each with a switch, above the page and
 * outside it: the page cannot draw here.
 */
export function PageUses({
  uses,
  onTurn,
}: {
  uses: readonly PageUse[];
  onTurn: (capability: PageCapability, on: boolean) => void;
}) {
  if (!uses.length) return null;
  return (
    <div
      aria-label={t`What this view may use`}
      className="flex shrink-0 flex-wrap items-center gap-x-5 gap-y-1.5 border-b border-border px-3 py-1.5 text-xs"
      data-slot="view-uses"
      role="group"
    >
      {uses.map((use) => {
        const { icon: Icon, words } = wordsOf(use);
        return (
          <label
            className="flex min-h-6 items-center gap-2 text-muted-foreground data-[active=true]:font-medium data-[active=true]:text-foreground"
            data-active={use.active}
            key={use.capability}
          >
            <Icon aria-hidden="true" className="size-3.5 shrink-0" />
            <span role="status">{words}</span>
            <Switch
              checked={use.on}
              onCheckedChange={(on) => onTurn(use.capability, on)}
              size="sm"
            />
          </label>
        );
      })}
    </div>
  );
}
