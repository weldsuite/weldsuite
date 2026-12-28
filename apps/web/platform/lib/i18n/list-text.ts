import { getLocale } from '@weldsuite/i18n';
import { getIntlLocale } from './date-locale';

/** Names in a sentence, in the language of the screen: `IBAN`, `KvK number and IBAN`, `A, B, and C`. */
export function listText(items: readonly string[]): string {
  return new Intl.ListFormat(getIntlLocale(getLocale())).format(items);
}
