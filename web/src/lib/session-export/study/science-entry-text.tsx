import type { ScienceEntry } from '@clio/core/v3';
import { entryHoverHint, entryMentions, type EntryName } from './science-log-model';

/** Inline citations for prose outside buttons. Use humanizeText in interactive rows. */
export function linkEntryText(
  raw: string,
  study: { byId: ReadonlyMap<string, ScienceEntry>; nameOf: EntryName },
  onSelectEntry: (id: string) => void,
) {
  return entryMentions(raw).map((part, index) => {
    if (index % 2 === 0) return part;
    const id = part.toLowerCase();
    const entry = study.byId.get(id);
    const label = study.nameOf(id);
    if (!entry) return label;
    return (
      <button
        className="relative inline cursor-pointer text-left font-normal whitespace-normal text-primary underline decoration-primary/40 underline-offset-2 [overflow-wrap:anywhere] hover:decoration-primary"
        data-hint={entryHoverHint(entry, study.nameOf)}
        key={index}
        onClick={() => onSelectEntry(id)}
        type="button"
      >
        {label}
      </button>
    );
  });
}
