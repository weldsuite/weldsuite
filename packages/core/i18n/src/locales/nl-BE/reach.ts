import type { Regional } from './regional';

export const reach = {
  settings: {
    description: 'Afzendergegevens, verzendstandaarden, onderdrukkingen en facturatie.',
    billing: {
      title: 'Facturatie',
      noAccess: 'Je hebt geen toestemming om de facturatie te bekijken.',
    },
  },
} satisfies Regional<'reach'>;
