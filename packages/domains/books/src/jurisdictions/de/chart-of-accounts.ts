import type { ChartOfAccountsTemplateRow } from '../types';

/**
 * German chart of accounts, on the numbers and names of the DATEV standard
 * chart SKR03 (state of 2026), the one most small companies and their tax
 * advisers use. Seeded when a DE entity is created. Class 0 is fixed assets
 * and capital, 1 money, receivables and debts, 2 other income and costs, 3
 * purchases and stock, 4 running costs, 8 sales.
 *
 * SKR03 has an account per VAT rate. WeldBooks keeps the rate on the tax
 * ledger, so sales and VAT have one account here.
 */
export const deChartOfAccounts: ChartOfAccountsTemplateRow[] = [
  // Class 0: fixed assets, capital, provisions
  { code: '0027', name: 'EDV-Software', type: 'asset', subtype: 'fixed_assets', normalSide: 'debit' },
  { code: '0210', name: 'Maschinen', type: 'asset', subtype: 'fixed_assets', normalSide: 'debit' },
  { code: '0320', name: 'Pkw', type: 'asset', subtype: 'fixed_assets', normalSide: 'debit' },
  { code: '0410', name: 'Geschäftsausstattung', type: 'asset', subtype: 'fixed_assets', normalSide: 'debit', systemRole: 'fixed_assets' },
  { code: '0420', name: 'Büroeinrichtung', type: 'asset', subtype: 'fixed_assets', normalSide: 'debit' },
  { code: '0480', name: 'Geringwertige Wirtschaftsgüter', type: 'asset', subtype: 'fixed_assets', normalSide: 'debit' },
  // SKR03 writes assets down directly; WeldBooks keeps the depreciation apart.
  { code: '0497', name: 'Kumulierte Abschreibungen', type: 'asset', subtype: 'fixed_assets', normalSide: 'credit', systemRole: 'accumulated_depreciation' },
  { code: '0630', name: 'Verbindlichkeiten gegenüber Kreditinstituten', type: 'liability', subtype: 'accounts_payable', normalSide: 'credit' },
  { code: '0800', name: 'Gezeichnetes Kapital', type: 'equity', subtype: 'capital', normalSide: 'credit' },
  { code: '0840', name: 'Kapitalrücklage', type: 'equity', subtype: 'capital', normalSide: 'credit' },
  { code: '0860', name: 'Gewinnvortrag vor Verwendung', type: 'equity', subtype: 'retained_earnings', normalSide: 'credit', isSystemAccount: true, systemRole: 'retained_earnings' },
  { code: '0880', name: 'Variables Kapital', type: 'equity', subtype: 'capital', normalSide: 'credit' },
  { code: '0955', name: 'Steuerrückstellungen', type: 'liability', subtype: 'tax', normalSide: 'credit' },
  { code: '0970', name: 'Sonstige Rückstellungen', type: 'liability', subtype: 'accounts_payable', normalSide: 'credit' },
  { code: '0980', name: 'Aktive Rechnungsabgrenzung', type: 'asset', subtype: 'current_assets', normalSide: 'debit' },
  { code: '0990', name: 'Passive Rechnungsabgrenzung', type: 'liability', subtype: 'accounts_payable', normalSide: 'credit' },

  // Class 1: money, receivables, debts and VAT
  { code: '1000', name: 'Kasse', type: 'asset', subtype: 'cash', normalSide: 'debit' },
  { code: '1200', name: 'Bank', type: 'asset', subtype: 'bank', normalSide: 'debit' },
  { code: '1360', name: 'Geldtransit', type: 'asset', subtype: 'current_assets', normalSide: 'debit', systemRole: 'transfers_in_transit' },
  { code: '1400', name: 'Forderungen aus Lieferungen und Leistungen', type: 'asset', subtype: 'accounts_receivable', normalSide: 'debit', isSystemAccount: true, systemRole: 'accounts_receivable' },
  { code: '1500', name: 'Sonstige Vermögensgegenstände', type: 'asset', subtype: 'current_assets', normalSide: 'debit' },
  { code: '1525', name: 'Kautionen', type: 'asset', subtype: 'other_assets', normalSide: 'debit' },
  { code: '1570', name: 'Abziehbare Vorsteuer', type: 'asset', subtype: 'tax', normalSide: 'debit', isSystemAccount: true, systemRole: 'tax_input' },
  // Paid to customs or the carrier: on the return the user fills it in himself (Kz 62).
  { code: '1588', name: 'Bezahlte Einfuhrumsatzsteuer', type: 'asset', subtype: 'tax', normalSide: 'debit' },
  { code: '1600', name: 'Verbindlichkeiten aus Lieferungen und Leistungen', type: 'liability', subtype: 'accounts_payable', normalSide: 'credit', isSystemAccount: true, systemRole: 'accounts_payable' },
  { code: '1700', name: 'Sonstige Verbindlichkeiten', type: 'liability', subtype: 'accounts_payable', normalSide: 'credit' },
  // A company: what the managing director owes it or the other way round.
  { code: '1709', name: 'Verrechnungskonto Gesellschafter-Geschäftsführer', type: 'liability', subtype: 'accounts_payable', normalSide: 'credit', systemRole: 'director_current_account' },
  { code: '1710', name: 'Erhaltene Anzahlungen', type: 'liability', subtype: 'accounts_payable', normalSide: 'credit' },
  { code: '1740', name: 'Verbindlichkeiten aus Lohn und Gehalt', type: 'liability', subtype: 'accounts_payable', normalSide: 'credit', systemRole: 'payroll_liabilities' },
  { code: '1741', name: 'Verbindlichkeiten aus Lohn- und Kirchensteuer', type: 'liability', subtype: 'tax', normalSide: 'credit' },
  { code: '1742', name: 'Verbindlichkeiten im Rahmen der sozialen Sicherheit', type: 'liability', subtype: 'accounts_payable', normalSide: 'credit' },
  { code: '1770', name: 'Umsatzsteuer', type: 'liability', subtype: 'tax', normalSide: 'credit', isSystemAccount: true, systemRole: 'tax_payable' },
  { code: '1780', name: 'Umsatzsteuer-Vorauszahlungen', type: 'liability', subtype: 'tax', normalSide: 'debit' },
  { code: '1790', name: 'Umsatzsteuer Vorjahr', type: 'liability', subtype: 'tax', normalSide: 'credit' },
  // Sole traders and partnerships: the owner's money.
  { code: '1800', name: 'Privatentnahmen allgemein', type: 'equity', subtype: 'capital', normalSide: 'debit', systemRole: 'private' },
  { code: '1890', name: 'Privateinlagen', type: 'equity', subtype: 'capital', normalSide: 'credit' },

  // Class 2: costs and income outside the running business
  { code: '2100', name: 'Zinsen und ähnliche Aufwendungen', type: 'expense', subtype: 'other_expense', normalSide: 'debit' },
  { code: '2150', name: 'Aufwendungen aus der Währungsumrechnung', type: 'expense', subtype: 'other_expense', normalSide: 'debit', isSystemAccount: true, systemRole: 'realized_fx_loss' },
  { code: '2200', name: 'Körperschaftsteuer', type: 'expense', subtype: 'other_expense', normalSide: 'debit' },
  // Small differences between a payment and what it settles.
  { code: '2309', name: 'Zahlungsdifferenzen', type: 'expense', subtype: 'operating_expense', normalSide: 'debit', systemRole: 'rounding' },
  { code: '2400', name: 'Forderungsverluste', type: 'expense', subtype: 'operating_expense', normalSide: 'debit', systemRole: 'bad_debt_expense' },
  { code: '2650', name: 'Sonstige Zinsen und ähnliche Erträge', type: 'revenue', subtype: 'other_income', normalSide: 'credit' },
  { code: '2660', name: 'Erträge aus der Währungsumrechnung', type: 'revenue', subtype: 'other_income', normalSide: 'credit', isSystemAccount: true, systemRole: 'realized_fx_gain' },
  { code: '2700', name: 'Sonstige Erträge', type: 'revenue', subtype: 'other_income', normalSide: 'credit' },

  // Class 3: purchases and stock
  { code: '3000', name: 'Roh-, Hilfs- und Betriebsstoffe', type: 'expense', subtype: 'cost_of_goods_sold', normalSide: 'debit' },
  { code: '3100', name: 'Fremdleistungen', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '3200', name: 'Wareneingang', type: 'expense', subtype: 'cost_of_goods_sold', normalSide: 'debit' },
  { code: '3800', name: 'Bezugsnebenkosten', type: 'expense', subtype: 'cost_of_goods_sold', normalSide: 'debit' },
  { code: '3960', name: 'Bestandsveränderungen Waren und Material', type: 'expense', subtype: 'cost_of_goods_sold', normalSide: 'debit' },
  { code: '3980', name: 'Bestand Waren', type: 'asset', subtype: 'current_assets', normalSide: 'debit' },

  // Class 4: running costs
  { code: '4100', name: 'Löhne und Gehälter', type: 'expense', subtype: 'operating_expense', normalSide: 'debit', systemRole: 'payroll_wages_expense' },
  { code: '4130', name: 'Gesetzliche soziale Aufwendungen', type: 'expense', subtype: 'operating_expense', normalSide: 'debit', systemRole: 'payroll_tax_expense' },
  { code: '4210', name: 'Miete', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '4240', name: 'Gas, Strom, Wasser', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '4260', name: 'Instandhaltung betrieblicher Räume', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '4320', name: 'Gewerbesteuer', type: 'expense', subtype: 'other_expense', normalSide: 'debit' },
  { code: '4360', name: 'Versicherungen', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '4500', name: 'Fahrzeugkosten', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '4600', name: 'Werbekosten', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '4650', name: 'Bewirtungskosten', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '4660', name: 'Reisekosten', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '4730', name: 'Ausgangsfrachten', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '4806', name: 'Wartungskosten für Hard- und Software', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '4830', name: 'Abschreibungen auf Sachanlagen', type: 'expense', subtype: 'operating_expense', normalSide: 'debit', systemRole: 'depreciation_expense' },
  { code: '4900', name: 'Sonstige betriebliche Aufwendungen', type: 'expense', subtype: 'operating_expense', normalSide: 'debit', systemRole: 'general_expense' },
  { code: '4910', name: 'Porto', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '4920', name: 'Telefon und Internet', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '4930', name: 'Bürobedarf', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '4945', name: 'Fortbildungskosten', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '4950', name: 'Rechts- und Beratungskosten', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '4955', name: 'Buchführungskosten', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '4957', name: 'Abschluss- und Prüfungskosten', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '4964', name: 'Lizenzen und Softwareabonnements', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },
  { code: '4970', name: 'Nebenkosten des Geldverkehrs', type: 'expense', subtype: 'operating_expense', normalSide: 'debit' },

  // Class 8: sales
  { code: '8000', name: 'Umsatzerlöse', type: 'revenue', subtype: 'sales', normalSide: 'credit', isSystemAccount: true, systemRole: 'sales_revenue' },
  { code: '8200', name: 'Erlöse aus Dienstleistungen', type: 'revenue', subtype: 'service_revenue', normalSide: 'credit' },
  { code: '8700', name: 'Erlösschmälerungen', type: 'revenue', subtype: 'sales', normalSide: 'debit' },
];
