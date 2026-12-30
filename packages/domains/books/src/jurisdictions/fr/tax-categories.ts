import type { TaxCategoryTemplate } from '../types';

/**
 * French VAT rates, seeded when a FR entity is created: 20% standard, 10%
 * and 5.5% reduced, 2.1% (press, medicines that are reimbursed). They are the
 * rates of mainland France; Corsica and the overseas departments have others.
 *
 * The lines of the CA3 follow from the category, the rate and the side of a
 * ledger line (`rust/modules/books-tax/src/country_returns/fr.rs`), so the
 * rates carry no line numbers. On a purchase whose VAT the buyer owes itself
 * the rate is the one of the supply. That includes imports: since 2022 their
 * VAT is declared on the CA3 and no longer paid to customs.
 */
export const frTaxCategories: TaxCategoryTemplate[] = [
  { name: 'TVA 20 %', rate: '20.00', type: 'both', taxCategoryCode: 'standard', isDefault: true },
  { name: 'TVA 10 %', rate: '10.00', type: 'both', taxCategoryCode: 'reduced' },
  { name: 'TVA 5,5 %', rate: '5.50', type: 'both', taxCategoryCode: 'reduced' },
  { name: 'TVA 2,1 %', rate: '2.10', type: 'both', taxCategoryCode: 'reduced' },
  { name: 'Exonéré de TVA (art. 261 du CGI)', rate: '0.00', type: 'both', taxCategoryCode: 'exempt' },
  // Sales without French VAT.
  { name: 'Autoliquidation par le client (sous-traitance BTP)', rate: '0.00', type: 'sales', taxCategoryCode: 'reverse_charge' },
  { name: 'Services à des entreprises de l’UE', rate: '0.00', type: 'sales', taxCategoryCode: 'eu_b2b_service' },
  { name: 'Livraison intracommunautaire', rate: '0.00', type: 'sales', taxCategoryCode: 'eu_b2b_goods' },
  { name: 'Exportation hors UE', rate: '0.00', type: 'sales', taxCategoryCode: 'export_goods' },
  { name: 'Services hors UE (non soumis à la TVA)', rate: '0.00', type: 'sales', taxCategoryCode: 'outside_scope' },
  // Purchases on which the buyer owes the VAT itself.
  { name: 'Acquisition intracommunautaire 20 %', rate: '20.00', type: 'purchase', taxCategoryCode: 'eu_b2b_goods' },
  { name: 'Acquisition intracommunautaire 10 %', rate: '10.00', type: 'purchase', taxCategoryCode: 'eu_b2b_goods' },
  { name: 'Acquisition intracommunautaire 5,5 %', rate: '5.50', type: 'purchase', taxCategoryCode: 'eu_b2b_goods' },
  { name: 'Services d’un prestataire étranger 20 %', rate: '20.00', type: 'purchase', taxCategoryCode: 'eu_b2b_service' },
  { name: 'Achat en autoliquidation 20 % (sous-traitance BTP)', rate: '20.00', type: 'purchase', taxCategoryCode: 'reverse_charge' },
  { name: 'Importation 20 %', rate: '20.00', type: 'purchase', taxCategoryCode: 'import_goods' },
  { name: 'Importation 10 %', rate: '10.00', type: 'purchase', taxCategoryCode: 'import_goods' },
  { name: 'Importation 5,5 %', rate: '5.50', type: 'purchase', taxCategoryCode: 'import_goods' },
];
