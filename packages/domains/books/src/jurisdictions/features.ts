import type { JurisdictionFeatures } from './types';

/** Every module off: what a code without an adapter gets, and what an adapter switches its own on from. */
export const NO_FEATURES: JurisdictionFeatures = {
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
