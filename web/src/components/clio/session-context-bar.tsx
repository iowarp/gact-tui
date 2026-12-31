import type { Session } from '@clio/core/v3';
import { ArrowLeftIcon, ChevronDownIcon, ChevronRightIcon } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { HeaderIconButton, NamedTooltip } from '@/components/clio/primitives/icon-button';
import { MoreIcon } from '@clio/view-kit/react/icon-vocabulary';
import { canForkSession } from '@/lib/session-state';
import { ClioSessionActions } from './session-actions';
import { ClioDownloadsButton } from './downloads-button';
import type { ClioSessionActionsProps } from './session-actions';
import { WorkspaceCrumbMark } from './workspace-mark';
import { BehaviorModeChip } from './behavior-mode-chip';
import { t, ph } from '@lingui/core/macro';

const PluginActivityWindow = lazy(() =>
  import('./plugin-activity').then((module) => ({ default: module.PluginActivityWindow })),
);

export interface ClioSessionContextBarProps {
  session?: Session;
  parentSession?: Session;
  workspaceLabel?: string;
  /** The breadcrumb's workspace name opens the workspace. */
  onOpenWorkspace?: () => void;
  actionsPending: boolean;
  management?: ClioSessionActionsProps['management'];
  onCompact: () => Promise<void>;
  onFork: () => Promise<void>;
  /** Secondary escape hatch: opens the workspace in the OS's own terminal
   * app instead of the embedded tab. */
  onOpenSystemTerminal?: () => Promise<void>;
  onShare: (ttlSeconds: number) => Promise<string>;
  onReturnToParent: (session: Session) => void;
  onUndo: () => Promise<void>;
}

export function ClioSessionContextBar({
  session,
  parentSession,
  workspaceLabel,
  onOpenWorkspace,
  actionsPending,
  management,
  onCompact,
  onFork,
  onOpenSystemTerminal,
  onShare,
  onReturnToParent,
  onUndo,
}: ClioSessionContextBarProps) {
  const title = session?.title ?? t`Session unavailable`;
  const [activity, setActivity] = useState(false);
  return (
    <div className="flex min-w-0 items-center gap-1.5 overflow-hidden">
      {parentSession ? (
        <HeaderIconButton
          icon={<ArrowLeftIcon />}
          label={t`Return to parent conversation ${ph({ title: parentSession.title })}`}
          onClick={() => onReturnToParent(parentSession)}
        />
      ) : null}
      <nav aria-label={t`Breadcrumb`} className="flex min-w-0 flex-1 items-center gap-0.5 text-ui">
        {workspaceLabel ? (
          <>
            {/* Spec narrow order: on phones the top bar drops the workspace crumb, so the title gets the width. */}
            <NamedTooltip align="start" label={t`Open ${workspaceLabel}`}>
              <button
                className="flex h-7 max-w-44 shrink-0 items-center gap-1.5 rounded-[6px] px-1.5 whitespace-nowrap text-muted-foreground outline-none hover:bg-hover hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring disabled:hover:bg-transparent max-md:max-w-28 max-sm:hidden"
                data-truncation-hint="off"
                disabled={!onOpenWorkspace}
                onClick={onOpenWorkspace}
                type="button"
              >
                {session ? <WorkspaceCrumbMark id={session.workspace_id} /> : null}
                <span className="truncate">{workspaceLabel}</span>
              </button>
            </NamedTooltip>
            <ChevronRightIcon
              aria-hidden="true"
              className="size-3 shrink-0 text-faint max-sm:hidden"
            />
          </>
        ) : null}
        <h1 aria-label={title} className="flex min-w-0">
          <ClioSessionActions
            disabled={!session || actionsPending}
            management={management}
            onCompact={onCompact}
            onFork={canForkSession(session) ? onFork : undefined}
            onOpenSystemTerminal={onOpenSystemTerminal}
            onPluginActivity={session ? () => setActivity(true) : undefined}
            onShare={onShare}
            onUndo={onUndo}
            title={session?.title ?? t`session`}
            triggerTooltip={
              session?.branch
                ? t`Rename, pin, fork, archive. Branch ${ph({ branch: session.branch })}`
                : t`Rename, pin, fork, archive`
            }
            more={({ disabled }) => (
              <HeaderIconButton
                disabled={disabled}
                icon={<MoreIcon />}
                label={t`Conversation menu`}
                shortcut="conversation-menu"
              />
            )}
            trigger={({ disabled }) => (
              <button
                aria-label={
                  session?.title
                    ? t`Actions for ${ph({ title: session.title })}`
                    : t`Actions for session`
                }
                className="flex h-7 min-w-0 items-center gap-1 rounded-[6px] px-1.5 font-semibold outline-none hover:bg-hover focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50 aria-expanded:bg-hover"
                data-truncation-hint="off"
                disabled={disabled}
                type="button"
              >
                <span className="min-w-0 truncate">{title}</span>
                <ChevronDownIcon
                  aria-hidden="true"
                  className="size-3.5 shrink-0 text-muted-foreground"
                />
              </button>
            )}
          />
        </h1>
      </nav>
      {session ? (
        <BehaviorModeChip onOpen={() => setActivity(true)} sessionId={session.id} />
      ) : null}
      <ClioDownloadsButton />
      {session && activity ? (
        <Suspense fallback={null}>
          <PluginActivityWindow onOpenChange={setActivity} open sessionId={session.id} />
        </Suspense>
      ) : null}
    </div>
  );
}
