import type { Regional } from './regional';

export const weldbooksReceipts = {
  inbox: {
    description: 'Aankoopfacturen en kastickets, per e-mail of hier neergezet.',
    addressHint: 'Mail facturen en kastickets naar dit adres en ze staan hier, gelezen en klaar om te controleren.',
    noAddressHint: 'Stel er een in en de facturen en kastickets die je mailt worden gelezen zodra ze binnenkomen.',
  },
  review: {
    kind: {
      purchase_invoice: 'Aankoopfactuur',
      receipt: 'Kasticket',
    },
    done: {
      bill: 'Geboekt als aankoopfactuur.',
      receipt: 'Geboekt als kasticket.',
    },
  },
  receiptBooking: {
    hint: 'Kies een document uit je inbox of upload een bestand. Het wordt als kasticket geboekt en deze regel is klaar.',
    book: 'Boeken als kasticket',
    failed: 'Het kasticket kon niet worden geboekt.',
    booked: 'Kasticket geboekt en aan de regel gekoppeld.',
  },
  settings: {
    description: 'Facturen en kastickets die naar dit adres worden gemaild, komen in de Inbox van deze administratie.',
  },
} satisfies Regional<'weldbooksReceipts'>;
