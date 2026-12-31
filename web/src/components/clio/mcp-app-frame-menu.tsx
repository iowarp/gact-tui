import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@clio/view-kit/react/dropdown-menu';
import { Button } from '@clio/view-kit/react/button';
import { MoreIcon, RefreshIcon } from '@clio/view-kit/react/icon-vocabulary';
import type { PaintVerdict, ReportedPaint } from './mcp-app-first-paint';
import type { McpAppLinkStatus } from './mcp-app-link';
import { MenuRow } from './primitives/menu-row';
import { ClioStatus } from '@clio/view-kit/react/status';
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
 * The header's state, in words: loading, stopped, drawing, or ready. A view that reports
 * its own state (`reported`) is believed and never overridden by the host's pixel probe:
 * `stopped` reads Stopped, `drawing` reads Drawing with the view's own words as detail,
 * and `drawn` reads Ready. For a view that reports nothing, the header stays Drawing
 * while the host keeps checking and becomes Ready once something is drawn.
 */
export function McpAppPaintStatus({
  ready,
  paint,
  reported = null,
}: {
  ready: boolean;
  paint: PaintVerdict;
  reported?: ReportedPaint | null;
}) {
  if (!ready) return <ClioStatus label={t`Loading`} value="running" />;
  if (reported) {
    if (reported.state === 'stopped')
      return (
        <ClioStatus
          detail={reported.detail || t`The view's service stopped. What it shows no longer changes.`}
          label={t`Stopped`}
          value="degraded"
        />
      );
    if (reported.state === 'drawing')
      return (
        <ClioStatus detail={reported.detail || undefined} label={t`Drawing`} value="running" />
      );
    return <ClioStatus label={t`Ready`} value="succeeded" />;
  }
  if (paint === 'pending') return <ClioStatus label={t`Drawing`} value="running" />;
  if (paint === 'waiting')
    return <ClioStatus detail={t`Nothing drawn yet.`} label={t`Drawing`} value="running" />;
  return <ClioStatus label={t`Ready`} value="succeeded" />;
}

/** Over a view that reports no state and has not drawn yet: state what is observed and offer reload as an option. */
export function McpAppBlankNotice({ onReload }: { onReload: () => void }) {
  return (
    <div
      className="relative z-10 flex flex-wrap items-center gap-2 border-b bg-background px-3 py-2 text-xs text-muted-foreground"
      data-mcp-app-waiting
      role="status"
    >
      <span className="min-w-0 flex-1">
        {t`Nothing drawn yet. You can keep waiting or reload the view.`}
      </span>
      <Button onClick={onReload} size="sm" type="button" variant="outline">
        <RefreshIcon aria-hidden="true" />
        {t`Reload view`}
      </Button>
    </div>
  );
}
