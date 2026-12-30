import type { ChartOfAccountsTemplateRow } from '../types';

/** A row with its name in Dutch and in French: a Belgian company keeps its books in the language of its region. */
type BeRow = Omit<ChartOfAccountsTemplateRow, 'name'> & { nl: string; fr: string };

/**
 * Belgian chart of accounts, on the numbers of the minimum standard chart
 * (MAR / PCMN, royal decree of 21 October 2018), seeded when a BE entity is
 * created. The class decides the box of a purchase on the VAT return: class
 * 60 is goods (81), class 2 is investments (83), the rest services and
 * other goods (82).
 */
const rows: BeRow[] = [
  // Class 1: equity and long-term debt
  { code: '100000', nl: 'Geplaatst kapitaal', fr: 'Capital souscrit', type: 'equity', subtype: 'capital', normalSide: 'credit' },
  { code: '110000', nl: 'Beschikbare inbreng buiten kapitaal', fr: 'Apport disponible hors capital', type: 'equity', subtype: 'capital', normalSide: 'credit' },
  { code: '130000', nl: 'Wettelijke reserve', fr: 'Réserve légale', type: 'equity', subtype: 'retained_earnings', normalSide: 'credit' },
  { code: '133000', nl: 'Beschikbare reserves', fr: 'Réserves disponibles', type: 'equity', subtype: 'retained_earnings', normalSide: 'credit' },
  { code: '140000', nl: 'Overgedragen winst (verlies)', fr: 'Bénéfice (perte) reporté(e)', type: 'equity', subtype: 'retained_earnings', normalSide: 'credit', isSystemAccount: true, systemRole: 'retained_earnings' },
  // Sole traders: the owner's current account.
  { code: '149000', nl: 'Privé-opnamen en -stortingen', fr: 'Prélèvements et apports privés', type: 'equity', subtype: 'capital', normalSide: 'debit', systemRole: 'private' },
  { code: '173000', nl: 'Kredietinstellingen op meer dan één jaar', fr: 'Établissements de crédit à plus d’un an', type: 'liability', subtype: 'accounts_payable', normalSide: 'credit' },

  // Class 2: fixed assets. Fixed assets book on 240000 / 240900 / 630200 unless an asset names other accounts.
  { code: '210000', nl: 'Immateriële vaste activa', fr: 'Immobilisations incorporelles', type: 'asset', subtype: 'fixed_assets', normalSide: 'debit' },
  { code: '230000', nl: 'Installaties, machines en uitrusting', fr: 'Installations, machines et outillage', type: 'asset', subtype: 'fixed_assets', normalSide: 'debit' },
  { code: '240000', nl: 'Meubilair en kantoormateriaal', fr: 'Mobilier et matériel de bureau', type: 'asset', subtype: 'fixed_assets', normalSide: 'debit', systemRole: 'fixed_assets' },
  { code: '240900', nl: 'Geboekte afschrijvingen', fr: 'Amortissements actés', type: 'asset', subtype: 'fixed_assets', normalSide: 'credit', systemRole: 'accumulated_depreciation' },
  { code: '241000', nl: 'Rollend materieel', fr: 'Matériel roulant', type: 'asset', subtype: 'fixed_assets', normalSide: 'debit' },
  { code: '288000', nl: 'Borgtochten betaald in contanten', fr: 'Cautionnements versés en numéraire', type: 'asset', subtype: 'other_assets', normalSide: 'debit' },

  // Class 3: stock
  { code: '340000', nl: 'Handelsgoederen', fr: 'Marchandises', type: 'asset', subtype: 'current_assets', normalSide: 'debit' },

  // Class 4: receivables and short-term debt
  { code: '400000', nl: 'Handelsdebiteuren', fr: 'Clients', type: 'asset', subtype: 'accounts_receivable', normalSide: 'debit', isSystemAccount: true, systemRole: 'accounts_receivable' },
  { code: '411000', nl: 'Terug te vorderen btw', fr: 'TVA à récupérer', type: 'asset', subtype: 'tax', normalSide: 'debit', isSystemAccount: true, systemRole: 'tax_input' },
  { code: '416000', nl: 'Diverse vorderingen', fr: 'Créances diverses', type: 'asset', subtype: 'current_assets', normalSide: 'debit' },
  { code: '440000', nl: 'Leveranciers', fr: 'Fournisseurs', type: 'liability', subtype: 'accounts_payable', normalSide: 'credit', isSystemAccount: true, systemRole: 'accounts_payable' },
  { code: '444000', nl: 'Te ontvangen facturen', fr: 'Factures à recevoir', type: 'liability', subtype: 'accounts_payable', normalSide: 'credit' },
  { code: '450000', nl: 'Geraamde belastingschulden', fr: 'Dettes fiscales estimées', type: 'liability', subtype: 'tax', normalSide: 'credit' },
  { code: '451000', nl: 'Te betalen btw', fr: 'TVA à payer', type: 'liability', subtype: 'tax', normalSide: 'credit', isSystemAccount: true, systemRole: 'tax_payable' },
  { code: '455000', nl: 'Bezoldigingen en sociale lasten te betalen', fr: 'Rémunérations et charges sociales à payer', type: 'liability', subtype: 'accounts_payable', normalSide: 'credit', systemRole: 'payroll_liabilities' },
  { code: '460000', nl: 'Ontvangen vooruitbetalingen', fr: 'Acomptes reçus', type: 'liability', subtype: 'accounts_payable', normalSide: 'credit' },
  // A company: what the director owes it or the other way round.
  { code: '489000', nl: 'Rekening-courant zaakvoerder', fr: 'Compte courant gérant', type: 'liability', subtype: 'accounts_payable', normalSide: 'credit', systemRole: 'director_current_account' },
  { code: '490000', nl: 'Over te dragen kosten', fr: 'Charges à reporter', type: 'asset', subtype: 'current_assets', normalSide: 'debit' },
  { code: '492000', nl: 'Toe te rekenen kosten', fr: 'Charges à imputer', type: 'liability', subtype: 'accounts_payable', normalSide: 'credit' },
  { code: '493000', nl: 'Over te dragen opbrengsten', fr: 'Produits à reporter', type: 'liability', subtype: 'accounts_payable', normalSide: 'credit' },

  // Class 5: money
  { code: '550000', nl: 'Bank', fr: 'Banque', type: 'asset', subtype: 'bank', normalSide: 'debit' },
  { code: '551000', nl: 'Spaarrekening', fr: 'Compte d’épargne', type: 'asset', subtype: 'bank', normalSide: 'debit' },
  { code: '570000', nl: 'Kas', fr: 'Caisse', type: 'asset', subtype: 'cash', normalSide: 'debit' },
  { code: '580000', nl: 'Interne overboekingen', fr: 'Virements internes', type: 'asset', subtype: 'current_assets', normalSide: 'debit', systemRole: 'transfers_in_transit' },

  // Class 6: costs
  { code: '600000', nl: 'Aankopen van grondstoffen', fr: 'Achats de matières premières', type: 'expense', subtype: 'cost_of_goods_sold', normalSide: 'debit' },
  { code: '601000', nl: 'Aankopen van hulpstoffen', fr: 'Achats de fournitures', type: 'expense', subtype: 'cost_of_goods_sold', normalSide: 'debit' },
  { code: '603000', nl: 'Algemene onderaannemingen', fr: 'Sous-traitances générales', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '604000', nl: 'Aankopen van handelsgoederen', fr: 'Achats de marchandises', type: 'expense', subtype: 'cost_of_goods_sold', normalSide: 'debit' },
  { code: '609000', nl: 'Voorraadwijzigingen', fr: 'Variations des stocks', type: 'expense', subtype: 'cost_of_goods_sold', normalSide: 'debit' },
  { code: '610000', nl: 'Huur en huurlasten', fr: 'Loyers et charges locatives', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '611000', nl: 'Onderhoud en herstellingen', fr: 'Entretien et réparations', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '612000', nl: 'Water, gas en elektriciteit', fr: 'Eau, gaz et électricité', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '612100', nl: 'Telefoon en internet', fr: 'Téléphone et internet', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '612200', nl: 'Kantoorbenodigdheden', fr: 'Fournitures de bureau', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '612300', nl: 'Software en licenties', fr: 'Logiciels et licences', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '612400', nl: 'Verzendkosten', fr: 'Frais d’expédition', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '613000', nl: 'Erelonen boekhouder en adviseurs', fr: 'Honoraires comptable et conseillers', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '613500', nl: 'Verzekeringen', fr: 'Assurances', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '614000', nl: 'Reclame en marketing', fr: 'Publicité et marketing', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '614500', nl: 'Restaurant- en receptiekosten', fr: 'Frais de restaurant et de réception', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '615000', nl: 'Autokosten', fr: 'Frais de voiture', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '615500', nl: 'Reis- en verblijfkosten', fr: 'Frais de voyage et de séjour', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '616000', nl: 'Diverse goederen en diensten', fr: 'Services et biens divers', type: 'expense', subtype: 'operating_expense', normalSide: 'debit', systemRole: 'general_expense' },
  { code: '620000', nl: 'Bezoldigingen', fr: 'Rémunérations', type: 'expense', subtype: 'operating_expense', normalSide: 'debit', systemRole: 'payroll_wages_expense' },
  { code: '621000', nl: 'Werkgeversbijdragen sociale verzekeringen', fr: 'Cotisations patronales d’assurances sociales', type: 'expense', subtype: 'operating_expense', normalSide: 'debit', systemRole: 'payroll_tax_expense' },
  { code: '630200', nl: 'Afschrijvingen op vaste activa', fr: 'Amortissements sur immobilisations', type: 'expense', subtype: 'operating_expense', normalSide: 'debit', systemRole: 'depreciation_expense' },
  { code: '640000', nl: 'Bedrijfsbelastingen', fr: 'Taxes d’exploitation', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '642000', nl: 'Minderwaarden op handelsvorderingen', fr: 'Moins-values sur créances commerciales', type: 'expense', subtype: 'operating_expense', normalSide: 'debit', systemRole: 'bad_debt_expense' },
  // Small differences between a payment and what it settles.
  { code: '643000', nl: 'Betalingsverschillen', fr: 'Différences de paiement', type: 'expense', subtype: 'operating_expense', normalSide: 'debit', systemRole: 'rounding' },
  { code: '650000', nl: 'Rente op schulden', fr: 'Charges des dettes', type: 'expense', subtype: 'other_expense', normalSide: 'debit' },
  { code: '654000', nl: 'Wisselresultaten', fr: 'Différences de change', type: 'expense', subtype: 'other_expense', normalSide: 'debit', isSystemAccount: true, systemRole: 'realized_fx_loss' },
  { code: '656000', nl: 'Bankkosten', fr: 'Frais bancaires', type: 'expense', subtype: 'other_expense', normalSide: 'debit' },
  { code: '664000', nl: 'Niet-recurrente kosten', fr: 'Charges non récurrentes', type: 'expense', subtype: 'other_expense', normalSide: 'debit' },
  { code: '670000', nl: 'Belgische belastingen op het resultaat', fr: 'Impôts belges sur le résultat', type: 'expense', subtype: 'other_expense', normalSide: 'debit' },

  // Class 7: income
  { code: '700000', nl: 'Omzet', fr: 'Chiffre d’affaires', type: 'revenue', subtype: 'sales', normalSide: 'credit', isSystemAccount: true, systemRole: 'sales_revenue' },
  { code: '700100', nl: 'Verkoop van goederen', fr: 'Ventes de marchandises', type: 'revenue', subtype: 'sales', normalSide: 'credit' },
  { code: '700200', nl: 'Verkoop van diensten', fr: 'Prestations de services', type: 'revenue', subtype: 'service_revenue', normalSide: 'credit' },
  { code: '708000', nl: 'Toegekende kortingen', fr: 'Remises accordées', type: 'revenue', subtype: 'sales', normalSide: 'debit' },
  { code: '743000', nl: 'Diverse bedrijfsopbrengsten', fr: 'Produits d’exploitation divers', type: 'revenue', subtype: 'other_income', normalSide: 'credit' },
  { code: '751000', nl: 'Opbrengsten uit vlottende activa', fr: 'Produits des actifs circulants', type: 'revenue', subtype: 'other_income', normalSide: 'credit' },
  { code: '754000', nl: 'Wisselkoerswinsten', fr: 'Gains de change', type: 'revenue', subtype: 'other_income', normalSide: 'credit', isSystemAccount: true, systemRole: 'realized_fx_gain' },
  { code: '764000', nl: 'Niet-recurrente opbrengsten', fr: 'Produits non récurrents', type: 'revenue', subtype: 'other_income', normalSide: 'credit' },
];

/** The chart with its names in `language`. */
export function beChartOfAccounts(language: 'nl' | 'fr'): ChartOfAccountsTemplateRow[] {
  return rows.map(({ code, nl, fr, ...rest }) => ({ code, name: language === 'fr' ? fr : nl, ...rest }));
}
