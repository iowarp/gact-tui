import type { DocumentLoss, DocumentLossKind } from '@clio/core/v3';
import { TransportError } from '@clio/core/v3';
import { formatList, sentenceGap } from '@clio/view-kit/react/locale-format';
import { ph, plural, t } from '@lingui/core/macro';
import { vocab } from './brand-vocabulary';
import { omissionPlaces } from './document-rendition';

/**
 * Files a modern Office copy can be made of (older Office, OpenDocument and RTF): what is said above
 * their pages, and what is said of the copy.
 */

/** The app a copy is for. */
type CopyKind = 'word' | 'excel' | 'powerpoint';

const KINDS: Record<string, CopyKind> = {
  doc: 'word',
  dot: 'word',
  rtf: 'word',
  odt: 'word',
  xls: 'excel',
  xlt: 'excel',
  ods: 'excel',
  ppt: 'powerpoint',
  pot: 'powerpoint',
  pps: 'powerpoint',
  odp: 'powerpoint',
};

const extensionOf = (path: string) => path.split('.').at(-1)?.toLowerCase() ?? '';
const copyKind = (path: string): CopyKind => KINDS[extensionOf(path)] ?? 'word';

/** What the file is, and why one would make a copy of it. */
export function copySourceLine(path: string): string {
  const agent = vocab.agent;
  const extension = extensionOf(path);
  // The agent writes these two; only the editor does not open them.
  const inEditor = t`The ${agent} editor works on Word, Excel and PowerPoint files.`;
  if (extension === 'rtf') return `${t`This is an RTF file.`}${sentenceGap()}${inEditor}`;
  if (extension.startsWith('od'))
    return `${t`This is an OpenDocument file.`}${sentenceGap()}${inEditor}`;
  return `${oldFileName(path)}${sentenceGap()}${t`${agent} can read it, not change it.`}`;
}

function oldFileName(path: string): string {
  switch (copyKind(path)) {
    case 'word':
      return t`This is an older Word file.`;
    case 'excel':
      return t`This is an older Excel file.`;
    case 'powerpoint':
      return t`This is an older PowerPoint file.`;
  }
}

/** The one action above it. */
export function makeCopyLabel(path: string): string {
  switch (copyKind(path)) {
    case 'word':
      return t`Make a Word copy to edit`;
    case 'excel':
      return t`Make an Excel copy to edit`;
    case 'powerpoint':
      return t`Make a PowerPoint copy to edit`;
  }
}

/** Why no copy was made, for a person. */
export function copyFailure(error: Error): { title: string; detail?: string } {
  const reason =
    error instanceof TransportError &&
    error.details &&
    typeof error.details === 'object' &&
    'reason' in error.details
      ? error.details.reason
      : undefined;
  if (reason === 'password_protected')
    return {
      title: t`This file has a password`,
      detail: t`Save it without the password to make a copy.`,
    };
  if (reason === 'policy_denied')
    return {
      title: t`The copy could not be saved here`,
      detail: t`A permission rule closes this folder to writing.`,
    };
  return { title: t`The copy could not be made`, detail: error.message };
}

/** What became of tracked changes is a sentence of its own: nothing was left out. */
const SENTENCES: Partial<Record<DocumentLossKind, (loss: DocumentLoss) => string>> = {
  tracked_changes: ({ count }) =>
    plural(count, {
      one: '# tracked change was accepted.',
      other: '# tracked changes were accepted.',
    }),
  tracked_changes_kept: ({ count }) =>
    plural(count, {
      one: '# tracked change could not be accepted: deleted words may be ordinary text here.',
      other: '# tracked changes could not be accepted: deleted words may be ordinary text here.',
    }),
  tracked_changes_unchecked: () =>
    t`Tracked changes could not be checked: deleted words may be ordinary text here.`,
  unchecked: () => t`The copy could not be compared with the original, so more may be missing.`,
};

/** What a copy lacks of the file it was made from; undefined when nothing was lost. */
export function lossSummary(madeFrom: string, losses: readonly DocumentLoss[]): string | undefined {
  if (!losses.length) return undefined;
  const missing = losses.filter(({ kind }) => !SENTENCES[kind]).map(lossText);
  const parts = losses.flatMap((loss) => SENTENCES[loss.kind]?.(loss) ?? []);
  if (missing.length)
    parts.unshift(
      t`Not carried over from ${ph({ name: madeFrom })}: ${ph({ parts: formatList(missing, { and: true }) })}.`,
    );
  return parts.join(sentenceGap());
}

/** The sheets or slides the line names before it only counts them. */
const NAMED_PLACES = 4;

/** One loss and where it was: "speaker notes (Slides 1 and 4)". */
function lossText(loss: DocumentLoss): string {
  const places = lossPlaces(loss);
  const label = lossLabel(loss);
  return places ? t`${label} (${places})` : label;
}

function lossPlaces({ places, unit }: DocumentLoss): string | undefined {
  if (!unit) return undefined;
  if (places.length <= NAMED_PLACES) return omissionPlaces({ kind: '', reason: '', unit, places });
  return unit === 'sheet'
    ? plural(places.length, { one: 'on # sheet', other: 'on # sheets' })
    : plural(places.length, { one: 'on # slide', other: 'on # slides' });
}

function lossLabel({ count, kind, message }: DocumentLoss): string {
  switch (kind) {
    case 'comment_ranges':
      return t`which words each comment is about`;
    case 'form_fields':
      return plural(count, { one: '# form field', other: '# form fields' });
    case 'contents_lists':
      return plural(count, {
        one: '# table of contents that updates',
        other: '# tables of contents that update',
      });
    case 'protection':
      return t`the rule that only form fields can be filled in`;
    case 'text_boxes':
      return plural(count, { one: 'the words of # text box', other: 'the words of # text boxes' });
    case 'chart_labels':
      return plural(count, { one: '# label over a chart', other: '# labels over charts' });
    case 'conditional_formats':
      return plural(count, { one: '# conditional format', other: '# conditional formats' });
    case 'drop_down_lists':
      return plural(count, { one: '# drop-down list', other: '# drop-down lists' });
    case 'input_rules':
      return plural(count, {
        one: '# rule for what a cell accepts',
        other: '# rules for what cells accept',
      });
    case 'filters':
      return plural(count, { one: '# filter', other: '# filters' });
    case 'mixed_cell_text':
      return plural(count, {
        one: 'mixed formatting inside # cell',
        other: 'mixed formatting inside # cells',
      });
    case 'named_styles':
      return plural(count, { one: '# named cell style', other: '# named cell styles' });
    case 'controls':
      return plural(count, {
        one: '# button or other control',
        other: '# buttons or other controls',
      });
    case 'skipped_sheets':
      return plural(count, {
        one: '# sheet without cells, such as a chart sheet',
        other: '# sheets without cells, such as chart sheets',
      });
    case 'formulas':
      return plural(count, {
        one: '# formula (its last value is kept)',
        other: '# formulas (their last values are kept)',
      });
    case 'speaker_notes':
      return t({ message: `speaker notes`, comment: 'Left out of a PowerPoint copy' });
    case 'transitions':
      return t`slide transitions`;
    case 'animations':
      return t`animations`;
    case 'links':
      return plural(count, { one: '# link', other: '# links' });
    case 'title_boxes':
      return t`the role of title boxes, which are plain text boxes now`;
    case 'macros':
      return t`macros`;
    case 'document_properties':
      return t`the title and author in the file's properties`;
    default:
      // A kind of a newer service: its own words, in English.
      return message;
  }
}
