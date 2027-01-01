import type { Regional } from './regional';

export const weldbooksConnected = {
  todo: {
    kinds: {
      bills_due: {
        title: 'Te betalen aankoopfacturen',
        action: 'Te betalen aankoopfacturen bekijken',
      },
      bills_to_approve: {
        title: 'Aankoopfacturen om goed te keuren',
        action: 'Goed te keuren aankoopfacturen bekijken',
      },
      missing_receipts: {
        title: 'Ontbrekende kastickets',
        summary: {
          one: '1 uitgave zonder kasticket',
          other: '{count} uitgaven zonder kasticket',
        },
        action: {
          one: 'Kasticket toevoegen',
          other: 'Kastickets toevoegen',
        },
      },
    },
    hints: {
      missing_receipt: 'Nog geen kasticket',
    },
  },
  dashboard: {
    calloutDescription: 'Bankregels, documenten, aankoopfacturen en meer wachten op je.',
  },
  palette: {
    bankLinesKeywords: 'bankregels verwerken afpunten categoriseren transacties process bank lines reconcile',
  },
  processing: {
    suggestion: {
      linkBill: 'Koppel aan aankoopfactuur {number}',
      billTitle: 'Aankoopfactuur {number}',
      none: {
        description: 'Geen open factuur, aankoopfactuur of kasticket past bij dit bedrag en er geldt geen regel. Boek het hieronder, of zoek de documenten op.',
      },
    },
    actions: {
      receipt: 'Kasticket toevoegen',
    },
    receipt: {
      title: 'Kasticket toevoegen',
      attached: 'Kasticket aan de regel gekoppeld.',
      bookNowHint: 'Een kasticket koppelen boekt nog niets.',
    },
    result: {
      receipt: 'Kasticket gekoppeld.',
      receiptBooked: 'Kasticket geboekt en aan de regel gekoppeld.',
    },
    shortcuts: {
      receipt: 'Kasticket toevoegen',
    },
  },
  panel: {
    receiptAction: 'Kasticket toevoegen',
  },
  credit: {
    bill: 'Aankoopfactuur {number}',
    noDocuments: 'Dit contact heeft geen openstaande facturen of aankoopfacturen om tegoed op toe te passen.',
  },
} satisfies Regional<'weldbooksConnected'>;
