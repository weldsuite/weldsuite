import { isFeatureAvailable } from '@/lib/edition';
import type { JurisdictionFeatures } from './jurisdiction';

export const WELDBOOKS_TAX_HREF = '/weldbooks/vat';
export const WELDBOOKS_ANNUAL_REPORTS_HREF = '/weldbooks/annual-reports';
export const WELDBOOKS_FORM_1099_HREF = '/weldbooks/form-1099';
export const WELDBOOKS_RECEIVED_NFE_HREF = '/weldbooks/received-nfe';
export const WELDBOOKS_PAY_BILLS_HREF = '/weldbooks/purchases/pay';
export const WELDBOOKS_QUOTES_HREF = '/weldbooks/quotes';
export const WELDBOOKS_UNBILLED_TIME_HREF = '/weldbooks/time/unbilled';

/** Screens that only exist for jurisdictions with US sales tax. */
export const WELDBOOKS_SALES_TAX_HREFS: ReadonlySet<string> = new Set([
  '/weldbooks/sales-tax',
  '/weldbooks/sales-tax/certificates',
  '/weldbooks/sales-tax/nexus',
  '/weldbooks/tax-calendar',
  '/weldbooks/payment-runs',
  '/weldbooks/deposits',
  '/weldbooks/banking/statements',
  '/weldbooks/reports/tax-worksheet',
]);

/**
 * Whether the entity's country pays by SEPA file: not the United States (payment runs instead), India
 * or Brazil. Read from the tax regime, because the jurisdictions have no flag of their own for it.
 */
export function offersSepaBatches(features: JurisdictionFeatures): boolean {
  return !features.salesTax && !features.gstReturn && !features.brTaxReturn;
}

/**
 * Whether the WeldBooks menu entry for `href` is offered to the selected
 * entity. The sidebar and the command palette both read this, so a Dutch
 * entity never gets a US-only page from either. Until the jurisdiction is
 * known (`known` false) every gated entry stays hidden.
 */
export function isWeldbooksHrefVisible(
  href: string,
  { known, features }: Readonly<{ known: boolean; features: JurisdictionFeatures }>,
): boolean {
  if (href === WELDBOOKS_TAX_HREF) {
    return known && Boolean(features.vatReturn || features.vatReport || features.gstReturn || features.brTaxReturn);
  }
  // The KvK jaarrekening: Dutch entities only (the jurisdiction with the BTW return), on installs that have it.
  if (href === WELDBOOKS_ANNUAL_REPORTS_HREF) return known && features.vatReturn && isFeatureAvailable('annual-reports');
  if (href === WELDBOOKS_RECEIVED_NFE_HREF) return known && features.fiscalDocuments;
  // Quotes are built only in Rust (edition feature `books-quotes`).
  if (href === WELDBOOKS_QUOTES_HREF) return isFeatureAvailable('books-quotes');
  // Unbilled time is built only in Rust (edition feature `books-time-billing`).
  if (href === WELDBOOKS_UNBILLED_TIME_HREF) return isFeatureAvailable('books-time-billing');
  if (href === WELDBOOKS_PAY_BILLS_HREF) return known && offersSepaBatches(features);
  if (href === WELDBOOKS_FORM_1099_HREF) return known && features.form1099;
  if (WELDBOOKS_SALES_TAX_HREFS.has(href)) return known && features.salesTax;
  return true;
}
