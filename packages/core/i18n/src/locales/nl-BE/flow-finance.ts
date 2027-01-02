import type { Regional } from './regional';

export const flowFinance = {
  billing: {
    title: 'Facturatie',
    save: 'Facturatie opslaan',
    saved: 'Facturatie opgeslagen',
    saveFailed: 'De facturatie-instellingen konden niet worden opgeslagen',
    loadFailed: 'De facturatie-instellingen konden niet worden geladen.',
  },
  sources: {
    purchase_order: 'Aankoop',
  },
  overview: {
    breakdown: {
      subtitle: 'Werkelijk = arbeid + declaraties + aankopen. Vastgelegd = openstaande aankooporders.',
      purchases: 'Aankopen',
    },
  },
  costs: {
    emptyDescription: 'Koppel facturen, journaalregels, aankooporderregels en declaraties aan dit project om ze hier te zien.',
  },
} satisfies Regional<'flowFinance'>;
