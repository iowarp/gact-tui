import type { Message } from '@clio/core/v3';
import { PaperclipIcon } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { create } from 'zustand';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Textarea } from '@/components/ui/textarea';
import { useSentWith } from '@/hooks/use-sent-with';
import {
  isPersonsMessage,
  messageAttachments,
  messageComments,
  messagePrompt,
  messageText,
} from '@/lib/composer-prompt';
import { Button } from '@clio/view-kit/react/button';
import { IconButton } from '@clio/view-kit/react/icon-button';
import { EditIcon } from '@clio/view-kit/react/icon-vocabulary';
import { ph, t } from '@lingui/core/macro';

/** Sends `text` in place of `message`; rejects when the conversation was not rewound. */
export type EditMessage = (message: Message, text: string) => Promise<unknown>;

/**
 * The message being edited and its text so far. One at a time, and held outside the row: a
 * long conversation unmounts the rows that scroll out of view.
 */
const useMessageEdit = create<{ id?: string; text: string }>(() => ({ text: '' }));
const stopEditing = () => useMessageEdit.setState({ id: undefined, text: '' });

/** Edit, on a message the person sent that is a turn of its own. */
export function EditMessageAction({
  message,
  offered,
  unavailable,
}: {
  message: Message;
  offered: boolean;
  /** Why it cannot be used now. */
  unavailable?: string;
}) {
  // A message that steered a running reply stands inside that reply, which would stay.
  if (!offered || message.metadata?.steer_delivery || !isPersonsMessage(message)) return null;
  return (
    <IconButton
      disabledReason={unavailable}
      icon={<EditIcon aria-hidden="true" />}
      label={t`Edit message`}
      onClick={() => useMessageEdit.setState({ id: message.id, text: messageText(message) })}
      size="sm"
      type="button"
    />
  );
}

/** The editor of a message the person sent, while they edit it. */
export function MessageEditor({
  message,
  onEdit,
  unavailable,
}: {
  message: Message;
  onEdit?: EditMessage;
  unavailable?: string;
}) {
  const editing = useMessageEdit((state) => state.id === message.id);
  if (!editing || !onEdit) return null;
  return <MessageEditorForm message={message} onEdit={onEdit} unavailable={unavailable} />;
}

function MessageEditorForm({
  message,
  onEdit,
  unavailable,
}: {
  message: Message;
  onEdit: EditMessage;
  unavailable?: string;
}) {
  const text = useMessageEdit((state) => state.text);
  const [confirming, setConfirming] = useState(false);
  const [replacing, setReplacing] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const attachments = messageAttachments(message);
  const sent = useSentWith(message);
  const named = sent.data?.change(messagePrompt(message, '')).references;
  const carried = [
    // A folder is stored as its index file, and known by its own name.
    ...attachments.map(
      ({ id, label }) =>
        named?.find(({ reference }) => reference.id === id)?.reference.label ?? label,
    ),
    ...messageComments(message).map(({ label }) => label),
  ];
  const sendable = Boolean(text.trim() || carried.length) && !unavailable && !sent.isPending;
  useEffect(() => {
    const element = field.current;
    element?.focus();
    element?.setSelectionRange(element.value.length, element.value.length);
  }, []);
  const ask = () => {
    if (sendable) setConfirming(true);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      stopEditing();
      return;
    }
    if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    if (!event.repeat) ask();
  };
  const send = () => {
    setReplacing(true);
    onEdit(message, text.trim()).then(stopEditing, () => {
      // Nothing was removed and the reason was shown; the edit stays open.
      setReplacing(false);
      setConfirming(false);
    });
  };
  return (
    <div
      className="peer mb-2 ml-auto w-full max-w-full rounded-[12px] border border-input bg-composer p-2 sm:max-w-[72%]"
      data-slot="message-editor"
    >
      <Textarea
        aria-label={t`Edit message`}
        className="max-h-[40dvh] min-h-10 resize-none border-0 bg-transparent p-1 shadow-none md:text-ui focus-visible:ring-0 dark:bg-transparent"
        onChange={(event) => useMessageEdit.setState({ text: event.target.value })}
        onKeyDown={onKeyDown}
        ref={field}
        value={text}
      />
      {carried.length ? (
        <p className="flex min-w-0 items-center gap-1.5 px-1 pt-1 text-label text-muted-foreground">
          <PaperclipIcon aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="[overflow-wrap:anywhere]">
            {t`Sent with it: ${ph({ names: carried.join(', ') })}`}
          </span>
        </p>
      ) : null}
      <div role="status">
        {sent.data?.problems.map((problem) => (
          <p
            className="px-1 pt-1 text-label text-muted-foreground [overflow-wrap:anywhere]"
            key={problem}
          >
            {problem}
          </p>
        ))}
      </div>
      <div className="flex items-center justify-end gap-2 pt-1.5">
        {unavailable ? (
          <span className="min-w-0 flex-1 px-1 text-label text-muted-foreground" role="status">
            {unavailable}
          </span>
        ) : null}
        <Button onClick={stopEditing} size="sm" type="button" variant="ghost">{t`Cancel`}</Button>
        <Button disabled={!sendable} onClick={ask} size="sm" type="button">{t`Send`}</Button>
      </div>
      <AlertDialog onOpenChange={setConfirming} open={confirming}>
        <AlertDialogContent
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            field.current?.focus();
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>{t`Send the edited message?`}</AlertDialogTitle>
            <AlertDialogDescription>
              {t`This message and everything after it are removed from this conversation, and the edited one is sent in their place. Files and artifacts already created or edited are kept, and commands that ran are not undone.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={replacing}>{t`Cancel`}</AlertDialogCancel>
            <AlertDialogAction
              // Enter asked; Enter answers. Holding it down does not.
              autoFocus
              disabled={replacing}
              onClick={(event) => {
                event.preventDefault();
                send();
              }}
              onKeyDown={(event) => {
                if (event.repeat) event.preventDefault();
              }}
              variant="destructive"
            >
              {replacing ? t`Sending…` : t`Remove and send`}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
