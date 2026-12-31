import type { UnattendedTrust } from '@clio/core/v3';
import type { ReactNode } from 'react';
import {
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuSeparator,
} from '@clio/view-kit/react/dropdown-menu';
import { useUnattendedTrust, type UnattendedTrustDraft } from '@/hooks/use-unattended-trust';
import { settingSourceText } from '@/lib/session-settings';
import type { SessionBehaviorOption } from './session-behavior-options';
import { UNATTENDED_TRUST_OPTIONS } from './unattended-trust-options';
import { t } from '@lingui/core/macro';

const NO_DRAFT: UnattendedTrustDraft = { value: undefined, onChange: () => undefined };

/**
 * Below the permission policies in their menu: what answers when a plugin needs the person's
 * trust and the policy does not ask them.
 */
export function UnattendedTrustMenu({
  sessionId,
  draft = NO_DRAFT,
  labelClassName,
  renderOption,
}: {
  /** Empty: the conversation does not exist yet, and `draft` holds the choice. */
  sessionId: string;
  draft?: UnattendedTrustDraft;
  labelClassName?: string;
  /** One choice as the menu around it draws its own. */
  renderOption: (option: SessionBehaviorOption<UnattendedTrust>, disabled: boolean) => ReactNode;
}) {
  const { value, locked, pending, choose } = useUnattendedTrust(sessionId, draft);
  if (!value) return null;
  const title = t`Trusting a plugin when you are not asked`;
  return (
    <>
      <DropdownMenuSeparator />
      <DropdownMenuLabel className={labelClassName}>{title}</DropdownMenuLabel>
      {locked ? (
        <p className="px-2 pb-1 text-caption text-muted-foreground">{settingSourceText(locked)}</p>
      ) : null}
      <DropdownMenuRadioGroup
        aria-label={title}
        onValueChange={(next) => {
          const option = UNATTENDED_TRUST_OPTIONS.find((row) => row.value === next);
          if (option) choose(option.value);
        }}
        value={value}
      >
        {UNATTENDED_TRUST_OPTIONS.map((option) => renderOption(option, Boolean(locked) || pending))}
      </DropdownMenuRadioGroup>
    </>
  );
}
