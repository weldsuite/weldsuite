/**
 * What staff set on the partners who resell WeldSuite (master `partners`,
 * ADR BILL-023), with the rules `weldsuite admin partners` applies
 * (`rust/crates/staff-domain/src/partners.rs`). Pure, so the console and its
 * tests share them; the writes are in `actions/resellers.server.ts`.
 *
 * A contract stores WeldSuite's part of the price (`revenue_share_bps`); staff
 * see and type the part the reseller keeps.
 */

import { centsToMajorUnits, parseMajorUnitsToCents } from './billing-format';
import { adminIntlLocale } from './i18n';
import { normalizeStaffEmail } from './staff';

/** The whole price, in hundredths of a percent. */
const ALL_BPS = 10_000;

/** WeldSuite's part without a contract (core-onboarding `partner/terms.rs`). */
export const DEFAULT_SHARE_BPS = 7500;

/** "25", "22.5" or "22,5" percent for the reseller → WeldSuite's part; null outside 0 to 100. */
export function shareFromKeep(input: string): number | null {
  const keep = parseMajorUnitsToCents(input.trim().replace(/%$/, '').trim());
  return keep === null || keep > ALL_BPS ? null : ALL_BPS - keep;
}

/** The part the reseller keeps, as the field shows it: 7500 → "25". */
export function keepInput(shareBps: number): string {
  return centsToMajorUnits(ALL_BPS - shareBps);
}

/** The part the reseller keeps, for reading: 7500 → "25%". */
export function formatKeep(shareBps: number): string {
  return new Intl.NumberFormat(adminIntlLocale(), { style: 'percent', maximumFractionDigits: 2 }).format(
    (ALL_BPS - shareBps) / ALL_BPS,
  );
}

/** Who a reseller's owner is: an email address in lower case, or an account id as typed. */
export function parseOwner(input: string): { email: string } | { id: string } | null {
  const text = input.trim();
  if (/^(usr_|user_)\w+$/.test(text) || /^\d+$/.test(text)) return { id: text };
  const email = normalizeStaffEmail(text);
  return email ? { email } : null;
}

/** An ISO country code in capitals, null when left empty, undefined when it isn't one. */
export function parseCountry(input: string): string | null | undefined {
  const code = input.trim().toUpperCase();
  if (code === '') return null;
  return /^[A-Z]{2}$/.test(code) ? code : undefined;
}

export type Collecting = 'weldsuite' | 'partner' | 'asked' | 'notChosen';

/** Who collects from a reseller's customers. */
export function collecting(row: { collects: string | null; mayCollect: boolean; asked: boolean }): Collecting {
  if (row.asked && !row.mayCollect) return 'asked';
  if (row.collects === 'partner') return 'partner';
  return row.collects ? 'weldsuite' : 'notChosen';
}
