import type { Regional } from './regional';

export const weldconnect = {
  actionConfigForm: {
    customerPlaceholders: {
      phone: '+32 2 123 45 67',
    },
    contactFields: {
      placeholders: {
        phone: '+32 2 123 45 67',
      },
    },
    leadFields: {
      placeholders: {
        phone: '+32 2 123 45 67',
        mobile: '+32 470 12 34 56',
      },
    },
    ticketCategories: {
      billing: 'Facturatie',
    },
  },
} satisfies Regional<'weldconnect'>;
