import type { Regional } from './regional';

export const helpdesk = {
  inbox: {
    categoryBilling: 'Facturatie',
  },
  memberForm: {
    skillsPlaceholder: 'bijv. Technische ondersteuning, Facturatie, Verkoop',
  },
  triggerPanel: {
    categoryBilling: 'Facturatie',
  },
  phoneSettings: {
    fields: {
      forwardToHint: 'Internationaal formaat, bijvoorbeeld +3221234567.',
    },
    errors: {
      e164: 'Vul het nummer in internationaal formaat in, bijvoorbeeld +3221234567.',
    },
  },
} satisfies Regional<'helpdesk'>;
