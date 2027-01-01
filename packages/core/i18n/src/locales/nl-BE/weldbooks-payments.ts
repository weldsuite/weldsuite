import type { Regional } from './regional';

export const weldbooksPayments = {
  methodNames: {
    creditcard: 'Kredietkaart',
    directdebit: 'SEPA-domiciliëring',
  },
} satisfies Regional<'weldbooksPayments'>;
