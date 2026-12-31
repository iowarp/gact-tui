import { FileDiffIcon, FileWarningIcon } from 'lucide-react';
import type { ProposalReview, ProposedChange, ViewOpening } from '@clio/core/v3';
import { Button } from '@clio/view-kit/react/button';
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { formatList, sentenceGap } from '@clio/view-kit/react/locale-format';
import { DiffLines } from '../diff-lines';
import { isConflict, type ViewProposals, type WaitingSave } from './requests/propose';
import { ViewAsk } from './view-asks';
import { ph, plural, t } from '@lingui/core/macro';

const bytesText = (bytes: number) => plural(bytes, { one: '# byte', other: '# bytes' });

/** What saving does to a file whose lines are not shown. */
function sizeText({ same, size, size_now: now }: ProposedChange): string {
  if (same) return t`Nothing changes: the file is like this already.`;
  if (now === null) return t`A new file of ${ph({ size: bytesText(size) })}.`;
  return t`Replaces ${ph({ now: bytesText(now) })} with ${ph({ size: bytesText(size) })}.`;
}

/** What would be another in each file: its lines, or its size where it is no small text. */
function Changes({ changes, tall = false }: { changes: ProposedChange[]; tall?: boolean }) {
  return (
    <ul className="space-y-2" data-slot="view-save-changes">
      {changes.map((change) => (
        <li key={change.name}>
          {changes.length > 1 ? (
            <p className="mb-1 text-xs font-medium break-all text-foreground">{change.name}</p>
          ) : null}
          {change.diff ? (
            <DiffLines
              className={`rounded-md border border-border ${tall ? 'max-h-[40vh]' : 'max-h-36'}`}
              unified={change.diff}
            />
          ) : (
            <p className="text-xs text-muted-foreground">{sizeText(change)}</p>
          )}
          {change.keeps_earlier ? null : (
            <p className="mt-1 text-xs text-destructive">
              {t`What it holds now is too large to keep as an earlier version. Saving replaces it for good.`}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}

const namesOf = (changes: ProposedChange[]) =>
  formatList(
    changes.map((change) => change.name),
    { and: true },
  );

function Failure({ save }: { save: WaitingSave }) {
  return save.failure ? (
    <p className="text-xs text-destructive" role="alert">
      {save.failure}
    </p>
  ) : null;
}

/** A file changed after the page read it: both versions, and which the person keeps. */
function ChooseVersion({
  opening,
  proposals,
  save,
}: {
  opening: ViewOpening;
  proposals: ViewProposals;
  save: WaitingSave;
}) {
  const { review, choosing, pending } = save;
  const changed = review.changes.filter((change) => change.changed_since);
  const files = namesOf(changed);
  const gone = changed.every((change) => change.size_now === null);
  const kept = changed.every((change) => change.keeps_earlier);
  return (
    <AlertDialog onOpenChange={proposals.choose} open={choosing}>
      <AlertDialogContent
        className="data-[size=default]:sm:max-w-2xl"
        dismiss={{ label: t`Decide later`, disabled: pending }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>
            {gone
              ? t`${ph({ files })} was removed while you edited it`
              : t`${ph({ files })} changed while you edited it`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {gone
              ? t`Your version from ${ph({ view: opening.title })} can still be saved.`
              : t`Lines with − are in the file now, lines with + are in your version from ${ph({ view: opening.title })}.`}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <Changes changes={review.changes} tall />
        {gone ? null : (
          <p className="text-xs text-muted-foreground">
            {t`Keep both puts your version beside the file, under a name of its own.`}
            {sentenceGap()}
            {kept
              ? t`Keep mine replaces the file, and what it holds now stays as an earlier version.`
              : null}
          </p>
        )}
        <Failure save={save} />
        <AlertDialogFooter className="flex-wrap">
          <Button disabled={pending} onClick={proposals.discard} variant="outline">
            {gone ? t`Leave it removed` : t`Keep the file as it is`}
          </Button>
          {gone ? null : (
            <Button
              disabled={pending}
              onClick={() => void proposals.save('both')}
              variant="outline"
            >
              {t`Keep both`}
            </Button>
          )}
          <Button disabled={pending} onClick={() => void proposals.save('mine')}>
            {t`Keep mine`}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

const titleOf = ({ changes }: ProposalReview): string =>
  changes.length === 1
    ? t`Save ${ph({ file: changes[0]!.name })}?`
    : plural(changes.length, { one: 'Save # file?', other: 'Save # files?' });

/**
 * Edited files a page offers, above the page and outside it: what would change, and the person's
 * Save. The page cannot press it, and nothing is written without it.
 */
export function ViewSave({
  opening,
  proposals,
  save,
}: {
  opening: ViewOpening;
  proposals: ViewProposals;
  save: WaitingSave;
}) {
  const { review, pending } = save;
  const conflict = isConflict(review);
  const changed = review.changes.filter((change) => change.changed_since);
  return (
    <>
      <ViewAsk
        below={<Changes changes={review.changes} />}
        detail={
          <>
            <p className="break-words">
              {t`From ${ph({ view: opening.title })}: ${ph({ summary: review.summary })}`}
            </p>
            {conflict ? (
              <p>{t`${ph({ files: namesOf(changed) })} changed since the view read it.`}</p>
            ) : null}
            {save.choosing ? null : <Failure save={save} />}
          </>
        }
        icon={conflict ? <FileWarningIcon /> : <FileDiffIcon />}
        title={titleOf(review)}
      >
        <Button disabled={pending} onClick={proposals.discard} size="xs" variant="outline">
          {t`Don't save`}
        </Button>
        {conflict ? (
          <Button disabled={pending} onClick={() => proposals.choose(true)} size="xs">
            {t`Choose a version`}
          </Button>
        ) : (
          <Button disabled={pending} onClick={() => void proposals.save()} size="xs">
            {t`Save`}
          </Button>
        )}
      </ViewAsk>
      {conflict ? <ChooseVersion opening={opening} proposals={proposals} save={save} /> : null}
    </>
  );
}
