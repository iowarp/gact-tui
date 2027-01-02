import type { WorkspaceReference } from '@clio/core/v3';
import { useCallback, useLayoutEffect, useRef } from 'react';
import {
  isSourceAttachment,
  workspaceReferenceIdentity,
  type InlineReferenceSelection,
} from '@/lib/composer-reference-domain';
import { namedElsewhere } from '@/lib/kept-attachments';
import { SourceAttachmentCard } from './composer-source-attachments';
import { useSourceDraftLifecycle } from './use-source-draft-lifecycle';
import { toast } from 'sonner';
import { t } from '@lingui/core/macro';

/** Keep attachment selections in the existing controlled draft across text edits and remounts. */
export function useComposerSourceAttachments(
  references: readonly InlineReferenceSelection[],
  setReferences: (next: readonly InlineReferenceSelection[]) => void,
  workspaceId = '',
  /** The draft they are in, when it is kept. */
  draftKey?: string,
) {
  const lifecycle = useSourceDraftLifecycle(workspaceId);
  const current = useRef({ references, setReferences });
  useLayoutEffect(() => {
    current.current = { references, setReferences };
  }, [references, setReferences]);
  const add = useCallback(
    (reference: WorkspaceReference) => {
      const draft = current.current;
      const duplicate = draft.references.find(
        (row) =>
          workspaceReferenceIdentity(row.reference) === workspaceReferenceIdentity(reference),
      );
      if (duplicate) {
        if (
          duplicate.reference.navigation.source_draft_id !== reference.navigation.source_draft_id
        ) {
          void lifecycle.discard(reference).catch((error: unknown) =>
            toast.error(t`Could not release duplicate attachment`, {
              description: String(error),
            }),
          );
        }
        return;
      }
      draft.setReferences([...draft.references, { offset: 0, reference }]);
    },
    [lifecycle],
  );
  const setInlineReferences = useCallback((next: readonly InlineReferenceSelection[]) => {
    const draft = current.current;
    const attached = draft.references.filter((row) => isSourceAttachment(row.reference));
    const identities = new Set(attached.map((row) => workspaceReferenceIdentity(row.reference)));
    draft.setReferences([
      ...attached,
      ...next.filter((row) => !identities.has(workspaceReferenceIdentity(row.reference))),
    ]);
  }, []);
  const attached = references.filter((row) => isSourceAttachment(row.reference));
  return {
    add,
    keep: () => lifecycle.keep(references.map((row) => row.reference)),
    inlineReferences: references.filter((row) => !isSourceAttachment(row.reference)),
    setInlineReferences,
    tray: (onOpen?: (reference: WorkspaceReference) => void, onOpenFolder = onOpen) =>
      attached.length ? (
        <div
          role="group"
          aria-label={t`Attached sources`}
          className="flex w-full flex-wrap gap-2 px-3 pt-3"
        >
          {attached.map(({ reference }) => (
            <SourceAttachmentCard
              key={workspaceReferenceIdentity(reference)}
              id={reference.id}
              label={reference.label}
              detail={reference.detail || t`Attached source`}
              folder={reference.navigation.source_kind === 'folder'}
              onOpen={
                reference.navigation.source_kind === 'folder'
                  ? onOpenFolder
                    ? () => onOpenFolder(reference)
                    : undefined
                  : onOpen
                    ? () => onOpen(reference)
                    : undefined
              }
              onRemove={async () => {
                try {
                  // A saved prompt or another draft still needs it in the workspace.
                  if (!namedElsewhere(reference, draftKey)) await lifecycle.discard(reference);
                  const draft = current.current;
                  draft.setReferences(
                    draft.references.filter(
                      (row) =>
                        workspaceReferenceIdentity(row.reference) !==
                        workspaceReferenceIdentity(reference),
                    ),
                  );
                } catch (error) {
                  toast.error(t`Could not remove attachment`, {
                    description: error instanceof Error ? error.message : String(error),
                  });
                }
              }}
            />
          ))}
        </div>
      ) : null,
  };
}
