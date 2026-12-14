// The archive renderer imports this first, so its language is active before any
// module translates a string at load.
import { activateArchiveLocale } from './archive-locale';

activateArchiveLocale();
