import { t } from '@lingui/core/macro';
import { MessageSquareIcon } from 'lucide-react';
import { useState } from 'react';
import { Tooltip, TooltipContent, TooltipTrigger } from '@clio/view-kit/react/tooltip';
import { cn } from '@clio/view-kit/react/cn';
import { DEFAULT_WORKSPACE_ID } from '@/lib/workspace-labels';
import { useConnectionSettings } from '@/providers/connection-provider';
import { useWorkspaceAppearance, workspaceColour, workspaceIcon } from './settings-folders-model';

/**
 * A workspace's mark: the icon and colour chosen on its Folders page, or the
 * ones derived from its id until someone picks them.
 */
export function WorkspaceMark({ id, className }: { id: string; className?: string }) {
  const { settings } = useConnectionSettings();
  const { appearance } = useWorkspaceAppearance(settings.endpoint, id);
  const { Icon } = workspaceIcon(appearance.icon);
  return (
    <Icon
      aria-hidden="true"
      className={cn('size-4 shrink-0', workspaceColour(appearance.colour).text, className)}
    />
  );
}

/** The top bar's crumb icon: a chat bubble for Conversations, otherwise the workspace's mark. */
export function WorkspaceCrumbMark({ id }: { id: string }) {
  return id === DEFAULT_WORKSPACE_ID ? (
    <MessageSquareIcon aria-hidden="true" className="size-4 shrink-0" />
  ) : (
    <WorkspaceMark id={id} />
  );
}
/**
 * A pinned conversation's mark: its workspace's icon in its colour (a muted
 * bubble for loose conversations). Hovering it names the workspace in a tag
 * tinted in that colour; `onTagChange` lets the row hide its own hover meanwhile.
 */
export function WorkspaceTagMark({
  id,
  name,
  onTagChange,
}: {
  id: string;
  name: string;
  onTagChange?: (open: boolean) => void;
}) {
  const { settings } = useConnectionSettings();
  const { appearance } = useWorkspaceAppearance(settings.endpoint, id);
  const [open, setOpen] = useState(false);
  const loose = id === DEFAULT_WORKSPACE_ID;
  const { Icon } = workspaceIcon(appearance.icon);
  const colour = workspaceColour(appearance.colour);
  const change = (next: boolean) => {
    setOpen(next);
    onTagChange?.(next);
  };
  return (
    <Tooltip onOpenChange={change} open={open}>
      <TooltipTrigger asChild>
        <span
          className="relative z-10 grid size-4 shrink-0 place-items-center"
          data-slot="workspace-tag-mark"
        >
          {loose ? (
            <MessageSquareIcon aria-hidden="true" className="size-4 text-muted-foreground" />
          ) : (
            <Icon aria-hidden="true" className={cn('size-4', colour.text)} />
          )}
        </span>
      </TooltipTrigger>
      <TooltipContent
        className={cn(
          'border font-medium',
          loose ? 'border-border bg-popover text-muted-foreground' : colour.tag,
        )}
        data-slot="workspace-tag"
        side="right"
        sideOffset={4}
      >
        {loose ? t`Conversations` : name}
      </TooltipContent>
    </Tooltip>
  );
}
