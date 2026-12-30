import type { Regional } from './regional';

export const deskSipTrunks = {
  numbers: {
    phoneNumberPlaceholder: '+3221234567',
    errors: {
      invalidNumber: 'Vul het nummer internationaal in, zoals +3221234567',
    },
  },
} satisfies Regional<'deskSipTrunks'>;
