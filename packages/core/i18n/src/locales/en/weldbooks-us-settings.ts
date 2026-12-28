/**
 * Settings → Apps → WeldBooks: the page that holds the settings WeldBooks
 * keeps outside the app (dimensions, US sales tax engine, vendor payments).
 */
export const weldbooksUsSettings = {
  title: 'WeldBooks',
  description: 'How WeldBooks books for one legal entity.',
  tabs: {
    dimensions: 'Dimensions',
    taxRates: 'Tax rates',
    salesTax: 'Sales tax',
    paymentRuns: 'Payment runs',
  },
  entity: {
    label: 'Legal entity',
    none: 'WeldBooks is not enabled for any legal entity yet.',
  },
};
