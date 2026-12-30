import type { Regional } from './regional';

export const weldpass = {
  passwords: {
    builtInTemplates: {
      card_pin: {
        fields: {
          billing_address: 'Facturatieadres',
        },
      },
    },
  },
} satisfies Regional<'weldpass'>;
