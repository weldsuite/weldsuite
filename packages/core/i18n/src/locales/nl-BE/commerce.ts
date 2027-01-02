import type { Regional } from './regional';

export const commerce = {
  orders: {
    approval: {
      approveDialog: {
        description: 'De order wordt vrijgegeven en de koper krijgt bericht. Ze gaat door naar het magazijn en naar facturatie of betaling.',
      },
    },
    panel: {
      sections: {
        billingAddress: 'Facturatieadres',
      },
    },
    form: {
      customerReferenceHint: 'Het aankoopordernummer van de koper.',
      vatAddressHint: 'De btw volgt het land van het verzendadres, anders van het facturatieadres.',
    },
    address: {
      billing: 'Facturatieadres',
    },
  },
} satisfies Regional<'commerce'>;
