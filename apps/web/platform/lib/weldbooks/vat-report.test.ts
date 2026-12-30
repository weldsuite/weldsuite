import { describe, expect, it } from 'vitest';
import { en } from '@weldsuite/i18n/locales/en';
import { amountToCopy, boxesToCopy, readAmount, vatReportCountry, vatReportForm } from './vat-report';

describe('VAT returns copied by hand', () => {
  const form = vatReportForm('BE');

  it('knows which countries copy their return', () => {
    expect(vatReportCountry('be')).toBe('BE');
    expect(vatReportCountry('NL')).toBeNull();
    expect(vatReportCountry(null)).toBeNull();
  });

  it('has a name for every box, group and correction of the form', () => {
    const labels = en.weldbooksVatReport.countries.BE;
    expect(Object.keys(labels.groups)).toEqual(form.groups.map((group) => group.key));
    expect(Object.keys(labels.boxes).sort()).toEqual(form.groups.flatMap((group) => group.boxes).sort());
    expect(Object.keys(labels.corrections)).toEqual(form.corrections);
  });

  it('copies amounts the way the form takes them', () => {
    expect(amountToCopy(1234.5, form)).toBe('1234,50');
    expect(boxesToCopy({ b03: 1000, b54: 210, b71: 210, b01: 0, r5a: 210 }, form)).toBe('03\t1000,00\n54\t210,00\n71\t210,00');
    expect(boxesToCopy(null, form)).toBe('');
  });

  it('reads typed amounts with a comma or a point', () => {
    expect(readAmount(' 12,50 ')).toBe(12.5);
    expect(readAmount('12.5')).toBe(12.5);
    expect(readAmount('')).toBe(0);
    for (const wrong of ['-1', 'abc', '1.234,50', '1,234']) expect(readAmount(wrong)).toBeNull();
  });
});
