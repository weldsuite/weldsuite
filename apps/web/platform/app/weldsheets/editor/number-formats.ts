import { FORMAT_LOCALES, type FormatLanguage, type FormatLocale, type FormulaLocale } from '@weldsuite/sheets-engine';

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
  return Object.hasOwn(FORMAT_LOCALES, language) ? (language as FormatLanguage) : 'en';
}

/** What the format menu writes and shows per language; 1000.12 and 26 September 2026 as examples. */
interface LanguageFormats {
  date: string;
  number: string;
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
    scientific: '1.00E+03',
    accounting: '€1,000.12',
    currency: { code: '"€"#,##0.00;-"€"#,##0.00', example: '€1,000.12' },
    dateExample: '9/26/2026',
  },
  nl: {
    date: 'd-m-yyyy',
    number: '1.000,12',
    scientific: '1,00E+03',
    accounting: '€1.000,12',
    currency: { code: '"€ "#,##0.00;"€ "-#,##0.00', example: '€ 1.000,12' },
    dateExample: '26-9-2026',
  },
  es: {
    date: 'd/m/yyyy',
    number: '1.000,12',
    scientific: '1,00E+03',
    accounting: '€1.000,12',
    currency: { code: '#,##0.00" €";-#,##0.00" €"', example: '1.000,12 €' },
    dateExample: '26/9/2026',
  },
  fr: {
    date: 'dd/mm/yyyy',
    number: '1\u202f000,12',
    scientific: '1,00E+03',
    accounting: '€1\u202f000,12',
    currency: { code: '#,##0.00" €";-#,##0.00" €"', example: '1\u202f000,12 €' },
    dateExample: '26/09/2026',
  },
};

/** Format codes for the toolbar's format menu, with an example of each. `null` clears the format. */
export function numberFormats(language: string): Record<NumberFormatKey, { code: string | null; example: string }> {
  const formats = FORMATS[sheetLanguage(language)];
  return {
    automatic: { code: null, example: '' },
    plainText: { code: '@', example: '' },
    number: { code: '#,##0.00', example: formats.number },
    percent: { code: '#,##0.00%', example: `${formats.number}%` },
    scientific: { code: '0.00E+00', example: formats.scientific },
    accounting: { code: '_("€"* #,##0.00_);_("€"* (#,##0.00);_("€"* "-"??_);_(@_)', example: formats.accounting },
    currency: formats.currency,
    date: { code: formats.date, example: formats.dateExample },
    time: { code: 'h:mm:ss', example: '15:59:00' },
    dateTime: { code: `${formats.date} h:mm:ss`, example: `${formats.dateExample} 15:59:00` },
    duration: { code: '[h]:mm:ss', example: '24:01:00' },
  };
}

/** Display and input conventions for the user's language. */
export function sheetLocale(language: string): { format: FormatLocale; formula: FormulaLocale } {
  const format = FORMAT_LOCALES[sheetLanguage(language)];
  return { format, formula: { decimal: format.decimal === ',' ? ',' : '.' } };
}
