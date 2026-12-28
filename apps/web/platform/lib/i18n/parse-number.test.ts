import { describe, expect, it } from 'vitest';
import { numberFieldText, parseLocaleNumber } from './parse-number';

describe('parseLocaleNumber', () => {
  it.each([
    ['195.000', 195000],
    ['195.000,50', 195000.5],
    ['1.500', 1500],
    ['-1.500', -1500],
    ['−1.500', -1500],
    ['1.234.567,89', 1234567.89],
    ['1500', 1500],
    ['1500,5', 1500.5],
    ['12.50', 12.5],
    ['1,234.50', 1234.5],
    ['0.125', 0.125],
    ['1234.567', null],
    ['0', 0],
    [' 7 ', 7],
  ])('reads %s in Dutch', (text, value) => {
    expect(parseLocaleNumber(text, 'nl-NL')).toBe(value);
  });

  it.each([
    ['195,000', 195000],
    ['195,000.50', 195000.5],
    ['1.5', 1.5],
    ['12,50', 12.5],
    ['1.234,50', 1234.5],
  ])('reads %s in English', (text, value) => {
    expect(parseLocaleNumber(text, 'en-GB')).toBe(value);
  });

  it('reads the spaces French and the apostrophes Swiss German group with', () => {
    expect(parseLocaleNumber(new Intl.NumberFormat('fr-FR').format(195000.5), 'fr-FR')).toBe(195000.5);
    expect(parseLocaleNumber('195 000,50', 'fr-FR')).toBe(195000.5);
    expect(parseLocaleNumber("195'000.50", 'de-CH')).toBe(195000.5);
  });

  it('refuses a point the language gives no meaning, rather than guess', () => {
    expect(parseLocaleNumber('195.000', 'fr-FR')).toBeNull();
  });

  it.each(['nl-NL', 'en-GB', 'es-ES', 'fr-FR', 'de-DE', 'pl-PL', 'hi-IN', 'ar-EG'])('reads back what %s writes', (locale) => {
    for (const value of [0, 7, 12.5, 1500, 195000, 1234567.89, -1500]) {
      expect(parseLocaleNumber(new Intl.NumberFormat(locale).format(value), locale)).toBe(value);
      expect(parseLocaleNumber(numberFieldText(value, locale), locale)).toBe(value);
    }
  });

  it.each(['', ' ', '-', '.', ',', 'a few', '12a', '1.2.3', '1,2,3', '1e5', '19.50.00'])('refuses %j', (text) => {
    expect(parseLocaleNumber(text, 'nl-NL')).toBeNull();
  });
});

describe('numberFieldText', () => {
  it('writes a stored number in the notation it is read in', () => {
    expect(numberFieldText('195000.50', 'nl-NL')).toBe('195000,5');
    expect(numberFieldText('195000.50', 'en-GB')).toBe('195000.5');
    expect(numberFieldText(0, 'nl-NL')).toBe('0');
    expect(numberFieldText(null, 'nl-NL')).toBe('');
  });
});
