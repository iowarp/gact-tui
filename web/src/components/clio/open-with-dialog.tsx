import { useContext, useId, useState } from 'react';
import { Button } from '@clio/view-kit/react/button';
import { Checkbox } from '@clio/view-kit/react/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@clio/view-kit/react/dialog';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { unsavedIn, WorkbenchTabId } from './plugin-view/unsaved';
import { useUnsavedQuestion } from './plugin-view/unsaved-question';
import type { OpenWith } from './viewer-registry';
import { ph, t } from '@lingui/core/macro';

/** Picks the viewer that shows a file, for its tab or for every file of its type. */
export function OpenWithDialog({
  open,
  onOpenChange,
  openWith,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  openWith: OpenWith;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        {/* Mounted with the dialog, so each opening starts from what shows the file. */}
        <OpenWithChooser onDone={() => onOpenChange(false)} openWith={openWith} />
      </DialogContent>
    </Dialog>
  );
}

function OpenWithChooser({ onDone, openWith }: { onDone: () => void; openWith: OpenWith }) {
  const { name, fileType, candidates, current, always, canRemember, changed } = openWith;
  const id = useId();
  const [viewer, setViewer] = useState(current);
  const [keep, setKeep] = useState<boolean>();
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState('');
  const tabId = useContext(WorkbenchTabId) ?? '';
  const { leave, question } = useUnsavedQuestion();
  /** Another viewer takes the page away, and the edits in it that nobody saved. */
  const instead = (go: () => Promise<void>) => leave(unsavedIn([tabId]), () => void go());
  const keeps = keep ?? always === viewer;

  const save = async (choice: string | null) => {
    setSaving(true);
    setFailure('');
    try {
      await openWith.remember(choice);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
      setSaving(false);
      return false;
    }
    return true;
  };
  const show = async () => {
    if (keeps) {
      if (always !== viewer && !(await save(viewer))) return;
      if (always === viewer) openWith.pick('');
    } else {
      if (always === viewer && !(await save(null))) return;
      openWith.pick(viewer);
    }
    onDone();
  };
  const goBack = async () => {
    if (always !== undefined && !(await save(null))) return;
    openWith.pick('');
    onDone();
  };

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t`Open with`}</DialogTitle>
        <DialogDescription className="truncate">{name}</DialogDescription>
      </DialogHeader>
      <RadioGroup
        aria-label={t`Viewers`}
        className="gap-0.5"
        disabled={saving}
        onValueChange={setViewer}
        value={viewer}
      >
        {candidates.map((candidate, index) => (
          <label
            className="flex cursor-pointer items-start gap-2.5 rounded-md px-2 py-1.5 text-sm hover:bg-muted/60"
            htmlFor={`${id}-${index}`}
            key={candidate.id}
          >
            <RadioGroupItem className="mt-0.5" id={`${id}-${index}`} value={candidate.id} />
            <span className="min-w-0">
              <span className="block font-medium break-words">{candidate.title}</span>
              <span className="block text-xs break-words text-muted-foreground">
                {candidate.owner}
              </span>
            </span>
          </label>
        ))}
      </RadioGroup>
      {canRemember ? (
        <label
          className="flex cursor-pointer items-start gap-2.5 border-t px-2 pt-3 text-sm"
          htmlFor={`${id}-always`}
        >
          <Checkbox
            checked={keeps}
            className="mt-0.5"
            disabled={saving}
            id={`${id}-always`}
            onCheckedChange={(checked) => setKeep(checked === true)}
          />
          <span className="min-w-0 break-words">
            {t`Always open ${ph({ type: fileType })} files with this`}
          </span>
        </label>
      ) : null}
      {failure ? (
        <p className="text-sm text-destructive" role="alert">
          {failure}
        </p>
      ) : null}
      <DialogFooter>
        {changed || always !== undefined ? (
          <Button
            className="sm:mr-auto"
            disabled={saving}
            onClick={() => instead(goBack)}
            variant="ghost"
          >
            {t`Back to the default`}
          </Button>
        ) : null}
        <Button
          disabled={saving}
          onClick={() => (viewer === current ? void show() : instead(show))}
        >
          {t`Open`}
        </Button>
      </DialogFooter>
      {question}
    </>
  );
}
