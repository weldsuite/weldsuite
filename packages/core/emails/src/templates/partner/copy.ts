/**
 * Copy of the partner (reseller) emails: the `partner` part of the email
 * strings (`@weldsuite/i18n/locales/<code>/emails.ts`), in every email language.
 */

import { emailStrings, type EmailLocale, type EmailStrings } from '../../i18n';

export type PartnerEmailStrings = EmailStrings['partner'];

export function partnerStrings(locale: EmailLocale): PartnerEmailStrings {
  return emailStrings(locale).partner;
}
