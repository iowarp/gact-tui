import { ChevronDownIcon, LogInIcon } from 'lucide-react';
import type { MouseEvent, ReactNode } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { ButtonGroup } from '@/components/ui/button-group';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@clio/view-kit/react/tooltip';
import { signInBrowserTooltip } from '@/lib/open-link';
import { cn } from '@clio/view-kit/react/cn';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@clio/view-kit/react/dropdown-menu';
import { t } from '@lingui/core/macro';

interface ProviderLoginButtonProps {
  /** "Log in", or "Log in again" for a session the provider refuses. */
  label?: string;
  onLogIn: (event: MouseEvent<HTMLButtonElement>) => void;
  /** Offered as the secondary choice behind the chevron when present. */
  onUseCode?: () => void;
  /** More ways in, behind the same chevron (e.g. setting it up in Settings). */
  menuItems?: ReactNode;
  disabled?: boolean;
  /** `xs`: the 22px split of a picker's manage row. */
  size?: 'xs' | 'sm' | 'default';
  /** Show the Shift-click system-browser tooltip on hover (default true). */
  showBrowserTooltip?: boolean;
}

/**
 * The ONE Log in control: a primary button, with signing in by a one-time
 * code as a secondary choice behind its chevron (a split button), never a
 * second top-level button beside it.
 */
export function ProviderLoginButton({
  label = t`Log in`,
  onLogIn,
  onUseCode,
  menuItems,
  disabled = false,
  size = 'sm',
  showBrowserTooltip = true,
}: ProviderLoginButtonProps) {
  const xs = size === 'xs';
  const rawLogin = (
    <Button
      className={xs ? 'h-[22px] gap-[5px] px-2 text-caption [&_svg]:size-3' : undefined}
      disabled={disabled}
      onClick={onLogIn}
      size={size}
      type="button"
    >
      <LogInIcon data-icon="inline-start" />
      {label}
    </Button>
  );
  const login = showBrowserTooltip ? (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>{rawLogin}</TooltipTrigger>
        <TooltipContent side="top" className="max-w-xs text-xs">
          {signInBrowserTooltip()}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  ) : (
    rawLogin
  );
  if (!onUseCode && !menuItems) return login;
  return (
    <ButtonGroup data-slot="provider-login-button">
      {login}
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            aria-label={t`More ways to log in`}
            className={cn(
              'border-s border-primary-foreground/25',
              xs && 'size-[22px] w-4 [&_svg]:size-3',
            )}
            disabled={disabled}
            size={size === 'default' ? 'icon' : size === 'sm' ? 'icon-sm' : 'icon-xs'}
            type="button"
          >
            <ChevronDownIcon aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {onUseCode ? (
            <DropdownMenuItem
              onSelect={onUseCode}
            >{t`Log in with a code instead`}</DropdownMenuItem>
          ) : null}
          {menuItems}
        </DropdownMenuContent>
      </DropdownMenu>
    </ButtonGroup>
  );
}
