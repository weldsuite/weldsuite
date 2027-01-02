import type { Regional } from './regional';

export const host = {
  adminPricing: {
    backfillAlreadyComplete: 'Aankoopprijzen komen al overeen met Realtime Register — {fetched} TLD’s op de prijslijst',
    markupDialogDescription: 'Komt bovenop de aankoopprijs en wordt naar boven afgerond op hele euro’s. WeldHost-zoeken en afrekenen gebruiken deze klantprijs.',
  },
  domainDetail: {
    billing: 'Facturatie',
  },
} satisfies Regional<'host'>;
