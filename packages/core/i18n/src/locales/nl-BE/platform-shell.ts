import type { Regional } from './regional';

export const platformShell = {
  drawerFields: {
    'customer-sidebar-fields': {
      fields: {
        registrationNumber: 'Ondernemingsnummer',
        address: 'Facturatieadres',
      },
    },
  },
} satisfies Regional<'platformShell'>;
