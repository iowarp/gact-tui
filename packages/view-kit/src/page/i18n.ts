import { setupI18n } from '@lingui/core';
import { compileMessage } from '@lingui/message-utils/compileMessage';
import translations from 'virtual:view-kit-translations';

/**
 * The parts' own words in a plugin's page ("Retry", "Loading"), in the languages CLIO has. The
 * English text is in the parts; the build adds the translations of just those messages from the
 * app's catalogs (`scripts/translations.ts`). In the app the same macros use the app's instance.
 */
export const i18n = setupI18n({ locale: 'en', messages: { ...translations, en: {} } });
i18n.setMessagesCompiler(compileMessage);

/** Use the page's language, which `connect` puts on `<html lang>`. */
export function followPageLanguage(): void {
  const [language] = document.documentElement.lang.split('-');
  i18n.activate(language && language in translations ? language : 'en');
}
