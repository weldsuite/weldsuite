import type { TaxCategoryTemplate } from '../types';

type BeRate = Omit<TaxCategoryTemplate, 'name'> & { nl: string; fr: string };

/**
 * Belgian VAT rates, seeded when a BE entity is created: 21% standard, 12%
 * and 6% reduced, 0%.
 *
 * The boxes of the periodic return follow from the category, the rate and
 * the side of a ledger line (`rust/modules/books-tax/src/country_returns/be.rs`),
 * so the rates carry no box numbers. On a purchase whose VAT the buyer owes
 * itself the rate is the one of the supply.
 *
 * 2026: hotels and camping went from 6% to 12% and pesticides from 12% to
 * 21% on 1 March. That changes which rate a sale gets, not the rates.
 */
const rates: BeRate[] = [
  { nl: 'BTW 21%', fr: 'TVA 21 %', rate: '21.00', type: 'both', taxCategoryCode: 'standard', isDefault: true },
  { nl: 'BTW 12%', fr: 'TVA 12 %', rate: '12.00', type: 'both', taxCategoryCode: 'reduced' },
  { nl: 'BTW 6%', fr: 'TVA 6 %', rate: '6.00', type: 'both', taxCategoryCode: 'reduced' },
  { nl: 'BTW 0%', fr: 'TVA 0 %', rate: '0.00', type: 'both', taxCategoryCode: 'zero' },
  { nl: 'Vrijgesteld (artikel 44)', fr: 'Exempté (article 44)', rate: '0.00', type: 'both', taxCategoryCode: 'exempt' },
  // Sales without VAT: the customer owes it (boxes 44 and 45), or the supply is exempt (46 and 47).
  { nl: 'Medecontractant (btw verlegd)', fr: 'Cocontractant (autoliquidation)', rate: '0.00', type: 'sales', taxCategoryCode: 'reverse_charge' },
  { nl: 'Diensten aan EU-bedrijven', fr: 'Services à des entreprises de l’UE', rate: '0.00', type: 'sales', taxCategoryCode: 'eu_b2b_service' },
  { nl: 'Intracommunautaire levering', fr: 'Livraison intracommunautaire', rate: '0.00', type: 'sales', taxCategoryCode: 'eu_b2b_goods' },
  { nl: 'Uitvoer buiten de EU', fr: 'Exportation hors UE', rate: '0.00', type: 'sales', taxCategoryCode: 'export_goods' },
  // Purchases on which the buyer owes the VAT itself (boxes 86, 87 and 88).
  { nl: 'Aankoop medecontractant 21%', fr: 'Achat cocontractant 21 %', rate: '21.00', type: 'purchase', taxCategoryCode: 'reverse_charge' },
  { nl: 'Aankoop medecontractant 6%', fr: 'Achat cocontractant 6 %', rate: '6.00', type: 'purchase', taxCategoryCode: 'reverse_charge' },
  { nl: 'Aankoop goederen uit de EU 21%', fr: 'Achat de biens de l’UE 21 %', rate: '21.00', type: 'purchase', taxCategoryCode: 'eu_b2b_goods' },
  { nl: 'Aankoop goederen uit de EU 6%', fr: 'Achat de biens de l’UE 6 %', rate: '6.00', type: 'purchase', taxCategoryCode: 'eu_b2b_goods' },
  { nl: 'Aankoop diensten uit de EU 21%', fr: 'Achat de services de l’UE 21 %', rate: '21.00', type: 'purchase', taxCategoryCode: 'eu_b2b_service' },
  // Reported like the domestic reverse charge: box 87, VAT in 56.
  { nl: 'Aankoop diensten van buiten de EU 21%', fr: 'Achat de services hors UE 21 %', rate: '21.00', type: 'purchase', taxCategoryCode: 'reverse_charge' },
  // Import with the VAT moved to the return (licence ET 14.000): box 57.
  { nl: 'Invoer met verlegging 21%', fr: 'Importation avec report de TVA 21 %', rate: '21.00', type: 'purchase', taxCategoryCode: 'import_goods' },
];

/** The rates with their names in `language`. */
export function beTaxCategories(language: 'nl' | 'fr'): TaxCategoryTemplate[] {
  return rates.map(({ nl, fr, ...rest }) => ({ name: language === 'fr' ? fr : nl, ...rest }));
}
