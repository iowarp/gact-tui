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
import { ph, t } from '@lingui/core/macro';

/** What takes the edits away: closing their tab, or something else put in the view's place. */
type Leaving = 'closing' | 'going_on';

export type LeaveUnsaved = (files: readonly string[], go: () => void, how?: Leaving) => void;

/** The words of the question. */
function wordsOf(files: readonly string[], how: Leaving) {
  const named = formatList(files, { and: true });
  return how === 'closing'
    ? {
        title: t`Close without saving?`,
        told: t`Your changes to ${ph({ files: named })} are not saved. Closing drops them.`,
        yes: t`Close without saving`,
      }
    : {
        title: t`Go on without saving?`,
        told: t`Your changes to ${ph({ files: named })} are not saved. Going on drops them.`,
        yes: t`Go on without saving`,
      };
}

/**
 * Asks before edits nobody saved go: `leave(files, go)` calls `go` at once when there are none,
 * and otherwise after the person said so.
 */
export function useUnsavedQuestion(): { leave: LeaveUnsaved; question: ReactNode } {
  const [asked, setAsked] = useState<{
    files: readonly string[];
    go: () => void;
    how: Leaving;
    open: boolean;
  }>();
  const leave = useCallback<LeaveUnsaved>((files, go, how = 'going_on') => {
    if (files.length) setAsked({ files, go, how, open: true });
    else go();
  }, []);
  // What it says stays while it closes.
  const close = () => setAsked((row) => row && { ...row, open: false });
  const words = asked && wordsOf(asked.files, asked.how);
  const question = asked ? (
    <AlertDialog onOpenChange={(open) => !open && close()} open={asked.open}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{words?.title}</AlertDialogTitle>
          <AlertDialogDescription>{words?.told}</AlertDialogDescription>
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
            {words?.yes}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  ) : null;
  return { leave, question };
}
