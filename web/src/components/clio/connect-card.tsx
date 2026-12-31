import { CheckIcon, Loader2Icon } from 'lucide-react';
import type { MouseEvent, ReactNode } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@clio/view-kit/react/tooltip';
import { CloseIcon, ManageIcon } from '@clio/view-kit/react/icon-vocabulary';
import { useSendConversationMessage } from '@/lib/conversation-message-sender';
import { signInBrowserTooltip } from '@/lib/open-link';
import { cn } from '@clio/view-kit/react/cn';
import { ph, t } from '@lingui/core/macro';

export interface ConnectClickOptions {
  /** True when the person Shift-clicked to open sign-in in their own system browser. */
  external: boolean;
}

export interface ConnectCardItem {
  id: string;
  /** Human-readable app or connector name (e.g. "Google Drive", "GitHub"). */
  name: string;
  /** Real app or connector icon (e.g. `SourceProviderLogo` or `ConnectorLogo`). */
  icon: ReactNode;
  /** One-line description shown when not yet connected. */
  description?: string;
  /** Whether the person is currently signed in / connected. */
  connected: boolean;
  /** Optional status text override when connected (defaults to "Connected"). */
  connectedLabel?: string;
  /** True while a sign-in flow is actively in progress for this item. */
  connecting?: boolean;
  /** Optional label override while connecting (defaults to "Connecting…"). */
  connectingLabel?: string;
  /** Optional label override for the Connect button (defaults to "Connect"). */
  connectLabel?: string;
  /** Optional label override for the Use button (defaults to "Use"). */
  useLabel?: string;
  /** Disable the Use button (e.g. while resending). */
  useDisabled?: boolean;
  /** Whether to show the Use button when connected (defaults to true). */
  showUse?: boolean;
  /** Disable the Connect button (e.g. unavailable or still loading). */
  connectDisabled?: boolean;
  /** Start signing in. Plain click = CLIO's browser; Shift-click = person's own browser. */
  onConnect?: (options: ConnectClickOptions) => void;
  /**
   * Called when the person clicks "Use" on a connected row.
   * When omitted, automatically sends `Use <name>.` into the active conversation.
   */
  onUse?: () => void;
  /** Optional inline content shown directly beneath the row (device code, status, errors). */
  detail?: ReactNode;
}

export interface ConnectCardProps {
  /** Header text above the rows (defaults to "Connectors that could help"). Pass `null` to hide. */
  title?: string | null;
  items?: readonly ConnectCardItem[];
  children?: ReactNode;
  onDismiss?: () => void;
  onManage?: () => void;
  className?: string;
}

/**
 * Shared Connect button with plain-click (CLIO's built-in browser) vs
 * Shift-click (person's own system browser with saved passwords) tooltip.
 */
export function ConnectSignInButton({
  label,
  connecting = false,
  connectingLabel,
  disabled = false,
  onConnect,
  variant = 'secondary',
  size = 'sm',
  className,
}: {
  label?: string;
  connecting?: boolean;
  connectingLabel?: string;
  disabled?: boolean;
  onConnect: (options: ConnectClickOptions) => void;
  variant?: 'default' | 'secondary' | 'outline' | 'ghost';
  size?: 'xs' | 'sm' | 'default';
  className?: string;
}) {
  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    onConnect({ external: event.shiftKey });
  };
  const tip = signInBrowserTooltip();
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            className={cn('shrink-0 rounded-lg px-3.5 font-medium', className)}
            data-slot="connect-sign-in-button"
            disabled={disabled || connecting}
            onClick={handleClick}
            size={size}
            type="button"
            variant={variant}
          >
            {connecting ? <Loader2Icon aria-hidden="true" className="size-3.5 animate-spin" /> : null}
            {connecting ? (connectingLabel ?? t`Connecting…`) : (label ?? t`Connect`)}
          </Button>
        </TooltipTrigger>
        <TooltipContent side="top" className="max-w-xs text-xs">
          {tip}
        </TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}

/**
 * One row inside `ConnectCard`: real app icon (with a green check badge when
 * connected), bold human name, green "Connected" status or one-line description,
 * and a right-aligned Connect or Use button.
 */
export function ConnectCardRow({ item }: { item: ConnectCardItem }) {
  const sendConversationMessage = useSendConversationMessage();

  const handleUse = () => {
    if (item.onUse) {
      item.onUse();
      return;
    }
    sendConversationMessage?.(t`Use ${ph({ name: item.name })}.`);
  };

  return (
    <div
      className="@container flex flex-col gap-2.5 px-4 py-3"
      data-connected={item.connected ? 'true' : 'false'}
      data-slot="connect-card-row"
    >
      <div className="flex flex-wrap items-start gap-x-3 gap-y-2">
        <div className="flex min-w-0 flex-1 basis-[12rem] items-start gap-3">
          <div
            className="relative flex size-9 shrink-0 items-center justify-center rounded-lg border border-border/50 bg-muted/40"
            data-slot="connect-card-icon"
          >
            {item.icon}
            {item.connected ? (
              <span
                aria-hidden="true"
                className="absolute -right-1 -bottom-1 flex size-4 items-center justify-center rounded-full bg-success text-background ring-2 ring-card"
                data-slot="connect-card-connected-badge"
              >
                <CheckIcon className="size-2.5 stroke-[3]" />
              </span>
            ) : null}
          </div>

          <div className="min-w-0 flex-1">
            <div className="break-words text-sm leading-snug font-semibold text-foreground">
              {item.name}
            </div>
            {item.connected ? (
              <div
                className="break-words text-xs leading-snug font-medium text-success"
                data-slot="connect-card-status"
              >
                {item.connectedLabel ?? t`Connected`}
              </div>
            ) : item.description ? (
              <div className="break-words text-xs leading-snug text-muted-foreground">
                {item.description}
              </div>
            ) : null}
          </div>
        </div>

        {item.connected ? (
          item.showUse === false ? null : (
            <div className="flex shrink-0 items-center @max-[20rem]:w-full @max-[20rem]:pl-12">
              <Button
                className="shrink-0 rounded-lg px-3.5 font-medium"
                data-slot="connect-use-button"
                disabled={item.useDisabled || (!item.onUse && !sendConversationMessage)}
                onClick={handleUse}
                size="sm"
                type="button"
                variant="secondary"
              >
                {item.useLabel ?? t`Use`}
              </Button>
            </div>
          )
        ) : item.onConnect ? (
          <div className="flex shrink-0 items-center @max-[20rem]:w-full @max-[20rem]:pl-12">
            <ConnectSignInButton
              connecting={item.connecting}
              connectingLabel={item.connectingLabel}
              disabled={item.connectDisabled}
              label={item.connectLabel}
              onConnect={item.onConnect}
            />
          </div>
        ) : null}
      </div>

      {item.detail ? <div className="pl-0 sm:pl-12">{item.detail}</div> : null}
    </div>
  );
}

/**
 * Shared Connect card for remote MCP servers and storage sources.
 * Shows real icons, human names, one-line descriptions or green Connected status,
 * and Connect (click = CLIO browser, Shift-click = system browser) or Use buttons.
 */
export function ConnectCard({
  title,
  items = [],
  children,
  onDismiss,
  onManage,
  className,
}: ConnectCardProps) {
  const headerTitle = title === undefined ? t`Connectors that could help` : title;
  return (
    <section
      aria-label={headerTitle ?? t`Connectors`}
      className={cn(
        'overflow-hidden rounded-xl border border-border/70 bg-card text-card-foreground shadow-xs',
        className,
      )}
      data-slot="connect-card"
    >
      {headerTitle !== null ? (
        <div className="flex items-center justify-between gap-2 border-b border-border/60 px-4 py-2.5">
          <h3 className="truncate text-xs font-medium text-muted-foreground">{headerTitle}</h3>
          {onManage || onDismiss ? (
            <div className="flex items-center gap-1">
              {onManage ? (
                <Button
                  aria-label={t`Manage connectors`}
                  className="size-6 text-muted-foreground hover:text-foreground"
                  onClick={onManage}
                  size="icon-sm"
                  type="button"
                  variant="ghost"
                >
                  <ManageIcon className="size-3.5" />
                </Button>
              ) : null}
              {onDismiss ? (
                <Button
                  aria-label={t`Dismiss`}
                  className="size-6 text-muted-foreground hover:text-foreground"
                  onClick={onDismiss}
                  size="icon-sm"
                  type="button"
                  variant="ghost"
                >
                  <CloseIcon className="size-3.5" />
                </Button>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
      <div className="divide-y divide-border/50">
        {items.map((item) => (
          <ConnectCardRow item={item} key={item.id} />
        ))}
        {children}
      </div>
    </section>
  );
}
