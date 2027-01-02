import type { Regional } from './regional';

export const banking = {
  types: {
    creditCard: 'Kredietkaart',
  },
} satisfies Regional<'banking'>;
