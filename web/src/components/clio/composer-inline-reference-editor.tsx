import type { WorkspaceReference } from '@clio/core/v3';
import {
  forwardRef,
  useEffect,
  useLayoutEffect,
  useRef,
  type ClipboardEvent,
  type FormEvent,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { usePromptInputAttachments } from '@/components/ai-elements/prompt-input';
import { REFERENCE_TOKEN_MAX_WIDTH } from '@/lib/runtime-limits';
import { cn } from '@/lib/utils';
import { COMPOSER_ATTACHMENT_MAX_BYTES, pastedTextFile } from '@/lib/composer-paste';
import { usePasteSourceThreshold } from '@/providers/appearance-provider';
import {
  referenceKindLabel,
  workspaceReferenceIdentity,
  type InlineReferenceSelection,
} from '@/lib/composer-reference-domain';
import { collectPlainText, editorCaretOffset, focusEditorAtOffset } from './composer-editor-model';
import { useActiveOption } from './composer-reference-controller-active-option';
import { StableInput } from './primitives/stable-input';
import { t, ph } from '@lingui/core/macro';

interface ComposerInlineReferenceEditorProps {
  /**
   * DOM id of the option the popover has highlighted. The editor keeps focus
   * while the person arrows through the list, so this is what tells a screen
   * reader which suggestion Enter would take. A menu that publishes its own
   * highlight (see `publishActiveOption`) needs no prop: the editor follows it.
   */
  activeOptionId?: string;
  className?: string;
  disabled?: boolean;
  attachmentsEnabled?: boolean;
  /** Whether a suggestion popover this editor controls is showing. */
  expanded: boolean;
  /**
   * Where the caret sits in the plain text, reported whenever it moves. The
   * picker takes focus away from the editor, so the insertion point has to be
   * remembered before that happens rather than read back afterwards.
   */
  onCaretChange?: (offset: number | undefined) => void;
  onChange: (value: string) => void;
  onKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
  onOpenReference?: (reference: WorkspaceReference) => void;
  onReferencesChange: (references: InlineReferenceSelection[]) => void;
  placeholder: string;
  /** Accessible name when it should differ from the placeholder. */
  ariaLabel?: string;
  /**
   * DOM id of the popup this editor controls. `combobox` requires
   * `aria-controls`, so the id is stable whether or not the popup is mounted;
   * assistive technology only follows it while `aria-expanded` is true.
   */
  popoverId: string;
  references: readonly InlineReferenceSelection[];
  value: string;
}

function modelSignature(value: string, references: readonly InlineReferenceSelection[]): string {
  return JSON.stringify([
    value,
    references.map(({ offset, reference }) => [workspaceReferenceIdentity(reference), offset]),
  ]);
}

function appendToken(root: HTMLDivElement, selection: InlineReferenceSelection): void {
  const identity = workspaceReferenceIdentity(selection.reference);
  const token = document.createElement('span');
  token.className =
    'mx-0.5 inline-flex items-center gap-1 align-baseline rounded-md bg-secondary px-1.5 py-0.5 text-sm text-secondary-foreground';
  token.style.maxWidth = REFERENCE_TOKEN_MAX_WIDTH;
  token.contentEditable = 'false';
  token.dataset.referenceToken = identity;

  const open = document.createElement('button');
  open.className =
    'min-w-0 truncate font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
  open.dataset.referenceOpen = identity;
  open.setAttribute(
    'aria-label',
    t`Open ${ph({ kind: referenceKindLabel(selection.reference.kind) })} ${ph({ label: selection.reference.label })}`,
  );
  open.dataset.hint = [selection.reference.label, selection.reference.detail]
    .filter(Boolean)
    .join(' — ');
  open.type = 'button';
  open.textContent = `@${selection.reference.label}`;

  const remove = document.createElement('button');
  remove.className =
    'shrink-0 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
  remove.dataset.referenceRemove = identity;
  remove.setAttribute('aria-label', `Remove ${selection.reference.label}`);
  remove.type = 'button';
  remove.textContent = '×';

  token.append(open, remove);
  root.append(token);
}

function writeModel(
  root: HTMLDivElement,
  value: string,
  references: readonly InlineReferenceSelection[],
): void {
  root.replaceChildren();
  const ordered = references
    .map((selection, index) => ({ ...selection, index }))
    .sort((left, right) => left.offset - right.offset || left.index - right.index);
  let cursor = 0;
  for (const selection of ordered) {
    const offset = Math.max(cursor, Math.min(selection.offset, value.length));
    if (offset > cursor) root.append(document.createTextNode(value.slice(cursor, offset)));
    appendToken(root, selection);
    cursor = offset;
  }
  if (cursor < value.length) root.append(document.createTextNode(value.slice(cursor)));
}

function readModel(
  root: HTMLDivElement,
  references: readonly InlineReferenceSelection[],
): { references: InlineReferenceSelection[]; value: string } {
  const byIdentity = new Map(
    references.map((selection) => [workspaceReferenceIdentity(selection.reference), selection]),
  );
  const nextReferences: InlineReferenceSelection[] = [];
  const value = collectPlainText(root.childNodes, (identity, offset) => {
    const selection = byIdentity.get(identity);
    if (selection) nextReferences.push({ ...selection, offset });
  });
  return { references: nextReferences, value };
}

function sameReferences(
  left: readonly InlineReferenceSelection[],
  right: readonly InlineReferenceSelection[],
): boolean {
  return (
    left.length === right.length &&
    left.every(
      (selection, index) =>
        selection.offset === right[index]?.offset &&
        workspaceReferenceIdentity(selection.reference) ===
          workspaceReferenceIdentity(right[index]!.reference),
    )
  );
}

export const ComposerInlineReferenceEditor = forwardRef<
  HTMLDivElement,
  ComposerInlineReferenceEditorProps
>(function ComposerInlineReferenceEditor(
  {
    activeOptionId,
    ariaLabel,
    className,
    disabled = false,
    attachmentsEnabled = false,
    expanded,
    onCaretChange,
    onChange,
    onKeyDown,
    onOpenReference,
    onReferencesChange,
    placeholder,
    popoverId,
    references,
    value,
  },
  forwardedRef,
) {
  const attachments = usePromptInputAttachments();
  const pasteSourceThreshold = usePasteSourceThreshold();
  const localRef = useRef<HTMLDivElement | null>(null);
  const renderedSignature = useRef('');
  const publishedOptionId = useActiveOption(popoverId);

  useLayoutEffect(() => {
    const root = localRef.current;
    const signature = modelSignature(value, references);
    if (!root || renderedSignature.current === signature) return;
    writeModel(root, value, references);
    renderedSignature.current = signature;
  }, [references, value]);

  useEffect(() => {
    const reportSelection = () => {
      const offset = editorCaretOffset(localRef.current);
      // Moving into the picker must not erase the editor's last useful caret.
      // That remembered offset is where a reference chosen from the + menu is
      // inserted after the picker takes focus.
      //
      // The controller stores this in state, not a ref, because the mention
      // under the caret is derived during render — the popover has to open and
      // close as the caret crosses a mention it did not edit. That costs a
      // render per caret move inside the editor, which is bounded by the
      // composer subtree and only while a draft is being edited.
      if (offset !== undefined) onCaretChange?.(offset);
    };
    document.addEventListener('selectionchange', reportSelection);
    return () => document.removeEventListener('selectionchange', reportSelection);
  }, [onCaretChange]);

  const setRef = (element: HTMLDivElement | null) => {
    localRef.current = element;
    if (typeof forwardedRef === 'function') forwardedRef(element);
    else if (forwardedRef) forwardedRef.current = element;
  };

  const syncModel = (root: HTMLDivElement) => {
    const next = readModel(root, references);
    // Clearing the editor by hand leaves a stray <br> behind, which defeats
    // `:empty` and takes the placeholder with it. An empty model has an empty
    // DOM, so the placeholder returns whenever the draft is actually empty.
    if (!next.value && !next.references.length && root.childNodes.length) root.replaceChildren();
    renderedSignature.current = modelSignature(next.value, next.references);
    onChange(next.value);
    if (!sameReferences(next.references, references)) onReferencesChange(next.references);
  };

  const reportCaret = (root: HTMLDivElement) => onCaretChange?.(editorCaretOffset(root));

  const handleInput = (event: FormEvent<HTMLDivElement>) => {
    syncModel(event.currentTarget);
    reportCaret(event.currentTarget);
  };

  const handleClick = (event: MouseEvent<HTMLDivElement>) => {
    if (!(event.target instanceof Element)) return;
    const open = event.target.closest<HTMLButtonElement>('[data-reference-open]');
    const remove = event.target.closest<HTMLButtonElement>('[data-reference-remove]');
    const identity = open?.dataset.referenceOpen ?? remove?.dataset.referenceRemove;
    if (!identity) return;
    const selected = references.find(
      ({ reference }) => workspaceReferenceIdentity(reference) === identity,
    );
    if (!selected) return;
    if (remove) {
      onReferencesChange(
        references.filter(({ reference }) => workspaceReferenceIdentity(reference) !== identity),
      );
      window.requestAnimationFrame(() => {
        focusEditorAtOffset(localRef.current, selected.offset);
        onCaretChange?.(selected.offset);
      });
      return;
    }
    onOpenReference?.(selected.reference);
  };

  const handlePaste = (event: ClipboardEvent<HTMLDivElement>) => {
    if (disabled) return;
    const files = Array.from(event.clipboardData?.items ?? [])
      .filter((item) => item.kind === 'file')
      .map((item) => item.getAsFile())
      .filter((file): file is File => Boolean(file));
    if (!files.length) files.push(...Array.from(event.clipboardData?.files ?? []));
    if (files.length) {
      event.preventDefault();
      attachments.add(files);
      return;
    }

    const text = event.clipboardData.getData('text/plain');
    if (attachmentsEnabled && pasteSourceThreshold > 0 && text.length >= pasteSourceThreshold) {
      const file = pastedTextFile(text);
      // Validation must never swallow a paste: text beyond the attachment limit
      // follows the ordinary editor path instead of becoming a rejected file.
      if (file.size <= COMPOSER_ATTACHMENT_MAX_BYTES) {
        event.preventDefault();
        attachments.add([file]);
        return;
      }
    }
    const selection = window.getSelection();
    if (!text || !selection?.rangeCount) return;
    const range = selection.getRangeAt(0);
    if (!event.currentTarget.contains(range.commonAncestorContainer)) return;
    event.preventDefault();
    // insertText goes through the browser's editing pipeline, so the paste
    // joins the native undo stack and fires `input`, which syncs the model.
    if (
      typeof document.execCommand === 'function' &&
      document.execCommand('insertText', false, text)
    ) {
      return;
    }
    range.deleteContents();
    const textNode = document.createTextNode(text);
    range.insertNode(textNode);
    range.setStartAfter(textNode);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
    syncModel(event.currentTarget);
    reportCaret(event.currentTarget);
  };

  return (
    <>
      <StableInput name="message" type="hidden" value={value} />
      <div
        aria-activedescendant={expanded ? (activeOptionId ?? publishedOptionId) : undefined}
        aria-autocomplete="list"
        aria-controls={popoverId}
        aria-disabled={disabled}
        aria-expanded={expanded}
        aria-label={ariaLabel ?? placeholder}
        className={cn(
          'max-h-48 min-h-11 w-full flex-1 overflow-y-auto whitespace-pre-wrap break-words bg-transparent px-3 py-2 text-sm outline-none empty:before:pointer-events-none empty:before:text-muted-foreground empty:before:content-[attr(data-placeholder)]',
          disabled && 'cursor-not-allowed opacity-50',
          className,
        )}
        contentEditable={!disabled}
        data-placeholder={placeholder}
        data-slot="input-group-control"
        onClick={handleClick}
        onInput={handleInput}
        onKeyDown={onKeyDown}
        onKeyUp={(event) => reportCaret(event.currentTarget)}
        onMouseUp={(event) => reportCaret(event.currentTarget)}
        onPaste={handlePaste}
        ref={setRef}
        role="combobox"
        suppressContentEditableWarning
        tabIndex={disabled ? -1 : 0}
      />
    </>
  );
});
