import { FORMAT_LOCALES, formatValue, type FormatLanguage, type FormatLocale, type FormulaLocale } from '@weldsuite/sheets-engine';
import { baseLanguage, type Language } from '@/lib/i18n/locales';
import { isExplicitDatePattern } from '@/lib/weldbooks/format';
import { getWorkspaceFormat, type WorkspaceFormat } from '@/lib/weldbooks/workspace-format';

export type NumberFormatKey =
  | 'automatic'
  | 'plainText'
  | 'number'
  | 'percent'
  | 'scientific'
  | 'accounting'
  | 'currency'
  | 'date'
  | 'time'
  | 'dateTime'
  | 'duration';

/** The language sheets are shown in for a UI language: its own when sheets have one, else English. */
export function sheetLanguage(language: string): FormatLanguage {
  const base = baseLanguage(language as Language);
  return Object.hasOwn(FORMAT_LOCALES, base) ? (base as FormatLanguage) : 'en';
}

/** What the format menu writes and shows per language; 1000.12 (10.12% for a percentage) and 26 September 2026 as examples. */
interface LanguageFormats {
  date: string;
  number: string;
  percent: string;
  scientific: string;
  accounting: string;
  currency: { code: string; example: string };
  dateExample: string;
}

// Negatives follow the language: "-€1,000.12" in English, "€ -1.000,12" in Dutch,
// "-1.000,12 €" in Spanish and French (the symbol after the amount).
const FORMATS: Record<FormatLanguage, LanguageFormats> = {
  en: {
    date: 'm/d/yyyy',
    number: '1,000.12',
    percent: '10.12%',
    scientific: '1.00E+03',
    accounting: '€1,000.12',
    currency: { code: '"€"#,##0.00;-"€"#,##0.00', example: '€1,000.12' },
    dateExample: '9/26/2026',
  },
  nl: {
    date: 'd-m-yyyy',
    number: '1.000,12',
    percent: '10,12%',
    scientific: '1,00E+03',
    accounting: '€1.000,12',
    currency: { code: '"€ "#,##0.00;"€ "-#,##0.00', example: '€ 1.000,12' },
    dateExample: '26-9-2026',
  },
  es: {
    date: 'd/m/yyyy',
    number: '1.000,12',
    percent: '10,12%',
    scientific: '1,00E+03',
    accounting: '€1.000,12',
    currency: { code: '#,##0.00" €";-#,##0.00" €"', example: '1.000,12 €' },
    dateExample: '26/9/2026',
  },
  fr: {
    date: 'dd/mm/yyyy',
    number: '1\u202f000,12',
    percent: '10,12%',
    scientific: '1,00E+03',
    accounting: '€1\u202f000,12',
    currency: { code: '#,##0.00" €";-#,##0.00" €"', example: '1\u202f000,12 €' },
    dateExample: '26/09/2026',
  },
};

/** 26 September 2026, the date the format menu shows as an example. */
const EXAMPLE_DATE = 46291;

/**
 * Format codes for the toolbar's format menu, with an example of each. `null`
 * clears the format. `shortDate` is how the sheet writes dates (its locale's),
 * when that is not the language's own way.
 */
export function numberFormats(language: string, shortDate?: string): Record<NumberFormatKey, { code: string | null; example: string }> {
  const own = FORMATS[sheetLanguage(language)];
  const formats = shortDate ? { ...own, date: shortDate, dateExample: formatValue(EXAMPLE_DATE, shortDate).text } : own;
  return {
    automatic: { code: null, example: '' },
    plainText: { code: '@', example: '' },
    number: { code: '#,##0.00', example: formats.number },
    percent: { code: '#,##0.00%', example: formats.percent },
    scientific: { code: '0.00E+00', example: formats.scientific },
    accounting: { code: '_("€"* #,##0.00_);_("€"* (#,##0.00);_("€"* "-"??_);_(@_)', example: formats.accounting },
    currency: formats.currency,
    date: { code: formats.date, example: formats.dateExample },
    time: { code: 'h:mm:ss', example: '15:59:00' },
    dateTime: { code: `${formats.date} h:mm:ss`, example: `${formats.dateExample} 15:59:00` },
    duration: { code: '[h]:mm:ss', example: '24:01:00' },
  };
}

/** How a region writes dates and decimals. */
export interface SheetRegion {
  dateOrder: 'mdy' | 'dmy' | 'ymd';
  /** A date's format code, "d-m-yyyy". */
  shortDate: string;
  decimal: string;
}

/** The parts of a locale tag, or null for one that is not valid. */
function localeOf(tag: string | undefined): Intl.Locale | null {
  try {
    return tag ? new Intl.Locale(tag) : null;
  } catch {
    return null;
  }
}

/**
 * Whose dates and decimals a sheet in English (or a language without formats
 * of its own) reads: the person's own date format, else the workspace's
 * country (its legal entity's), else the browser's. English on its own says
 * nothing about where someone is.
 */
export function sheetRegion(workspace: WorkspaceFormat = getWorkspaceFormat()): SheetRegion | null {
  const browser = typeof navigator === 'undefined' ? [] : (navigator.languages ?? []);
  const locale = [workspace.moneyLocale, ...browser].map(localeOf).find((l) => l && (l.region || l.language !== 'en'));
  if (!locale) return null;
  const written = shortDateOf(locale.toString());
  if (!written) return null;
  const decimal = new Intl.NumberFormat(locale.toString(), { numberingSystem: 'latn' }).formatToParts(1.5).find((p) => p.type === 'decimal')?.value ?? '.';
  const chosen = isExplicitDatePattern(workspace.dateFormat) ? workspace.dateFormat.toLowerCase() : null;
  return chosen ? { shortDate: chosen, dateOrder: orderOf(chosen), decimal } : { ...written, decimal };
}

function orderOf(code: string): SheetRegion['dateOrder'] {
  if (code.startsWith('y')) return 'ymd';
  return code.startsWith('d') ? 'dmy' : 'mdy';
}

const PLAIN_DATE: Record<SheetRegion['dateOrder'], string> = { dmy: 'd-m-yyyy', mdy: 'm/d/yyyy', ymd: 'yyyy-mm-dd' };

/** The short date of a locale as a format code: "5-9-2026" gives d-m-yyyy, "05/09/2026" dd/mm/yyyy. */
function shortDateOf(locale: string): Pick<SheetRegion, 'dateOrder' | 'shortDate'> | null {
  const parts = new Intl.DateTimeFormat(locale, { calendar: 'gregory', numberingSystem: 'latn', timeZone: 'UTC', year: 'numeric', month: 'numeric', day: 'numeric' })
    .formatToParts(new Date(Date.UTC(2026, 8, 5)))
    .filter((p) => p.value.replace(/[\u200e\u200f]/g, '') !== '');
  const codes: Partial<Record<Intl.DateTimeFormatPartTypes, string>> = { day: 'd', month: 'm', year: 'y' };
  const order = parts.map((p) => codes[p.type] ?? '').join('') as SheetRegion['dateOrder'];
  if (!(order in PLAIN_DATE)) return null;
  // Three parts with the same plain separator between them; anything more elaborate gets the usual code for its order.
  const [first, sep, second, sep2, third] = parts;
  const plain = parts.length === 5 && sep!.value === sep2!.value && /^[-/.]$/.test(sep!.value);
  if (!plain) return { dateOrder: order, shortDate: PLAIN_DATE[order] };
  const code = (p: Intl.DateTimeFormatPart) => (p.type === 'year' ? 'yyyy' : codes[p.type]!.repeat(p.value.length));
  return { dateOrder: order, shortDate: [first!, second!, third!].map(code).join(sep!.value) };
}

/**
 * Display and input conventions for the user's language. Dutch, Spanish and
 * French bring their own; in English (which the other languages read as) the
 * region says how dates are written, and whether "12,5" is a number.
 */
export function sheetLocale(language: string, region: SheetRegion | null = sheetRegion()): { format: FormatLocale; formula: FormulaLocale } {
  const sheet = sheetLanguage(language);
  const own = FORMAT_LOCALES[sheet];
  const format: FormatLocale =
    sheet === 'en' && region
      ? { ...own, dateOrder: region.dateOrder, shortDate: region.shortDate, otherDecimal: region.decimal === own.decimal ? 'clear' : 'always' }
      : { ...own, otherDecimal: 'clear' };
  return { format, formula: { decimal: format.decimal === ',' ? ',' : '.' } };
}
