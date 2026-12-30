import type { TaxCategoryTemplate } from '../types';

/**
 * German VAT rates, seeded when a DE entity is created: 19% standard, 7%
 * reduced, 0% (solar panels on homes, § 12 (3) UStG).
 *
 * The boxes (Kennzahlen) of the advance return follow from the category, the
 * rate and the side of a ledger line
 * (`rust/modules/books-tax/src/country_returns/de.rs`), so the rates carry
 * no box numbers. On a purchase whose VAT the buyer owes itself the rate is
 * the one of the supply. Import VAT is paid to customs, so it has no rate:
 * the user fills it in on the return.
 *
 * 2026: food in restaurants went from 19% to 7% on 1 January. That changes
 * which rate a sale gets, not the rates. 2027 changes nothing.
 */
export const deTaxCategories: TaxCategoryTemplate[] = [
  { name: 'USt 19 %', rate: '19.00', type: 'both', taxCategoryCode: 'standard', isDefault: true },
  { name: 'USt 7 %', rate: '7.00', type: 'both', taxCategoryCode: 'reduced' },
  { name: 'USt 0 % (Photovoltaik)', rate: '0.00', type: 'both', taxCategoryCode: 'zero' },
  { name: 'Steuerfrei (§ 4 UStG)', rate: '0.00', type: 'both', taxCategoryCode: 'exempt' },
  // Sales without German VAT.
  { name: 'Steuerschuld des Kunden (§ 13b UStG)', rate: '0.00', type: 'sales', taxCategoryCode: 'reverse_charge' },
  { name: 'Leistungen an EU-Unternehmen', rate: '0.00', type: 'sales', taxCategoryCode: 'eu_b2b_service' },
  { name: 'Innergemeinschaftliche Lieferung', rate: '0.00', type: 'sales', taxCategoryCode: 'eu_b2b_goods' },
  { name: 'Ausfuhr in Drittländer', rate: '0.00', type: 'sales', taxCategoryCode: 'export_goods' },
  { name: 'Leistungen außerhalb der EU (nicht steuerbar)', rate: '0.00', type: 'sales', taxCategoryCode: 'outside_scope' },
  // Purchases on which the buyer owes the VAT itself.
  { name: 'Innergemeinschaftlicher Erwerb 19 %', rate: '19.00', type: 'purchase', taxCategoryCode: 'eu_b2b_goods' },
  { name: 'Innergemeinschaftlicher Erwerb 7 %', rate: '7.00', type: 'purchase', taxCategoryCode: 'eu_b2b_goods' },
  { name: 'Leistungen von EU-Unternehmen 19 % (§ 13b UStG)', rate: '19.00', type: 'purchase', taxCategoryCode: 'eu_b2b_service' },
  { name: 'Andere Leistungen nach § 13b UStG 19 %', rate: '19.00', type: 'purchase', taxCategoryCode: 'reverse_charge' },
];
