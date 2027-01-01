import type { Regional } from './regional';

export const weldbooksQuestions = {
  records: {
    bill: 'aankoopfactuur',
  },
  recordGroups: {
    bill: 'Aankoopfacturen',
  },
  receipts: {
    select: 'Vraag om kastickets',
    dialogTitle: 'Vraag om kastickets',
    defaultText: 'Kun je het kasticket bij deze betaling toevoegen?',
    submit: 'Vraag om kastickets',
    resultTitle: 'Om kastickets gevraagd',
  },
  list: {
    description: 'Vragen over facturen, aankoopfacturen, bankregels en meer, met hun status.',
  },
  vatCheck: {
    items: {
      missing_receipts: 'Uitgaven zonder kasticket',
    },
    links: {
      missing_receipts: 'Voeg de kastickets toe',
    },
  },
  lock: {
    reasons: {
      oldest_draft_bill: 'De oudste concept-aankoopfactuur is van {date}.',
    },
    blockingKinds: {
      draft_bill: 'Concept-aankoopfactuur',
    },
  },
} satisfies Regional<'weldbooksQuestions'>;
