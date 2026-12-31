import { useCallback, useState, type ReactNode } from 'react';
import { formatList } from '@clio/view-kit/react/locale-format';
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
import { unsavedIn } from './unsaved';
import { ph, t } from '@lingui/core/macro';

/**
 * Asks before tabs with edits nobody saved go: `leave(tabIds, go)` calls `go` at once when they
 * have none, and otherwise after the person said so.
 */
export function useUnsavedQuestion(): {
  leave: (tabIds: readonly string[], go: () => void) => void;
  question: ReactNode;
} {
  const [asked, setAsked] = useState<{ files: string[]; go: () => void; open: boolean }>();
  const leave = useCallback((tabIds: readonly string[], go: () => void) => {
    const files = unsavedIn(tabIds);
    if (files.length) setAsked({ files, go, open: true });
    else go();
  }, []);
  // What it says stays while it closes.
  const close = () => setAsked((row) => row && { ...row, open: false });
  const question = asked ? (
    <AlertDialog onOpenChange={(open) => !open && close()} open={asked.open}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t`Close without saving?`}</AlertDialogTitle>
          <AlertDialogDescription>
            {t`Your changes to ${ph({ files: formatList(asked.files, { and: true }) })} are not saved. Closing drops them.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>{t`Keep editing`}</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              close();
              asked.go();
            }}
            variant="destructive"
          >
            {t`Close without saving`}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  ) : null;
  return { leave, question };
}
