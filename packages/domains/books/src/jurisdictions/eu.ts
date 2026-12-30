import type { TaxRateDecision, TaxResolutionContext } from './types';

const EU_COUNTRIES = new Set([
  'AT', 'BE', 'BG', 'CY', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI',
  'FR', 'GR', 'HR', 'HU', 'IE', 'IT', 'LT', 'LU', 'LV', 'MT',
  'NL', 'PL', 'PT', 'RO', 'SE', 'SI', 'SK',
]);

export function isEuCountry(country: string): boolean {
  return EU_COUNTRIES.has(country.toUpperCase());
}

/** Which VAT a seller in `seller` (an EU country, `standard` its standard rate) charges a buyer. */
export function resolveEuTaxRate(seller: string, standard: string, ctx: TaxResolutionContext): TaxRateDecision {
  const buyer = ctx.buyerCountry?.toUpperCase();
  if (!buyer || buyer === seller) {
    return { taxCategoryCode: 'standard', rate: standard, reasoning: 'Domestic sale' };
  }
  if (!isEuCountry(buyer)) {
    return { taxCategoryCode: 'export_goods', rate: '0.00', reasoning: 'Export outside the EU, exempt' };
  }
  if (ctx.isB2B && ctx.buyerVatNumber) {
    return ctx.productType === 'goods'
      ? { taxCategoryCode: 'eu_b2b_goods', rate: '0.00', reasoning: 'Intra-Community supply to a business (Article 138 VAT Directive)' }
      : { taxCategoryCode: 'eu_b2b_service', rate: '0.00', reasoning: 'Service to an EU business, reverse charge (Article 196 VAT Directive)' };
  }
  return { taxCategoryCode: 'standard', rate: standard, reasoning: "EU consumer: the seller's own VAT outside the One-Stop Shop" };
}

/**
 * `resolveEuTaxRate` for a country that keeps services to customers outside the EU apart from exports. Only
 * goods are an export: a service is not taxable in the seller's country (Articles 44 and 59 VAT Directive),
 * unless a consumer gets one that is supplied where the seller is.
 */
export function resolveSupplyTaxRate(seller: string, standard: string, ctx: TaxResolutionContext): TaxRateDecision {
  const service = ctx.productType === 'service' || ctx.productType === 'digital_service';
  if (!service || !ctx.buyerCountry || isEuCountry(ctx.buyerCountry)) return resolveEuTaxRate(seller, standard, ctx);
  return ctx.isB2B || ctx.productType === 'digital_service'
    ? { taxCategoryCode: 'outside_scope', rate: '0.00', reasoning: 'Service to a customer outside the EU, not taxable where the seller is' }
    : { taxCategoryCode: 'standard', rate: standard, reasoning: 'Service to a consumer, taxed where the seller is' };
}

/** A country whose return the customer copies by hand has no file: the backend calculates its boxes. */
export function noTaxReturnFile(country: string) {
  return () => Promise.reject(new Error(`WeldBooks makes no VAT return file for ${country}; it calculates the boxes`));
}
