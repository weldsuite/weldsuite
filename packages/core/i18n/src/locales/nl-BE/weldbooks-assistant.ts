import type { Regional } from './regional';

export const weldbooksAssistant = {
  today: {
    items: {
      documents: {
        one: '{count} kasticket of rekening staat klaar om na te kijken',
        other: '{count} kastickets en rekeningen staan klaar om na te kijken',
      },
    },
  },
  questions: {
    hasDocument: 'Er zit een kasticket bij.',
    noDocument: 'Er zit geen kasticket bij.',
    addReceipt: 'Kasticket toevoegen',
  },
  chat: {
    receipt: 'Foto van het kasticket toevoegen',
  },
  ahead: {
    kinds: {
      bill: 'Aankoopfactuur',
    },
    why: {
      bill: 'Een open aankoopfactuur, op de vervaldatum',
    },
  },
  vat: {
    checks: {
      unbooked_documents: {
        one: '{count} kasticket of rekening is nog niet geboekt.',
        other: '{count} kastickets en rekeningen zijn nog niet geboekt.',
      },
      missing_receipts: {
        one: 'Bij {count} uitgave zit geen kasticket, dus misschien krijg je die btw niet terug.',
        other: 'Bij {count} uitgaven zit geen kasticket, dus misschien krijg je die btw niet terug.',
      },
    },
    solve: {
      missing_receipts: 'Kastickets toevoegen',
    },
  },
} satisfies Regional<'weldbooksAssistant'>;
