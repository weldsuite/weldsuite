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

  it.each(['BE', 'DE', 'FR'] as const)('has a name for every box, group and manual amount of the form of %s', (country) => {
    const labels = en.weldbooksVatReport.countries[country];
    const { groups, manual } = vatReportForm(country);
    expect(Object.keys(labels.groups)).toEqual(groups.map((group) => group.key));
    expect(new Set(Object.keys(labels.boxes))).toEqual(new Set(groups.flatMap((group) => group.boxes)));
    expect(Object.keys(labels.manual)).toEqual(manual);
  });

  it('copies German amounts without VAT in whole euros, and VAT with cents', () => {
    expect(boxesToCopy({ b81: 1000, b66: 38.7, b83: -12.5 }, vatReportForm('DE'))).toBe('81\t1000\n66\t38,70\n83\t-12,50');
  });

  it('copies every French amount in whole euros, a line with its two amounts', () => {
    expect(boxesToCopy({ bA1: 1000, b08: 1000, t08: 200, b28: 200 }, vatReportForm('FR'))).toBe('A1\t1000\n08\t1000\n08\t200\n28\t200');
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
