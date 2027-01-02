import type { Message, WorkspaceResource } from '@clio/core/v3';
import { ArrowUpRightIcon, HistoryIcon, LoaderCircleIcon, PaperclipIcon } from 'lucide-react';
import { memo, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { toast } from 'sonner';
import {
  Command,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from '@clio/view-kit/react/command';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { DeleteIcon, SaveIcon } from '@clio/view-kit/react/icon-vocabulary';
import { formatDateTime } from '@clio/view-kit/react/locale-format';
import { Popover, PopoverContent, PopoverTrigger } from '@clio/view-kit/react/popover';
import { useSentMessages } from '@/hooks/use-sent-messages';
import { useRepository } from '@/hooks/use-repository';
import { promptAttachments, sentAttachments } from '@/lib/attachment-summary';
import { messageText } from '@/lib/composer-prompt';
import { isSourceAttachment, withReferenceMentions } from '@/lib/composer-reference-domain';
import { deleteSavedPrompt, useSavedPrompts, type SavedPrompt } from '@/lib/composer-saved-prompts';
import { connectionScope } from '@/lib/connection-scope';
import { settleReleases } from '@/lib/kept-attachments';
import { useConnectionSettings } from '@/providers/connection-provider';
import { followTranscriptLink } from '@/lib/inline-question';
import { useShortcut, useShortcutPresentation } from '@/lib/shortcuts/hooks';
import { plural, t } from '@lingui/core/macro';

/** Messages shown before earlier parts of the conversation are read by themselves. */
const ENOUGH_MESSAGES = 10;

interface ComposerPromptListProps {
  sessionId?: string;
  /** The workspace's uploaded files and attached folders, to tell one from the other. */
  resources: readonly WorkspaceResource[];
  /** Whether the composer holds something Ctrl+S would save; read as the list opens. */
  canSave: () => boolean;
  onSave: () => void;
  onTakeMessage: (message: Message) => void;
  onTakeSaved: (prompt: SavedPrompt) => void;
  onReturnFocus: () => void;
}

/**
 * Your prompts: the ones the person saved, offered in every conversation, then the
 * messages they sent in this one, newest first. Picking one puts it in the composer.
 */
export const ComposerPromptList = memo(function ComposerPromptList(props: ComposerPromptListProps) {
  const [open, setOpen] = useState(false);
  // Going to a message leaves focus there; any other way out returns to the editor.
  const leaving = useRef(false);
  useShortcut('prompt-list', () => setOpen((shown) => !shown), { allowInTextField: true });
  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger asChild>
        <IconButton
          className="aria-expanded:bg-hover"
          icon={<HistoryIcon />}
          label={t`Your prompts`}
          shortcut="prompt-list"
          shortcutSide="above-icon"
          size="toolbar"
          tooltipQuiet={open}
          tooltipSide="top"
          type="button"
        />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label={t`Your prompts`}
        className="w-[min(32rem,calc(100vw-1rem))] p-0"
        collisionPadding={8}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          if (!leaving.current) props.onReturnFocus();
          leaving.current = false;
        }}
        side="top"
      >
        <PromptRows
          {...props}
          close={(toMessage) => {
            leaving.current = Boolean(toMessage);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
});

function PromptRows({
  canSave,
  close,
  onSave,
  onTakeMessage,
  onTakeSaved,
  resources,
  sessionId = '',
}: ComposerPromptListProps & { close: (toMessage?: boolean) => void }) {
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState('');
  const [savable] = useState(canSave);
  const saveKeys = useShortcutPresentation('save-draft')?.text;
  const saved = useSavedPrompts();
  const repository = useRepository();
  const connection = connectionScope(useConnectionSettings().settings);
  const { messages, pages } = useSentMessages(sessionId);
  const needle = query.trim().toLocaleLowerCase();
  const matches = (text: string) => !needle || text.toLocaleLowerCase().includes(needle);
  const savedRows = saved
    .map((prompt) => ({
      prompt,
      text:
        withReferenceMentions(
          prompt.text,
          prompt.references.filter(({ reference }) => !isSourceAttachment(reference)),
        ).trim() || savedAttachmentNames(prompt),
    }))
    .filter(({ text }) => matches(text));
  const sentRows = messages
    .map((message) => ({ message, text: messageText(message) || attachmentNames(message) }))
    .filter(({ text }) => matches(text));

  // A search reads the whole conversation, and a short list reads on until it is useful.
  const { fetchNextPage, hasNextPage, isError, isFetching } = pages;
  const readOn =
    hasNextPage && !isFetching && !isError && (needle !== '' || messages.length < ENOUGH_MESSAGES);
  useEffect(() => {
    if (readOn) void fetchNextPage();
  }, [fetchNextPage, readOn]);

  const remove = (prompt: SavedPrompt) => {
    const deletion = deleteSavedPrompt(prompt.id);
    if (!deletion) {
      toast.error(t`The saved prompt was not deleted`);
      return;
    }
    // Its uploads leave the workspace once the person can no longer put it back.
    const release = () => {
      deletion.settle();
      void settleReleases(repository, connection);
    };
    toast.success(t`Saved prompt deleted`, {
      action: { label: t`Undo`, onClick: deletion.putBack },
      onAutoClose: release,
      onDismiss: release,
    });
  };

  const nothing = !savedRows.length && !sentRows.length;
  const reading = Boolean(sessionId) && isFetching;
  return (
    <Command
      className="p-0"
      label={t`Your prompts`}
      onValueChange={setSelected}
      shouldFilter={false}
      value={selected}
    >
      <CommandInput
        aria-label={t`Search your prompts`}
        onValueChange={setQuery}
        placeholder={t`Search your prompts…`}
        value={query}
      />
      <CommandList className="clio-scrollbar max-h-[min(24rem,55dvh)] p-1">
        {savable && !needle ? (
          <CommandItem
            onSelect={() => {
              onSave();
              close();
            }}
            value="save"
          >
            <SaveIcon aria-hidden="true" className="text-muted-foreground" />
            {t`Save what you are writing for later`}
            {saveKeys ? <CommandShortcut>{saveKeys}</CommandShortcut> : null}
          </CommandItem>
        ) : null}
        {savedRows.length ? (
          <CommandGroup heading={t`Saved prompts`}>
            {savedRows.map(({ prompt, text }) => (
              <PromptRow
                action={
                  <RowAction
                    icon={<DeleteIcon />}
                    label={t`Delete saved prompt`}
                    onClick={() => remove(prompt)}
                    reachable={selected === prompt.id}
                  />
                }
                at={prompt.saved_at}
                attached={promptAttachments(prompt)}
                key={prompt.id}
                onSelect={() => {
                  onTakeSaved(prompt);
                  close();
                }}
                text={text}
                value={prompt.id}
              />
            ))}
          </CommandGroup>
        ) : null}
        {sentRows.length ? (
          <CommandGroup heading={t`Sent in this conversation`}>
            {sentRows.map(({ message, text }) => (
              <PromptRow
                action={
                  <RowAction
                    icon={<ArrowUpRightIcon />}
                    label={t`Go to this message`}
                    onClick={() => {
                      close(true);
                      followTranscriptLink(
                        `#message-${encodeURIComponent(shownIn(message))}?at=${encodeURIComponent(message.created_at)}`,
                      );
                    }}
                    reachable={selected === message.id}
                  />
                }
                at={message.created_at}
                attached={sentAttachments(message, resources)}
                key={message.id}
                onSelect={() => {
                  onTakeMessage(message);
                  close();
                }}
                text={text}
                value={message.id}
              />
            ))}
          </CommandGroup>
        ) : null}
        {hasNextPage && !needle && !reading ? (
          <CommandItem onSelect={() => void fetchNextPage()} value="earlier">
            <HistoryIcon aria-hidden="true" className="text-muted-foreground" />
            {t`Show earlier messages`}
          </CommandItem>
        ) : null}
        {nothing && !reading && !hasNextPage ? (
          <p className="px-3 py-4 text-ui text-muted-foreground" role="status">
            {needle
              ? t`None of your prompts has these words.`
              : t`Messages you send here, and prompts you save, are listed here.`}
          </p>
        ) : null}
        {isError ? (
          <div
            className="flex items-center gap-2 px-3 py-2 text-ui text-muted-foreground"
            role="alert"
          >
            <span className="min-w-0 flex-1">{t`Earlier messages could not be read.`}</span>
            <button
              className="text-foreground underline"
              onClick={() => void fetchNextPage()}
              type="button"
            >{t`Try again`}</button>
          </div>
        ) : null}
      </CommandList>
      <p
        className="flex h-7 items-center gap-1.5 border-t px-3 text-label text-muted-foreground"
        role="status"
      >
        {reading ? (
          <>
            <LoaderCircleIcon aria-hidden="true" className="size-3 motion-safe:animate-spin" />
            {t`Reading earlier messages…`}
          </>
        ) : (
          plural(savedRows.length + sentRows.length, { one: '# prompt', other: '# prompts' })
        )}
      </p>
    </Command>
  );
}

/** The row that shows it: a message that steered a running reply stands inside that reply. */
function shownIn(message: Message): string {
  const delivery = message.metadata?.steer_delivery as
    | { assistant_message_id?: string }
    | undefined;
  return delivery?.assistant_message_id ?? message.id;
}

/** What a saved prompt without words carries, by name. */
const savedAttachmentNames = ({ comments, files, references }: SavedPrompt): string =>
  [
    ...references.map(({ reference }) => reference.label),
    ...files.map(({ name }) => name),
    ...comments.map(({ title }) => title),
  ]
    .filter(Boolean)
    .join(', ');

/** What a message without words carried, by name. */
function attachmentNames(message: Message): string {
  return message.blocks
    .flatMap((block) =>
      block.type === 'resource'
        ? [block.name]
        : block.type === 'context_reference' || block.type === 'routing'
          ? [block.label]
          : [],
    )
    .join(', ');
}

/** One prompt: its first lines, when it was written, and what else can be done with it. */
function PromptRow({
  action,
  at,
  attached,
  onSelect,
  text,
  value,
}: {
  action: ReactNode;
  at: string;
  /** What comes with it, in words. */
  attached: string;
  onSelect: () => void;
  text: string;
  value: string;
}) {
  return (
    <CommandItem
      // The check mark of a menu choice has no meaning here.
      className="items-start py-1.5 [&>svg:last-child]:hidden"
      onSelect={onSelect}
      value={value}
    >
      <span className="min-w-0 flex-1">
        <span className="line-clamp-2 whitespace-pre-line [overflow-wrap:anywhere]">
          {text.trim()}
        </span>
        <span className="flex flex-wrap items-center gap-x-3 text-label text-muted-foreground">
          <time dateTime={at}>{formatDateTime(at)}</time>
          {attached ? (
            <span className="flex min-w-0 items-center gap-1">
              <PaperclipIcon aria-hidden="true" className="size-3 shrink-0" />
              {attached}
            </span>
          ) : null}
        </span>
      </span>
      {action}
    </CommandItem>
  );
}

/** A row's second action; Tab reaches the one of the highlighted row. */
function RowAction({
  icon,
  label,
  onClick,
  reachable,
}: {
  icon: ReactNode;
  label: string;
  onClick: () => void;
  reachable: boolean;
}) {
  return (
    <IconButton
      icon={icon}
      label={label}
      onClick={(event) => {
        event.stopPropagation();
        onClick();
      }}
      onKeyDown={(event: KeyboardEvent) => {
        // The list would take Enter as picking the row.
        if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
      }}
      size="sm"
      tabIndex={reachable ? 0 : -1}
      type="button"
    />
  );
}
