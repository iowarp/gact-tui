import type { Session } from '@clio/core/v3';
import { CheckIcon, ChevronDownIcon, Link2Icon, MessageSquareIcon } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@clio/view-kit/react/command';
import { Popover, PopoverContent, PopoverTrigger } from '@clio/view-kit/react/popover';
import { sessionInteractionAt } from '@/lib/recent-sessions';
import { isManagedChildSession } from '@/lib/session-state';
import { cn } from '@clio/view-kit/react/cn';
import { ConversationRoleIcon } from './conversation-family-label';
import { t } from '@lingui/core/macro';

/** Show search once a workspace has more than a handful of conversations. */
const SEARCH_THRESHOLD = 6;

function sessionLabel(session?: Session): string {
  return session?.title.trim() || t`Untitled conversation`;
}

export interface ConversationSessionChipProps {
  workspaceId: string;
  /** The conversation currently open in the main transcript. */
  openSessionId: string;
  /** The conversation this chip currently represents. */
  selectedSessionId: string;
  /** All known sessions in the workspace. */
  sessions: readonly Session[];
  /** Pick another conversation to inspect without leaving the open one. */
  onSelectSession: (sessionId: string) => void;
  /** Return to following whichever conversation is open. */
  onFollowOpen: () => void;
  className?: string;
}

/**
 * A conversation shown as a linked session chip with a workspace switcher:
 * clicking the name opens that conversation; the chevron switches which
 * conversation is shown here without changing the open transcript.
 */
export function ConversationSessionChip({
  workspaceId,
  openSessionId,
  selectedSessionId,
  sessions,
  onSelectSession,
  onFollowOpen,
  className,
}: ConversationSessionChipProps) {
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);

  const orderedSessions = useMemo(() => {
    const visible = sessions.filter(
      (item) =>
        item.workspace_id === workspaceId &&
        (!isManagedChildSession(item) ||
          item.id === selectedSessionId ||
          item.id === openSessionId),
    );
    return visible.sort((a, b) => {
      if (a.id === openSessionId) return -1;
      if (b.id === openSessionId) return 1;
      return sessionInteractionAt(b).localeCompare(sessionInteractionAt(a));
    });
  }, [openSessionId, selectedSessionId, sessions, workspaceId]);

  const selected = useMemo(
    () =>
      orderedSessions.find((item) => item.id === selectedSessionId) ??
      sessions.find((item) => item.id === selectedSessionId),
    [orderedSessions, selectedSessionId, sessions],
  );
  const label = sessionLabel(selected);
  const showingOther = selectedSessionId !== openSessionId;
  const targetWorkspaceId = selected?.workspace_id || workspaceId;
  const searchable = orderedSessions.length > SEARCH_THRESHOLD;

  const openConversation = () => {
    if (!targetWorkspaceId || !selectedSessionId) return;
    void navigate(
      `/workspaces/${encodeURIComponent(targetWorkspaceId)}/sessions/${encodeURIComponent(selectedSessionId)}`,
    );
  };

  return (
    <div
      className={cn(
        'inline-flex h-6 min-w-0 max-w-full shrink items-center overflow-hidden rounded-md border border-border/80 bg-muted/45 text-meta text-foreground',
        showingOther && 'border-primary/45 bg-primary/8',
        className,
      )}
      data-slot="conversation-session-chip"
    >
      <button
        aria-label={t`Open conversation ${label}`}
        className="inline-flex h-full min-w-0 max-w-full flex-1 cursor-pointer items-center gap-1.5 px-2 text-left transition-colors hover:bg-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
        data-hint={showingOther ? t`Open ${label}` : label}
        onClick={openConversation}
        type="button"
      >
        {selected ? (
          <ConversationRoleIcon
            className="size-3.5 shrink-0 text-muted-foreground"
            session={selected}
          />
        ) : (
          <MessageSquareIcon
            aria-hidden="true"
            className="size-3.5 shrink-0 text-muted-foreground"
          />
        )}
        <span className="min-w-0 truncate font-medium">{label}</span>
      </button>
      <Popover modal open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <button
            aria-label={t`Switch conversation shown in Agent window`}
            className="inline-flex h-full w-6 shrink-0 cursor-pointer items-center justify-center border-l border-border/70 text-muted-foreground transition-colors hover:bg-hover hover:text-foreground aria-expanded:bg-hover aria-expanded:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
            data-hint={t`Show another conversation’s agent`}
            type="button"
          >
            <ChevronDownIcon aria-hidden="true" className="size-3" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          aria-label={t`Workspace conversations`}
          className="w-[min(22rem,calc(100vw-2rem))] p-0"
        >
          <Command label={t`Workspace conversations`}>
            {searchable ? (
              <CommandInput
                aria-label={t`Search conversations`}
                placeholder={t`Search conversations…`}
              />
            ) : null}
            <CommandList className="max-h-[min(20rem,60dvh)]">
              <CommandEmpty>{t`No matching conversations.`}</CommandEmpty>
              {showingOther ? (
                <>
                  <CommandGroup>
                    <CommandItem
                      className="cursor-pointer gap-2 py-2"
                      onSelect={() => {
                        onFollowOpen();
                        setOpen(false);
                      }}
                      value="__follow_open_conversation__"
                    >
                      <Link2Icon
                        aria-hidden="true"
                        className="size-3.5 shrink-0 text-primary"
                      />
                      <span className="min-w-0 flex-1 truncate font-medium text-primary">
                        {t`Follow the open conversation`}
                      </span>
                    </CommandItem>
                  </CommandGroup>
                  <div className="mx-1 my-1 h-px bg-border" role="separator" />
                </>
              ) : null}
              <CommandGroup heading={t`Conversations in this workspace`}>
                {orderedSessions.map((item) => {
                  const itemTitle = sessionLabel(item);
                  const isSelected = item.id === selectedSessionId;
                  const isOpen = item.id === openSessionId;
                  return (
                    <CommandItem
                      className="cursor-pointer items-center gap-2 py-2"
                      data-hint={itemTitle}
                      key={item.id}
                      keywords={[itemTitle]}
                      onSelect={() => {
                        if (item.id === openSessionId) onFollowOpen();
                        else onSelectSession(item.id);
                        setOpen(false);
                      }}
                      value={`${itemTitle} ${item.id}`}
                    >
                      <ConversationRoleIcon
                        className="size-3.5 shrink-0 text-muted-foreground"
                        session={item}
                      />
                      <span className="min-w-0 flex-1 truncate">{itemTitle}</span>
                      {isOpen ? (
                        <span className="shrink-0 text-caption text-muted-foreground">
                          {t`Open`}
                        </span>
                      ) : null}
                      {isSelected ? (
                        <CheckIcon
                          aria-hidden="true"
                          className="size-3.5 shrink-0 text-primary"
                        />
                      ) : null}
                    </CommandItem>
                  );
                })}
              </CommandGroup>
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  );
}
