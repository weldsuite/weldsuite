import type { Regional } from './regional';

export const common = {
  weldstash: {
    products: {
      labelCostPrice: 'Aankoopprijs',
    },
    suppliers: {
      emptyDescription: 'Leveranciers zijn de bedrijven waar je je producten aankoopt. Voeg er een toe om er te bestellen.',
    },
  },
} satisfies Regional<'common'>;
