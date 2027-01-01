import type { Regional } from './regional';

export const customers = {
  mobile: 'Gsm',
  placeholders: {
    addressLine2: 'Appartement, bus, enz.',
  },
} satisfies Regional<'customers'>;
