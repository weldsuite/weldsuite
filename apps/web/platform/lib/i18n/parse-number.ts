/**
 * Reads and writes the numbers of a text field in the person's own notation,
 * the one the screens format amounts in: `195.000,50` in Dutch is 195,000.50
 * in English. A plain `Number(text)` reads the first as 195.
 */

interface Notation {
  decimal: string;
  /** Empty when the language groups with a space or an apostrophe, which are dropped before reading. */
  group: string;
  /** The language's own digits, 0 to 9. */
  digits: string[];
}

const SPACES_AND_APOSTROPHES = /[\s'’]/g;

const notations = new Map<string, Notation>();

function notationOf(intlLocale: string): Notation {
  const known = notations.get(intlLocale);
  if (known) return known;
  const parts = new Intl.NumberFormat(intlLocale, { useGrouping: true }).formatToParts(12345678.9);
  const valueOf = (type: Intl.NumberFormatPartTypes) => parts.find((part) => part.type === type)?.value ?? '';
  const digit = new Intl.NumberFormat(intlLocale, { useGrouping: false });
  const notation = {
    decimal: valueOf('decimal') || '.',
    group: valueOf('group').replace(SPACES_AND_APOSTROPHES, ''),
    digits: Array.from({ length: 10 }, (_, value) => digit.format(value)),
  };
  notations.set(intlLocale, notation);
  return notation;
}

const escaped = (char: string) => char.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

/** `1<group>234<decimal>5` with at least one group, or null when the text isn't written that way. */
function readGrouped(text: string, group: string, decimal: string): string | null {
  const pattern = new RegExp(String.raw`^[1-9]\d{0,2}(${escaped(group)}\d{2,3})*${escaped(group)}\d{3}(${escaped(decimal)}\d*)?$`);
  return pattern.test(text) ? text.split(group).join('').replace(decimal, '.') : null;
}

function readUnsigned(text: string, { decimal, group }: Notation): string | null {
  const plain = new RegExp(String.raw`^(\d+(${escaped(decimal)}\d*)?|${escaped(decimal)}\d+)$`);
  if (plain.test(text)) return text.replace(decimal, '.');
  const grouped = group ? readGrouped(text, group, decimal) : null;
  if (grouped !== null) return grouped;

  // The other notation, where it can only mean one thing: `12.50` or
  // `1,234.50` in Dutch. A single separator before three digits could be
  // either (`195.000`), so what the language itself doesn't settle is refused.
  const other = decimal === ',' ? '.' : ',';
  const both = readGrouped(text, decimal, other);
  if (both !== null && text.includes(other)) return both;
  const [whole, fraction, ...rest] = text.split(other);
  if (rest.length > 0 || fraction === undefined || !/^\d*$/.test(whole) || !/^\d+$/.test(fraction)) return null;
  if (fraction.length === 3 && !/^0*$/.test(whole)) return null;
  return `${whole}.${fraction}`;
}

/** The number a person typed, or null when it isn't one (an empty field included). */
export function parseLocaleNumber(text: string, intlLocale: string): number | null {
  const notation = notationOf(intlLocale);
  let typed = text.replace(SPACES_AND_APOSTROPHES, '').replace(/^[\u200e\u200f\u061c]+/, '').replace('−', '-');
  notation.digits.forEach((digit, value) => {
    typed = typed.split(digit).join(String(value));
  });
  const sign = /^[+-]/.exec(typed)?.[0] ?? '';
  const read = readUnsigned(typed.slice(sign.length), notation);
  if (read === null) return null;
  const value = Number(read);
  if (!Number.isFinite(value)) return null;
  return sign === '-' && value !== 0 ? -value : value;
}

/** A stored number as its field shows it: `1500.5` is `1500,5` in Dutch, without grouping. Empty for none. */
export function numberFieldText(value: number | string | null | undefined, intlLocale: string): string {
  if (value === null || value === undefined || value === '') return '';
  const number = Number(value);
  if (!Number.isFinite(number)) return '';
  return new Intl.NumberFormat(intlLocale, { useGrouping: false, maximumFractionDigits: 10 }).format(number);
}
