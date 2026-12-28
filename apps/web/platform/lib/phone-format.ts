/**
 * Phone numbers for people. Country calling codes (ITU E.164) have one, two or
 * three digits and none starts with another, so the first digits tell how long
 * the code is.
 */

const TWO_DIGIT_CODES = new Set(
  '20 27 30 31 32 33 34 36 39 40 41 43 44 45 46 47 48 49 51 52 53 54 55 56 57 58 60 61 62 63 64 65 66 81 82 84 86 90 91 92 93 94 95 98'.split(' '),
);

/** How many of the digits (without the "+") are the country code. */
export function callingCodeLength(digits: string): number {
  if (digits.startsWith('1') || digits.startsWith('7')) return 1;
  return TWO_DIGIT_CODES.has(digits.slice(0, 2)) ? 2 : 3;
}

/** German cities whose area code has two digits after the zero: Berlin, Hamburg, Frankfurt, Munich. */
const SHORT_GERMAN_AREA = /^(?:30|40|69|89)/;

/** Group sizes of a national number per country code; what is left over goes in the last group. */
const NATIONAL_GROUPS: Record<string, (national: string) => number[]> = {
  '31': (n) => (n.startsWith('6') ? [1, 4] : [2, 3]),
  '32': () => [3, 2, 2],
  '33': () => [1, 2, 2, 2],
  '44': (n) => (n.startsWith('7') ? [4, 3] : [2, 4]),
  '45': () => [2, 2, 2],
  '49': (n) => (SHORT_GERMAN_AREA.test(n) ? [2, 4] : [3, 4]),
};

function group(digits: string, sizes: number[]): string {
  const groups: string[] = [];
  let rest = digits;
  for (const size of sizes) {
    groups.push(rest.slice(0, size));
    rest = rest.slice(size);
  }
  groups.push(rest);
  return groups.filter(Boolean).join(' ');
}

/** Threes, with a last group of two to four digits: "963 517 720", "302 074 4101". */
const inThrees = (digits: string): string => group(digits, new Array<number>(Math.max(0, Math.ceil((digits.length - 4) / 3))).fill(3));

/** "+34963517720" as "+34 963 517 720"; a number without a country code stays as it is. */
export function formatPhoneNumber(number: string | null | undefined): string {
  if (!number) return '';
  const cleaned = number.replace(/[^\d+]/g, '');
  if (!cleaned.startsWith('+') || cleaned.length <= 7) return number;

  const digits = cleaned.slice(1);
  const codeLength = callingCodeLength(digits);
  const code = digits.slice(0, codeLength);
  const national = digits.slice(codeLength);

  if (code === '1' && national.length === 10) {
    return `+1 (${national.slice(0, 3)}) ${national.slice(3, 6)}-${national.slice(6)}`;
  }
  const groups = national.length >= 8 ? NATIONAL_GROUPS[code]?.(national) : undefined;
  return `+${code} ${groups ? group(national, groups) : inThrees(national)}`;
}
