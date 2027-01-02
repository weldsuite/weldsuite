import type { Regional } from './regional';

export const weldstashReplenishment = {
  enable: {
    title: 'Weet wat je moet aankopen, en wanneer',
    description: 'Aanvulling kijkt hoe snel elk product per magazijn verkoopt, rekent uit wanneer het op is en stelt voor wat je bij welke leverancier moet bestellen. Jij controleert de lijst en maakt er conceptaankooporders van. Er wordt niets automatisch besteld.',
    steps: {
      orderTitle: 'Conceptaankooporders',
    },
  },
  reorder: {
    columns: {
      unitCost: 'Aankoopprijs',
    },
    createOrders: 'Conceptaankooporders maken',
  },
  createOrders: {
    title: 'Conceptaankooporders maken',
    failed: 'De aankooporders konden niet worden aangemaakt',
    doneDescription: {
      one: '{count} conceptaankooporder is aangemaakt.',
      other: '{count} conceptaankooporders zijn aangemaakt.',
    },
    viewOrders: 'Aankooporders bekijken',
  },
  panel: {
    fields: {
      unitCost: 'Aankoopprijs',
    },
    ordered: 'Dit artikel staat op een conceptaankooporder.',
  },
} satisfies Regional<'weldstashReplenishment'>;
