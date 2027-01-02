import type { Regional } from './regional';

export const weldbooksContactPage = {
  actions: {
    newBill: 'Nieuwe aankoopfactuur',
  },
  tiles: {
    bills: {
      one: '{count} aankoopfactuur',
      other: '{count} aankoopfacturen',
    },
  },
  tabs: {
    bills: 'Aankoopfacturen',
  },
  overview: {
    billFromThem: 'Aankoopfactuur {number} van hen',
  },
  timeline: {
    types: {
      bill: 'Aankoopfactuur',
      receipt: 'Kasticket',
    },
    documentTypes: {
      bill: 'aankoopfactuur',
      receipt: 'kasticket',
    },
  },
  defaults: {
    description: 'Worden gebruikt als je een aankoopfactuur boekt of een factuur maakt voor dit contact.',
  },
  statement: {
    kinds: {
      bill: 'Aankoopfactuur',
    },
  },
  finance: {
    noContactDescription: 'Dit record heeft geen WeldBooks-contact. Voeg het toe om het te factureren, een offerte te sturen of zijn aankoopfacturen te boeken.',
  },
  unbilled: {
    costsHint: 'Vink de kosten aan die je klant betaalt. Aankoopfacturen tellen zonder btw, declaraties zoals ze zijn ingediend.',
    costSources: {
      bill: 'Aankoopfactuur',
    },
  },
} satisfies Regional<'weldbooksContactPage'>;
