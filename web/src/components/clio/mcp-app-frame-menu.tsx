import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Button } from '@/components/ui/button';
import { MoreIcon, RefreshIcon } from '@/lib/icon-vocabulary';
import type { PaintVerdict } from './mcp-app-first-paint';
import type { McpAppLinkStatus } from './mcp-app-link';
import { MenuRow } from './primitives/menu-row';
import { ClioStatus } from './status';
import { t } from '@lingui/core/macro';

/**
 * The frame's More menu (FP-D9). "Reload view" loads the view's page again and replays
 * its opening call's input and result, the way a move between placements does; the
 * view's server keeps its state.
 */
export function McpAppFrameMenu({ label, onReload }: { label: string; onReload: () => void }) {
  return (
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button
          aria-label={t`More actions for ${label}`}
          size="icon-sm"
          data-hint={t`More actions`}
          type="button"
          variant="ghost"
        >
          <MoreIcon aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-52">
        <DropdownMenuItem data-mcp-app-reload onSelect={onReload}>
          <MenuRow
            icon={<RefreshIcon />}
            label={t`Reload view`}
            description={t`Load the view again. What it shows is kept by its service.`}
          />
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The view's link to its service, when it is not up (D5): the view is stale until the
 * link is back and the same view joins its service again.
 */
export function McpAppLinkBadge({ status }: { status: Exclude<McpAppLinkStatus, null> }) {
  if (status === 'reconnecting')
    return (
      <ClioStatus
        detail={t`The link to the view's service dropped. What it shows is stale until it joins again.`}
        value="reconnecting"
      />
    );
  return (
    <ClioStatus
      detail={
        status === 'down'
          ? t`The link to the view's service is down. What it shows is stale.`
          : t`The view's service did not answer again. Reload the view to try once more.`
      }
      label={t`Disconnected`}
      value="offline"
    />
  );
}

/**
 * The header's state, in words: loading, stopped, drawing, ready, or nothing drawn. A
 * view that says its service stopped (`stopped`) or that it shows nothing (`undrawn`),
 * in its own words, reads Stopped or Nothing drawn, so the header and the view's notice
 * tell one story. Stopped outranks a kept last picture.
 */
export function McpAppPaintStatus({
  ready,
  paint,
  undrawn = null,
  stopped = null,
}: {
  ready: boolean;
  paint: PaintVerdict;
  undrawn?: string | null;
  stopped?: string | null;
}) {
  if (!ready) return <ClioStatus label={t`Loading`} value="running" />;
  if (stopped !== null)
    return (
      <ClioStatus
        detail={stopped || t`The view's service stopped. What it shows no longer changes.`}
        label={t`Stopped`}
        value="degraded"
      />
    );
  if (undrawn !== null)
    return (
      <ClioStatus
        detail={undrawn || t`The view loaded but has drawn nothing.`}
        label={t`Nothing drawn`}
        value="degraded"
      />
    );
  if (paint === 'pending') return <ClioStatus label={t`Drawing`} value="running" />;
  if (paint === 'blank')
    return (
      <ClioStatus
        detail={t`The view loaded but has drawn nothing.`}
        label={t`Nothing drawn`}
        value="degraded"
      />
    );
  return <ClioStatus label={t`Ready`} value="succeeded" />;
}

/** Over a view that loaded but drew nothing: say so, and offer the reload. */
export function McpAppBlankNotice({ onReload }: { onReload: () => void }) {
  return (
    <div
      className="relative z-10 flex flex-wrap items-center gap-2 border-b bg-background px-3 py-2 text-xs text-muted-foreground"
      data-mcp-app-blank
      role="status"
    >
      <span className="min-w-0 flex-1">
        {t`The view loaded but has drawn nothing. It may need more room: reload it, or open it in a wider panel.`}
      </span>
      <Button onClick={onReload} size="sm" type="button" variant="outline">
        <RefreshIcon aria-hidden="true" />
        {t`Reload view`}
      </Button>
    </div>
  );
}
