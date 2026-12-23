import { describe, expect, it } from 'vitest';
import { formatValue, parseInput } from '@weldsuite/sheets-engine';
import { numberFormats, sheetLanguage, sheetLocale, sheetRegion, type NumberFormatKey } from './number-formats';
import { formatKeyOf } from './toolbar';

const SAMPLE = 1000.123;

/** Accounting pads with spaces and French groups with a narrow no-break space; compare with plain ones. */
const plain = (text: string) => text.replace(/\s+/g, ' ').trim();

const GROUPED_PERCENT: Record<string, string> = {
  en: '19,980.00%',
  nl: '19.980,00%',
  es: '19.980,00%',
  fr: '19\u202f980,00%',
};

describe('number format menu', () => {
  for (const language of ['en', 'nl', 'es', 'fr']) {
    const locale = sheetLocale(language).format;
    const formats = numberFormats(language);

    it(`${language}: every example is what its code renders`, () => {
      const skip: NumberFormatKey[] = ['automatic', 'plainText', 'date', 'time', 'dateTime', 'duration'];
      for (const [key, { code, example }] of Object.entries(formats) as [NumberFormatKey, { code: string | null; example: string }][]) {
        if (skip.includes(key) || !code) continue;
        const text = formatValue(key === 'percent' ? 0.10123 : SAMPLE, code, locale).text;
        expect(plain(text), key).toBe(plain(example));
      }
    });

    it(`${language}: the date examples are what their codes render`, () => {
      // 26 September 2026 15:59, as a serial date.
      const serial = 46291 + (15 * 60 + 59) / (24 * 60);
      expect(formatValue(Math.floor(serial), formats.date.code ?? '', locale).text).toBe(formats.date.example);
      expect(formatValue(serial, formats.dateTime.code ?? '', locale).text).toBe(formats.dateTime.example);
    });

    it(`${language}: percent is grouped`, () => {
      expect(formatValue(199.8, formats.percent.code ?? '', locale).text).toBe(GROUPED_PERCENT[language]);
    });
  }

  it('negative currency follows the language', () => {
    const negative = (language: string) => formatValue(-15.5, numberFormats(language).currency.code ?? '', sheetLocale(language).format).text;
    expect(negative('en')).toBe('-€15.50');
    expect(negative('nl')).toBe('€ -15,50');
    expect(negative('es')).toBe('-15,50 €');
    expect(negative('fr')).toBe('-15,50 €');
  });

  it('reads Spanish and French with a decimal comma, and other languages as English', () => {
    expect(sheetLocale('es').formula.decimal).toBe(',');
    expect(sheetLocale('fr').format.monthNames[0]).toBe('janvier');
    expect(sheetLanguage('de')).toBe('en');
    expect(sheetLanguage('constructor')).toBe('en');
    expect(sheetLocale('de').formula.decimal).toBe('.');
  });
});

describe('the country a sheet in English is used in', () => {
  const dutch = sheetRegion({ moneyLocale: 'nl-NL', dateLocale: 'en-NL', dateFormat: 'MM/DD/YYYY' });

  it('says how dates are written: the workspace\'s, unless the person chose a format', () => {
    expect(dutch).toEqual({ dateOrder: 'dmy', shortDate: 'd-m-yyyy', decimal: ',' });
    expect(sheetRegion({ moneyLocale: 'en-US' })).toMatchObject({ dateOrder: 'mdy', shortDate: 'm/d/yyyy', decimal: '.' });
    expect(sheetRegion({ moneyLocale: 'en-GB' })).toMatchObject({ dateOrder: 'dmy', shortDate: 'dd/mm/yyyy' });
    expect(sheetRegion({ moneyLocale: 'sv-SE' })).toMatchObject({ dateOrder: 'ymd', shortDate: 'yyyy-mm-dd' });
    // Written with spaces: the usual code for the order.
    expect(sheetRegion({ moneyLocale: 'hu-HU' })).toMatchObject({ dateOrder: 'ymd', shortDate: 'yyyy-mm-dd' });
    expect(sheetRegion({ moneyLocale: 'en-US', dateFormat: 'DD.MM.YYYY' })).toMatchObject({ dateOrder: 'dmy', shortDate: 'dd.mm.yyyy' });
  });

  it('is what typed dates and amounts are read by', () => {
    const { format } = sheetLocale('en', dutch);
    const typed = (text: string) => parseInput(text, { locale: format });
    const january5 = 46392;
    expect(typed('5-1-2027')).toEqual({ kind: 'value', value: january5, numFmt: 'd-m-yyyy' });
    expect(typed('12,5')).toEqual({ kind: 'value', value: 12.5 });
    expect(typed('1,250')).toEqual({ kind: 'value', value: 1250, numFmt: '#,##0' });
    expect(numberFormats('en', format.shortDate).date).toEqual({ code: 'd-m-yyyy', example: '26-9-2026' });
    // Other languages keep their own way.
    expect(sheetLocale('fr', dutch).format.shortDate).toBeUndefined();
  });
});

describe('the format the menu ticks', () => {
  it('is the one that writes the code, else the one of its kind', () => {
    expect(formatKeyOf(undefined)).toBe('automatic');
    expect(formatKeyOf('d-m-yyyy')).toBe('date');
    expect(formatKeyOf('d-mmm')).toBe('date');
    expect(formatKeyOf('yyyy-mm-dd h:mm')).toBe('dateTime');
    expect(formatKeyOf('0%')).toBe('percent');
    expect(formatKeyOf('"€"#,##0')).toBe('currency');
    expect(formatKeyOf('#,##0')).toBe('number');
    expect(formatKeyOf('# ?/?')).toBe('');
  });
});
