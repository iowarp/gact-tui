import type { DocumentLacks } from '@clio/core/v3';
import { t } from '@lingui/core/macro';
import { Button } from '@clio/view-kit/react/button';
import { Popover, PopoverContent, PopoverTrigger } from '@clio/view-kit/react/popover';
import {
  characterCode,
  lacksSummary,
  omissionLabel,
  omissionPlaces,
  visibleCharacter,
} from '@/lib/document-rendition';
import { InfoIcon } from '@clio/view-kit/react/icon-vocabulary';

/**
 * One line above a PDF about what the document has and the PDF does not, with the full list
 * behind it. Nothing when the PDF shows the whole document.
 */
export function DocumentLacksNotice({ lacks }: { lacks: DocumentLacks }) {
  const summary = lacksSummary(lacks);
  if (!summary) return null;
  return (
    <div
      className="flex shrink-0 items-center gap-2 border-b bg-muted/40 px-3 py-1 text-meta text-muted-foreground"
      data-slot="document-lacks"
      role="note"
    >
      <InfoIcon aria-hidden="true" className="size-3.5 shrink-0" />
      <p className="m-0 line-clamp-3 min-w-0 flex-1 text-foreground/90 [overflow-wrap:anywhere]">
        {summary}
      </p>
      <Popover>
        <PopoverTrigger asChild>
          <Button className="shrink-0" size="xs" variant="ghost">
            {t`Details`}
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          aria-label={t`What this PDF does not show`}
          className="max-h-[min(60dvh,28rem,var(--radix-popover-content-available-height))] w-[min(24rem,calc(100vw-1rem))] gap-4 overflow-auto text-meta"
          collisionPadding={8}
        >
          <MissingCharacters characters={lacks.missing_characters} />
          <OmittedParts omitted={lacks.omitted} />
        </PopoverContent>
      </Popover>
    </div>
  );
}

function MissingCharacters({ characters }: { characters: DocumentLacks['missing_characters'] }) {
  if (!characters.length) return null;
  return (
    <section className="grid gap-1.5">
      <h3 className="font-medium">{t`Characters without a font`}</h3>
      <p className="text-muted-foreground">
        {t`No font on this computer has them, so the PDF shows a question mark for each. The document itself is unchanged.`}
      </p>
      <ul className="flex flex-wrap gap-1">
        {characters.map((character) => (
          <li
            className="inline-flex items-baseline gap-1.5 rounded-md border px-1.5 py-0.5"
            key={character}
          >
            {visibleCharacter(character) === characterCode(character) ? null : (
              <bdi className="text-ui">{visibleCharacter(character)}</bdi>
            )}
            <code className="font-mono text-caption text-muted-foreground">
              {characterCode(character)}
            </code>
          </li>
        ))}
      </ul>
    </section>
  );
}

function OmittedParts({ omitted }: { omitted: DocumentLacks['omitted'] }) {
  if (!omitted.length) return null;
  return (
    <section className="grid gap-1.5">
      <h3 className="font-medium">{t`In the document but not in this PDF`}</h3>
      <ul className="grid gap-2">
        {omitted.map((entry, index) => {
          const label = omissionLabel(entry.kind);
          const places = omissionPlaces(entry);
          return (
            <li className="grid gap-0.5" key={index}>
              <p className="flex flex-wrap items-baseline justify-between gap-x-3">
                {label ? (
                  <span className="first-letter:uppercase">{label}</span>
                ) : (
                  <span lang="en">{entry.kind}</span>
                )}
                {places ? <span className="text-muted-foreground">{places}</span> : null}
              </p>
              {/* The service's own words, in English in every interface language. */}
              <p className="text-muted-foreground [overflow-wrap:anywhere]" lang="en">
                {entry.reason}
              </p>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
