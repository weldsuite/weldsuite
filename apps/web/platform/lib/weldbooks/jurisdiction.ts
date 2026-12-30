/**
 * Jurisdiction metadata as returned by `GET /api/accounting-entities/jurisdictions`.
 * Mirrors `JurisdictionFeatures` / `JurisdictionTerminology` in
 * `@weldsuite/books-domain/jurisdictions/types` (the platform doesn't import
 * the domain package).
 */

import type { UsEntityTypeSummary } from './us-entity';

export interface JurisdictionFeatures {
  /** Dutch BTW return (rubrieken), filed through Digipoort. */
  vatReturn: boolean;
  /** VAT return the user copies by hand into the tax office's site (`lib/weldbooks/vat-report.ts`). Older APIs leave it out. */
  vatReport?: boolean;
  /** EU ICP listing of intra-community supplies. */
  icp: boolean;
  /** Dutch XAF audit file export. */
  xafExport: boolean;
  /** Small-business VAT exemption (NL KOR). */
  smallBusinessScheme: boolean;
  /** India GST return. */
  gstReturn: boolean;
  /** US sales tax. */
  salesTax: boolean;
  /** US 1099 information returns. */
  form1099: boolean;
  /** Brazil monthly tax worksheet (apuração). */
  brTaxReturn: boolean;
  /** Electronic fiscal documents (BR NF-e / NFS-e). */
  fiscalDocuments: boolean;
  /** Brazil SPED ECD export. */
  spedEcd: boolean;
}

export interface JurisdictionTerminology {
  tax: 'vat' | 'gst' | 'sales_tax' | 'tributos';
  taxId: 'vat_number' | 'gstin' | 'ein' | 'cnpj';
  registrationId: 'kvk' | 'kbo' | 'steuernummer' | 'siren' | 'pan' | 'company_number' | 'state_id' | 'ie';
  supplier: 'supplier' | 'vendor';
  creditNote: 'credit_note' | 'credit_memo';
}

export interface JurisdictionSummary {
  code: string;
  name: string;
  defaultLocale: string;
  defaultCurrency: string;
  features: JurisdictionFeatures;
  terminology: JurisdictionTerminology;
  /** US only: the legal forms with their allowed tax classifications and the return each files. */
  entityTypes?: UsEntityTypeSummary[];
  /** The entity fields an invoice needs before it is issued (`vatNumber`, `iban`, ...). Older APIs leave it out. */
  invoiceRequiredFields?: string[];
}

/** Every jurisdiction-specific module off — used until the jurisdiction is known. */
export const NO_JURISDICTION_FEATURES: JurisdictionFeatures = {
  vatReturn: false,
  vatReport: false,
  icp: false,
  xafExport: false,
  smallBusinessScheme: false,
  gstReturn: false,
  salesTax: false,
  form1099: false,
  brTaxReturn: false,
  fiscalDocuments: false,
  spedEcd: false,
};

/** Neutral wording used until the jurisdiction is known. */
export const DEFAULT_TERMINOLOGY: JurisdictionTerminology = {
  tax: 'vat',
  taxId: 'vat_number',
  registrationId: 'company_number',
  supplier: 'supplier',
  creditNote: 'credit_note',
};

/** Countries whose businesses use IBAN/BIC (SEPA) rather than account + routing numbers. */
const IBAN_COUNTRIES = new Set([
  'AD', 'AT', 'BE', 'BG', 'CH', 'CY', 'CZ', 'DE', 'DK', 'EE', 'ES', 'FI', 'FR', 'GB', 'GI', 'GR',
  'HR', 'HU', 'IE', 'IS', 'IT', 'LI', 'LT', 'LU', 'LV', 'MC', 'MT', 'NL', 'NO', 'PL', 'PT', 'RO',
  'SE', 'SI', 'SK', 'SM', 'VA',
]);

/** True when bank details for this jurisdiction are an IBAN + BIC. */
export function usesIban(jurisdictionCode: string | null | undefined): boolean {
  return !!jurisdictionCode && IBAN_COUNTRIES.has(jurisdictionCode.toUpperCase());
}
