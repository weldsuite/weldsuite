/**
 * Instellingen → Apps → WeldBooks: de pagina met de instellingen die WeldBooks
 * buiten de app bewaart (dimensies, VS-omzetbelasting, leveranciersbetalingen).
 */
export const weldbooksUsSettings = {
  title: 'WeldBooks',
  description: 'Dimensies, btw-tarieven, omzetbelasting en leveranciersbetalingen van een juridische entiteit.',
  tabs: {
    dimensions: 'Dimensies',
    taxRates: 'Btw-tarieven',
    salesTax: 'Omzetbelasting',
    paymentRuns: 'Betaalruns',
  },
  entity: {
    label: 'Juridische entiteit',
    hint: 'Deze instellingen gelden voor de geselecteerde juridische entiteit.',
    none: 'WeldBooks is nog voor geen enkele juridische entiteit ingeschakeld.',
  },
};
