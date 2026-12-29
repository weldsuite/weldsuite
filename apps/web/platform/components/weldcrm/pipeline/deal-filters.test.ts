import { describe, expect, it } from 'vitest';
import { dealCompanyOptions, matchesDealFilter, type FilterableDeal } from './deal-filters';

const deal = (overrides: Partial<FilterableDeal> = {}): FilterableDeal => ({
  stage: 'Stage_A',
  value: 25_000,
  probability: 50,
  company: { id: 'comp_Acme', name: 'Acme' },
  ...overrides,
});
const filter = (field: string, value: string, operator = 'is') => ({ id: 'f', field, operator, value });

describe('matchesDealFilter', () => {
  it('finds deals by company, stage, value and probability', () => {
    expect(matchesDealFilter(deal(), filter('company', 'comp_Acme'))).toBe(true);
    expect(matchesDealFilter(deal(), filter('company', 'comp_other'))).toBe(false);
    expect(matchesDealFilter(deal(), filter('stage', 'Stage_A'))).toBe(true);
    expect(matchesDealFilter(deal(), filter('value', '10000-100000'))).toBe(true);
    expect(matchesDealFilter(deal(), filter('value', '1000-10000'))).toBe(false);
    expect(matchesDealFilter(deal({ value: 250_000 }), filter('value', '100000+'))).toBe(true);
  });

  it('puts an amount on the edge of two ranges in one of them', () => {
    expect(matchesDealFilter(deal(), filter('probability', '25-50'))).toBe(false);
    expect(matchesDealFilter(deal(), filter('probability', '50-75'))).toBe(true);
    expect(matchesDealFilter(deal({ probability: 100 }), filter('probability', '75-100'))).toBe(true);
    expect(matchesDealFilter(deal({ value: 100_000 }), filter('value', '100000+'))).toBe(true);
    expect(matchesDealFilter(deal({ value: 100_000 }), filter('value', '10000-100000'))).toBe(false);
  });

  it('turns around with "is not"', () => {
    expect(matchesDealFilter(deal(), filter('company', 'comp_Acme', 'is not'))).toBe(false);
    expect(matchesDealFilter(deal({ company: undefined }), filter('company', 'comp_Acme', 'is not'))).toBe(true);
    expect(matchesDealFilter(deal(), filter('value', '0-1000', 'is not'))).toBe(true);
  });

  it('hides nothing while the filter is still being filled in', () => {
    expect(matchesDealFilter(deal(), filter('company', '', ''))).toBe(true);
    expect(matchesDealFilter(deal(), filter('company', '', 'is'))).toBe(true);
  });
});

describe('dealCompanyOptions', () => {
  it('offers every company on the board once, by name', () => {
    expect(
      dealCompanyOptions([
        deal({ company: { id: 'b', name: 'Beta' } }),
        deal({ company: { id: 'a', name: 'Alfa' } }),
        deal({ company: { id: 'b', name: 'Beta' } }),
        deal({ company: { id: '', name: 'Deleted company' } }),
        deal({ company: undefined }),
      ]),
    ).toEqual([
      { value: 'a', label: 'Alfa' },
      { value: 'b', label: 'Beta' },
    ]);
  });
});
