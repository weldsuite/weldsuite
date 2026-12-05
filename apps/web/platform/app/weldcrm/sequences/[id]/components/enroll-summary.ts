/**
 * What to tell the user after enrolling people: how many were enrolled and how
 * many were already in the sequence, with the right singular or plural.
 * Pure: the dialog turns the keys into text and joins the parts.
 */

import { getLocale } from '@weldsuite/i18n';

/** True when the active language uses its singular form for `count` (CLDR `one`). */
const isOne = (count: number): boolean => new Intl.PluralRules(getLocale()).select(count) === 'one';

export interface EnrollOutcome {
  enrolled: number;
  alreadyEnrolled: number;
}

export interface EnrollSummaryPart {
  /** Key under `crm.enrollCustomersDialog`. */
  key:
    | 'enrolledSuccess'
    | 'enrolledSuccessPlural'
    | 'alreadyEnrolled'
    | 'alreadyEnrolledOne'
    | 'alsoAlreadyIn'
    | 'alsoAlreadyInOne';
  count: number;
}

/**
 * `alreadyEnrolled` comes from the API (people still pending, active or paused
 * in the sequence). Older servers do not send it: then it is whoever was
 * selected but not enrolled.
 */
export function getEnrollOutcome(
  result: { enrolled?: number; alreadyEnrolled?: number } | null | undefined,
  selectedCount: number,
): EnrollOutcome {
  const enrolled = Math.max(0, result?.enrolled ?? 0);
  const alreadyEnrolled = Math.max(0, result?.alreadyEnrolled ?? selectedCount - enrolled);
  return { enrolled, alreadyEnrolled };
}

export function getEnrollSummaryParts({ enrolled, alreadyEnrolled }: EnrollOutcome): EnrollSummaryPart[] {
  const parts: EnrollSummaryPart[] = [];
  if (enrolled > 0) {
    parts.push({ key: isOne(enrolled) ? 'enrolledSuccess' : 'enrolledSuccessPlural', count: enrolled });
    if (alreadyEnrolled > 0) {
      parts.push({ key: isOne(alreadyEnrolled) ? 'alsoAlreadyInOne' : 'alsoAlreadyIn', count: alreadyEnrolled });
    }
  } else if (alreadyEnrolled > 0) {
    parts.push({ key: isOne(alreadyEnrolled) ? 'alreadyEnrolledOne' : 'alreadyEnrolled', count: alreadyEnrolled });
  }
  return parts;
}
