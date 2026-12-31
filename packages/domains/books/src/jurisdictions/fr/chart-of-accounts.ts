import type { ChartOfAccountsTemplateRow } from '../types';

/**
 * French chart of accounts, on the numbers of the general chart (plan
 * comptable général, state of 1 January 2026), seeded when a FR entity is
 * created. WeldBooks keeps the rate and the kind of VAT on the tax ledger,
 * so the VAT collected and deducted have one account each.
 */
export const frChartOfAccounts: ChartOfAccountsTemplateRow[] = [
  // Class 1: capital and long-term debt
  { code: '101000', name: 'Capital', type: 'equity', subtype: 'capital', normalSide: 'credit' },
  { code: '106100', name: 'Réserve légale', type: 'equity', subtype: 'retained_earnings', normalSide: 'credit' },
  { code: '106800', name: 'Autres réserves', type: 'equity', subtype: 'retained_earnings', normalSide: 'credit' },
  // Sole traders: the money the owner takes out or puts in.
  { code: '108000', name: 'Compte de l’exploitant', type: 'equity', subtype: 'capital', normalSide: 'debit', systemRole: 'private' },
  { code: '110000', name: 'Report à nouveau', type: 'equity', subtype: 'retained_earnings', normalSide: 'credit', isSystemAccount: true, systemRole: 'retained_earnings' },
  { code: '164000', name: 'Emprunts auprès des établissements de crédit', type: 'liability', subtype: 'accounts_payable', normalSide: 'credit' },

  // Class 2: fixed assets. Their VAT goes in line 19 of the return.
  { code: '205000', name: 'Logiciels, licences et droits similaires', type: 'asset', subtype: 'fixed_assets', normalSide: 'debit' },
  { code: '215400', name: 'Matériel industriel', type: 'asset', subtype: 'fixed_assets', normalSide: 'debit' },
  { code: '218100', name: 'Agencements et aménagements', type: 'asset', subtype: 'fixed_assets', normalSide: 'debit' },
  { code: '218200', name: 'Matériel de transport', type: 'asset', subtype: 'fixed_assets', normalSide: 'debit' },
  { code: '218300', name: 'Matériel de bureau et informatique', type: 'asset', subtype: 'fixed_assets', normalSide: 'debit', systemRole: 'fixed_assets' },
  { code: '218400', name: 'Mobilier', type: 'asset', subtype: 'fixed_assets', normalSide: 'debit' },
  { code: '275000', name: 'Dépôts et cautionnements versés', type: 'asset', subtype: 'other_assets', normalSide: 'debit' },
  { code: '281800', name: 'Amortissements des immobilisations', type: 'asset', subtype: 'fixed_assets', normalSide: 'credit', systemRole: 'accumulated_depreciation' },

  // Class 3: stock
  { code: '310000', name: 'Matières premières', type: 'asset', subtype: 'current_assets', normalSide: 'debit' },
  { code: '370000', name: 'Stocks de marchandises', type: 'asset', subtype: 'current_assets', normalSide: 'debit' },

  // Class 4: customers, suppliers, staff and the State
  { code: '401000', name: 'Fournisseurs', type: 'liability', subtype: 'accounts_payable', normalSide: 'credit', isSystemAccount: true, systemRole: 'accounts_payable' },
  { code: '408100', name: 'Fournisseurs, factures non parvenues', type: 'liability', subtype: 'accounts_payable', normalSide: 'credit' },
  { code: '411000', name: 'Clients', type: 'asset', subtype: 'accounts_receivable', normalSide: 'debit', isSystemAccount: true, systemRole: 'accounts_receivable' },
  { code: '419100', name: 'Clients, avances et acomptes reçus', type: 'liability', subtype: 'accounts_payable', normalSide: 'credit' },
  { code: '421000', name: 'Personnel, rémunérations dues', type: 'liability', subtype: 'accounts_payable', normalSide: 'credit', systemRole: 'payroll_liabilities' },
  { code: '431000', name: 'Sécurité sociale', type: 'liability', subtype: 'accounts_payable', normalSide: 'credit' },
  { code: '442100', name: 'Prélèvement à la source', type: 'liability', subtype: 'tax', normalSide: 'credit' },
  { code: '444000', name: 'État, impôts sur les bénéfices', type: 'liability', subtype: 'tax', normalSide: 'credit' },
  { code: '445510', name: 'TVA à décaisser', type: 'liability', subtype: 'tax', normalSide: 'credit' },
  { code: '445660', name: 'TVA déductible', type: 'asset', subtype: 'tax', normalSide: 'debit', isSystemAccount: true, systemRole: 'tax_input' },
  { code: '445670', name: 'Crédit de TVA à reporter', type: 'asset', subtype: 'tax', normalSide: 'debit' },
  { code: '445710', name: 'TVA collectée', type: 'liability', subtype: 'tax', normalSide: 'credit', isSystemAccount: true, systemRole: 'tax_payable' },
  { code: '447000', name: 'Autres impôts et taxes', type: 'liability', subtype: 'tax', normalSide: 'credit' },
  // A company: what a partner or director owes it or the other way round.
  { code: '455000', name: 'Associés, comptes courants', type: 'liability', subtype: 'accounts_payable', normalSide: 'credit', systemRole: 'director_current_account' },
  { code: '467000', name: 'Autres comptes débiteurs ou créditeurs', type: 'asset', subtype: 'current_assets', normalSide: 'debit' },
  { code: '486000', name: 'Charges constatées d’avance', type: 'asset', subtype: 'current_assets', normalSide: 'debit' },
  { code: '487000', name: 'Produits constatés d’avance', type: 'liability', subtype: 'accounts_payable', normalSide: 'credit' },

  // Class 5: money
  { code: '512000', name: 'Banque', type: 'asset', subtype: 'bank', normalSide: 'debit' },
  { code: '530000', name: 'Caisse', type: 'asset', subtype: 'cash', normalSide: 'debit' },
  { code: '580000', name: 'Virements internes', type: 'asset', subtype: 'current_assets', normalSide: 'debit', systemRole: 'transfers_in_transit' },

  // Class 6: costs
  { code: '601000', name: 'Achats de matières premières', type: 'expense', subtype: 'cost_of_goods_sold', normalSide: 'debit' },
  { code: '603700', name: 'Variation des stocks de marchandises', type: 'expense', subtype: 'cost_of_goods_sold', normalSide: 'debit' },
  { code: '604000', name: 'Achats d’études et de prestations de services', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '606100', name: 'Eau et énergie', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '606300', name: 'Petit équipement et entretien', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '606400', name: 'Fournitures administratives', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '607000', name: 'Achats de marchandises', type: 'expense', subtype: 'cost_of_goods_sold', normalSide: 'debit' },
  { code: '611000', name: 'Sous-traitance générale', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '613200', name: 'Locations immobilières', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '613500', name: 'Locations mobilières', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '615000', name: 'Entretien et réparations', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '616000', name: 'Primes d’assurance', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '618000', name: 'Services extérieurs divers', type: 'expense', subtype: 'operating_expense', normalSide: 'debit', systemRole: 'general_expense' },
  { code: '622600', name: 'Honoraires', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '623000', name: 'Publicité et communication', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '624000', name: 'Transports', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '625100', name: 'Voyages et déplacements', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '625700', name: 'Réceptions', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '626000', name: 'Frais postaux et télécommunications', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '627000', name: 'Services bancaires', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '635000', name: 'Impôts et taxes', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '641000', name: 'Rémunérations du personnel', type: 'expense', subtype: 'operating_expense', normalSide: 'debit', systemRole: 'payroll_wages_expense' },
  { code: '645000', name: 'Cotisations sociales', type: 'expense', subtype: 'operating_expense', normalSide: 'debit', systemRole: 'payroll_tax_expense' },
  { code: '651000', name: 'Licences et abonnements logiciels', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '654000', name: 'Pertes sur créances irrécouvrables', type: 'expense', subtype: 'operating_expense', normalSide: 'debit', systemRole: 'bad_debt_expense' },
  { code: '656000', name: 'Pertes de change commerciales', type: 'expense', subtype: 'other_expense', normalSide: 'debit', isSystemAccount: true, systemRole: 'realized_fx_loss' },
  // Small differences between a payment and what it settles.
  { code: '658000', name: 'Écarts de règlement et charges diverses', type: 'expense', subtype: 'operating_expense', normalSide: 'debit', systemRole: 'rounding' },
  { code: '661000', name: 'Charges d’intérêts', type: 'expense', subtype: 'other_expense', normalSide: 'debit' },
  { code: '678000', name: 'Charges exceptionnelles', type: 'expense', subtype: 'other_expense', normalSide: 'debit' },
  { code: '681100', name: 'Dotations aux amortissements', type: 'expense', subtype: 'operating_expense', normalSide: 'debit', systemRole: 'depreciation_expense' },
  { code: '695000', name: 'Impôts sur les bénéfices', type: 'expense', subtype: 'other_expense', normalSide: 'debit' },

  // Class 7: income
  { code: '706000', name: 'Prestations de services', type: 'revenue', subtype: 'service_revenue', normalSide: 'credit' },
  { code: '707000', name: 'Ventes de marchandises', type: 'revenue', subtype: 'sales', normalSide: 'credit', isSystemAccount: true, systemRole: 'sales_revenue' },
  { code: '708500', name: 'Ports et frais facturés', type: 'revenue', subtype: 'sales', normalSide: 'credit' },
  { code: '709000', name: 'Rabais, remises et ristournes accordés', type: 'revenue', subtype: 'sales', normalSide: 'debit' },
  { code: '756000', name: 'Gains de change commerciaux', type: 'revenue', subtype: 'other_income', normalSide: 'credit', isSystemAccount: true, systemRole: 'realized_fx_gain' },
  { code: '758000', name: 'Produits divers de gestion', type: 'revenue', subtype: 'other_income', normalSide: 'credit' },
  { code: '768000', name: 'Produits financiers', type: 'revenue', subtype: 'other_income', normalSide: 'credit' },
  { code: '778000', name: 'Produits exceptionnels', type: 'revenue', subtype: 'other_income', normalSide: 'credit' },
];
