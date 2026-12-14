/**
 * The offline archive opens in the language the person chose in the app.
 *
 * An archive is one HTML file opened from disk: it cannot read the app's stored
 * choice or load a catalog. The app that saves it therefore records the active
 * language and its compiled messages in the archive (`archiveLocaleScript`,
 * written before the renderer), and the renderer activates them before any of
 * its modules translate. Only that one language travels with the archive; one
 * saved in English carries none.
 */
import type { Messages } from '@lingui/core';
import { i18n } from './instance';
import { applyDocumentLocale, matchLocale } from './locales';

interface ArchiveLocale {
  locale: string;
  messages: Messages;
}

declare global {
  interface Window {
    CLIO_ARCHIVE_LOCALE?: ArchiveLocale;
  }
}

/** The statement that records the app's active language in an archive. */
export function archiveLocaleScript(): string {
  const messages = i18n.messages;
  if (!Object.keys(messages).length) return '';
  const value: ArchiveLocale = { locale: i18n.locale, messages };
  return `window.CLIO_ARCHIVE_LOCALE=${JSON.stringify(value).replace(/</gu, '\\u003c')};\n`;
}

/** In the archive: activate the recorded language, and name it on <html>. */
export function activateArchiveLocale(recorded = window.CLIO_ARCHIVE_LOCALE): void {
  const locale = matchLocale(recorded?.locale);
  if (!recorded || !locale) return;
  i18n.load(locale, recorded.messages);
  i18n.activate(locale);
  applyDocumentLocale(document.documentElement, locale);
}
