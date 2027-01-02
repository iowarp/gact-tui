import type { DocumentLacks, DocumentMissingScript, DocumentOmission } from '@clio/core/v3';
import { TransportError } from '@clio/core/v3';
import { formatList, formatLocale, sentenceGap } from '@clio/view-kit/react/locale-format';
import { ph, plural, t } from '@lingui/core/macro';
import { vocab } from './brand-vocabulary';

/** Why a document has no PDF, for a person. */
export interface RenditionFailure {
  title: string;
  detail: string;
  /** The service's own report, for a folded view, when it is not about the file. */
  technical?: string;
  /** False when asking again cannot help until someone repairs the service. */
  canRetry?: false;
}

const HELPER_MISSING = 'helper_missing';

/** The characters the line above a PDF names before it counts the rest. */
const NAMED_CHARACTERS = 8;

/**
 * A failed conversion in words, by the typed reason the service gives. An error without a
 * reason this app knows keeps the service's sentence.
 */
export function renditionFailure(error: Error): RenditionFailure {
  const reason = error instanceof TransportError ? typedReason(error) : undefined;
  const technical = error.message;
  switch (reason) {
    case 'password_protected':
      return {
        title: t`This document has a password`,
        detail: t`Save a copy without the password to preview it here.`,
      };
    case 'damaged_file':
      return {
        title: t`This document is damaged`,
        detail: t`Its contents could not be read. Try another copy of the file.`,
        technical,
      };
    case 'too_large':
      return {
        title: t`This document is too large to preview`,
        detail: t`Open it in another app instead.`,
        technical,
      };
    case 'empty':
      return {
        title: t`This workbook is empty`,
        detail: t`It has no cells or drawings, so there is no page to show.`,
      };
    case 'unsupported_format':
      return {
        title: t`This format has no preview`,
        detail: t`Open it in another app instead.`,
        technical,
      };
    case 'timed_out':
      return {
        title: t`The preview took too long`,
        detail: t`Making the PDF was stopped at its time limit. Retry, or open the document in another app.`,
        technical,
      };
    case 'helper_not_started':
    case 'helper_stopped':
    case 'helper_failed':
      return {
        title: t`The document could not be converted`,
        detail: t`The document converter failed on this file. Retry, or open the document in another app.`,
        technical,
      };
    case HELPER_MISSING:
      return {
        title: t`The document converter is missing`,
        // The service's own sentence names what to run, which is all there is to do.
        detail: error.message,
        canRetry: false,
      };
    case 'browser_sandbox_unavailable':
    case 'html_render_launch_failed':
    case 'print_failed':
      return {
        title: t`The document could not be printed`,
        detail: t`The browser that makes this PDF failed. Retry, or open the document in another app.`,
        technical,
      };
    case 'browser_runtime_preparing':
      return {
        title: t`The browser is getting ready`,
        detail: t`The browser that makes this PDF is being downloaded, once. Try again in a few minutes.`,
        technical,
      };
    default:
      return { title: t`PDF preview failed`, detail: error.message };
  }
}

/** This computer has no document converter at all: a broken install, or a source checkout. */
export function converterMissing(error: unknown): boolean {
  return error instanceof TransportError && typedReason(error) === HELPER_MISSING;
}

function typedReason(error: TransportError): string | undefined {
  const { details } = error;
  const reason =
    details && typeof details === 'object' && 'reason' in details ? details.reason : undefined;
  return typeof reason === 'string' ? reason : undefined;
}

/** Tracked changes of an old file that its pages show as if nobody had made them. */
const DELETED_WORDS_SHOWN = new Set(['tracked_changes_kept', 'tracked_changes_unchecked']);

/** What the PDF lacks as one short text, or undefined when it shows the whole document. */
export function lacksSummary(lacks: DocumentLacks): string | undefined {
  const parts = [
    fontsLine(lacks),
    omittedLine(lacks.omitted.filter(({ kind }) => !DELETED_WORDS_SHOWN.has(kind))),
    // Here nothing is left out: words somebody deleted may be there.
    lacks.omitted.some(({ kind }) => DELETED_WORDS_SHOWN.has(kind))
      ? t`Tracked changes could not be applied: deleted words may be ordinary text here.`
      : undefined,
  ].filter((part) => part !== undefined);
  return parts.length ? parts.join(sentenceGap()) : undefined;
}

function fontsLine(lacks: DocumentLacks): string | undefined {
  return fontsAdvice(lacks) ?? charactersLine(lacks.missing_characters);
}

/**
 * What a person can do about the characters without a font: which font to install for which
 * script, or that one is there now. Undefined when none of them is of a script with a name.
 */
export function fontsAdvice(lacks: DocumentLacks): string | undefined {
  if (lacks.can_render_again) return t`A font for the missing characters is installed now.`;
  const known = lacks.missing_scripts.filter(({ font }) => font);
  return known.length ? known.map(missingScriptLine).join(sentenceGap()) : undefined;
}

function missingScriptLine({ characters, font, script }: DocumentMissingScript): string {
  const name = scriptName(script);
  const shown = plural(characters, {
    one: `No font for ${name}: # character shows as a question mark.`,
    other: `No font for ${name}: # characters show as question marks.`,
  });
  return `${shown}${sentenceGap()}${t`Install ${font} on the computer ${ph({ agent: vocab.agent })} runs on.`}`;
}

/** The scripts the service names, by what the browser calls them: a language or ISO 15924. */
const SCRIPT_CODES: Record<string, readonly ['language' | 'script', string]> = {
  Chinese: ['language', 'zh'],
  Japanese: ['language', 'ja'],
  Korean: ['language', 'ko'],
  Arabic: ['script', 'Arab'],
  Armenian: ['script', 'Armn'],
  Bengali: ['script', 'Beng'],
  Devanagari: ['script', 'Deva'],
  Ethiopic: ['script', 'Ethi'],
  Georgian: ['script', 'Geor'],
  Gujarati: ['script', 'Gujr'],
  Gurmukhi: ['script', 'Guru'],
  Hebrew: ['script', 'Hebr'],
  Kannada: ['script', 'Knda'],
  Khmer: ['script', 'Khmr'],
  Lao: ['script', 'Laoo'],
  Malayalam: ['script', 'Mlym'],
  Mongolian: ['script', 'Mong'],
  Myanmar: ['script', 'Mymr'],
  Oriya: ['script', 'Orya'],
  Sinhala: ['script', 'Sinh'],
  Syriac: ['script', 'Syrc'],
  Tamil: ['script', 'Taml'],
  Telugu: ['script', 'Telu'],
  Thai: ['script', 'Thai'],
  Tibetan: ['script', 'Tibt'],
};

function scriptName(script: string): string {
  if (script === 'symbol') return t`symbols`;
  const [type, code] = SCRIPT_CODES[script] ?? [];
  if (!type || !code) return script;
  return new Intl.DisplayNames([formatLocale()], { type }).of(code) ?? script;
}

function charactersLine(characters: readonly string[]): string | undefined {
  if (!characters.length) return undefined;
  const named = characters.length > NAMED_CHARACTERS + 1 ? NAMED_CHARACTERS : characters.length;
  // Isolated: letters written from right to left keep to their place in the sentence.
  const shown = `\u2068${characters.slice(0, named).map(visibleCharacter).join(' ')}\u2069`;
  const more = characters.length - named;
  return more
    ? t`Some characters have no font on this computer: ${shown} and ${more} more.`
    : t`Some characters have no font on this computer: ${shown}.`;
}

function omittedLine(omitted: readonly DocumentOmission[]): string | undefined {
  if (!omitted.length) return undefined;
  const kinds = [...new Set(omitted.map(({ kind }) => omissionLabel(kind) ?? t`other parts`))];
  return t`Not in this PDF: ${ph({ parts: formatList(kinds, { and: true }) })}.`;
}

/** A character as a person can see it: a mark that joins a letter gets a circle to sit on. */
export function visibleCharacter(character: string): string {
  if (/^\p{M}/u.test(character)) return `\u25cc${character}`;
  return /^[\p{C}\p{Z}]/u.test(character) ? characterCode(character) : character;
}

/** The Unicode name tag of a character, such as U+1200. */
export function characterCode(character: string): string {
  return [...character]
    .map((point) => `U+${point.codePointAt(0)!.toString(16).toUpperCase().padStart(4, '0')}`)
    .join(' ');
}

/** What was left out, in words; undefined for a part only the converter has a name for. */
export function omissionLabel(kind: string): string | undefined {
  const known: Record<string, string> = {
    chart: t`charts`,
    picture: t`pictures`,
    shape: t`shapes`,
    group: t`grouped shapes`,
    drawing: t`drawings`,
    textBox: t`text boxes`,
    equation: t`equations`,
    slicer: t`slicers`,
    timeline: t`timelines`,
    'cell decoration': t`pictures and sparklines in cells`,
    shadow: t`shadows`,
    notes: t({ message: `speaker notes`, comment: 'Left out of a PDF made from slides' }),
    slide: t`slides`,
    'style sheet': t`style sheets`,
    font: t`fonts`,
    script: t`scripts`,
    'video or sound': t`videos and sounds`,
    connection: t`content from the network`,
    tracked_changes: t`tracked changes`,
    tracked_changes_kept: t`tracked changes`,
    tracked_changes_unchecked: t`tracked changes`,
  };
  return known[kind];
}

/** Where it is in the document: "Slides 3, 5"; undefined when that is not known. */
export function omissionPlaces({ unit, places }: DocumentOmission): string | undefined {
  if (!places.length) return undefined;
  const count = places.length;
  const names = formatList(places);
  switch (unit) {
    case 'page':
      return plural(count, { one: `Page ${names}`, other: `Pages ${names}` });
    case 'slide':
      return plural(count, { one: `Slide ${names}`, other: `Slides ${names}` });
    case 'sheet':
      return plural(count, { one: `Sheet ${names}`, other: `Sheets ${names}` });
  }
}
