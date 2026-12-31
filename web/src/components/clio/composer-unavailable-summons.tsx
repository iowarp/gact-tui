import { t } from '@lingui/core/macro';
import type { UnavailableSummonGroup } from '@/lib/composer-reference-domain';
import { formatList } from '@clio/view-kit/react/locale-format';
import { Highlighted } from './composer-suggestion-popup';

/** Names listed per reason before the rest are counted. */
const NAMES_SHOWN = 3;

function namesText(names: readonly string[]): string {
  const list = formatList(names.slice(0, NAMES_SHOWN));
  const count = names.length - NAMES_SHOWN;
  return count > 0 ? t`${list} and ${count} more` : list;
}

/**
 * Names the person could mean with `@` that exist but cannot be summoned in this
 * conversation, with the service's own words on why and what to do. The lines sit
 * outside the listbox, so the arrow keys never reach them. The status region stays
 * mounted while the menu is open so a screen reader hears lines as typing brings them.
 */
export function ComposerUnavailableSummons({
  groups,
  query,
}: {
  groups: readonly UnavailableSummonGroup[];
  query: string;
}) {
  return (
    <div className="max-h-[210px] min-h-0 overflow-y-auto overscroll-contain" role="status">
      {groups.length ? (
        <div
          className="border-t px-3 py-2 text-label leading-[1.45] text-muted-foreground"
          data-slot="composer-unavailable-summons"
        >
          <p className="text-caption font-semibold">{t`Cannot be named in this conversation`}</p>
          <ul className="mt-1 space-y-1">
            {groups.map(({ message, names }) => (
              <li className="[overflow-wrap:anywhere]" key={message}>
                <span className="mr-1 font-medium text-foreground">
                  <Highlighted query={query} text={namesText(names)} />
                </span>
                <span className="sr-only">: </span>
                {message}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
