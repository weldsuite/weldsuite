import { describe, expect, it } from 'vitest';
import { formatValue } from '@weldsuite/sheets-engine';
import { numberFormats, sheetLanguage, sheetLocale, type NumberFormatKey } from './number-formats';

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
        const text = formatValue(key === 'percent' ? SAMPLE / 100 : SAMPLE, code, locale).text;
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
