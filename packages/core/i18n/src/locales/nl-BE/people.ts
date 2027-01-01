import type { Regional } from './regional';

export const people = {
  mobilePhone: 'Gsm',
  quickAdd: {
    phonePlaceholder: '+32 470 …',
  },
  fieldCatalog: {
    mobilePhone: 'Gsm-nummer',
  },
} satisfies Regional<'people'>;
