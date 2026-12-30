import { afterEach, describe, expect, it } from 'vitest';
import { setRuntimeConfig } from '@/lib/runtime-config';
import { NO_JURISDICTION_FEATURES, type JurisdictionFeatures } from './jurisdiction';
import {
  isWeldbooksHrefVisible,
  WELDBOOKS_ANNUAL_REPORTS_HREF,
  WELDBOOKS_PAY_BILLS_HREF,
  WELDBOOKS_QUOTES_HREF,
  WELDBOOKS_TAX_HREF,
  WELDBOOKS_UNBILLED_TIME_HREF,
} from './jurisdiction-menu';

const nl: JurisdictionFeatures = { ...NO_JURISDICTION_FEATURES, vatReturn: true, icp: true };
const us: JurisdictionFeatures = { ...NO_JURISDICTION_FEATURES, salesTax: true };

afterEach(() => setRuntimeConfig(null));

describe('VAT returns menu entry', () => {
  it('is shown for a country whose return is copied by hand, without the annual reports of the KvK', () => {
    const be: JurisdictionFeatures = { ...NO_JURISDICTION_FEATURES, vatReport: true };
    expect(isWeldbooksHrefVisible(WELDBOOKS_TAX_HREF, { known: true, features: be })).toBe(true);
    expect(isWeldbooksHrefVisible(WELDBOOKS_TAX_HREF, { known: false, features: be })).toBe(false);
    expect(isWeldbooksHrefVisible(WELDBOOKS_TAX_HREF, { known: true, features: us })).toBe(false);
    expect(isWeldbooksHrefVisible(WELDBOOKS_ANNUAL_REPORTS_HREF, { known: true, features: be })).toBe(false);
  });
});

describe('annual reports menu entry', () => {
  it('is shown for a Dutch entity on an install that has it', () => {
    setRuntimeConfig({ backend: 'rust', unavailableFeatures: [] });
    expect(isWeldbooksHrefVisible(WELDBOOKS_ANNUAL_REPORTS_HREF, { known: true, features: nl })).toBe(true);
  });

  it('is hidden for other countries and until the jurisdiction is known', () => {
    setRuntimeConfig({ backend: 'rust', unavailableFeatures: [] });
    expect(isWeldbooksHrefVisible(WELDBOOKS_ANNUAL_REPORTS_HREF, { known: true, features: us })).toBe(false);
    expect(isWeldbooksHrefVisible(WELDBOOKS_ANNUAL_REPORTS_HREF, { known: false, features: nl })).toBe(false);
  });

  it('is hidden when the install lacks the annual reports', () => {
    setRuntimeConfig({ backend: 'rust', unavailableFeatures: ['annual-reports'] });
    expect(isWeldbooksHrefVisible(WELDBOOKS_ANNUAL_REPORTS_HREF, { known: true, features: nl })).toBe(false);
  });
});

describe('pay bills menu entry', () => {
  it('is shown where bills are paid by SEPA file, and only once the country is known', () => {
    expect(isWeldbooksHrefVisible(WELDBOOKS_PAY_BILLS_HREF, { known: true, features: nl })).toBe(true);
    expect(isWeldbooksHrefVisible(WELDBOOKS_PAY_BILLS_HREF, { known: false, features: nl })).toBe(false);
  });

  it('is hidden for American, Indian and Brazilian companies', () => {
    for (const features of [us, { ...NO_JURISDICTION_FEATURES, gstReturn: true }, { ...NO_JURISDICTION_FEATURES, brTaxReturn: true }]) {
      expect(isWeldbooksHrefVisible(WELDBOOKS_PAY_BILLS_HREF, { known: true, features })).toBe(false);
    }
  });
});

describe('quotes menu entry', () => {
  it('is shown on an install that has quotes, whatever the country, and while the jurisdiction loads', () => {
    setRuntimeConfig({ backend: 'rust', unavailableFeatures: [] });
    expect(isWeldbooksHrefVisible(WELDBOOKS_QUOTES_HREF, { known: true, features: us })).toBe(true);
    expect(isWeldbooksHrefVisible(WELDBOOKS_QUOTES_HREF, { known: false, features: nl })).toBe(true);
  });

  it('is hidden when the install lacks quotes', () => {
    setRuntimeConfig({ backend: 'rust', unavailableFeatures: ['books-quotes'] });
    expect(isWeldbooksHrefVisible(WELDBOOKS_QUOTES_HREF, { known: true, features: nl })).toBe(false);
  });
});

describe('unbilled time menu entry', () => {
  it('is shown on an install that bills time, whatever the country, and while the jurisdiction loads', () => {
    setRuntimeConfig({ backend: 'rust', unavailableFeatures: [] });
    expect(isWeldbooksHrefVisible(WELDBOOKS_UNBILLED_TIME_HREF, { known: true, features: us })).toBe(true);
    expect(isWeldbooksHrefVisible(WELDBOOKS_UNBILLED_TIME_HREF, { known: false, features: nl })).toBe(true);
  });

  it('is hidden when the install lacks time billing', () => {
    setRuntimeConfig({ backend: 'rust', unavailableFeatures: ['books-time-billing'] });
    expect(isWeldbooksHrefVisible(WELDBOOKS_UNBILLED_TIME_HREF, { known: true, features: nl })).toBe(false);
  });
});
