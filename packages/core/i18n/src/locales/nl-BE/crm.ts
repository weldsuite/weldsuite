import type { Regional } from './regional';

export const crm = {
  contacts: {
    form: {
      phonePlaceholder: '+32 470 12 34 56',
      mobileLabel: 'Gsm',
    },
    mobile: 'Gsm',
  },
  customers: {
    phonePlaceholder: '+32 470 12 34 56',
    cityPlaceholder: 'Brussel',
    postalCodePlaceholder: '1000',
    customerSections: {
      mobilePhone: 'Gsm',
      mobilePhonePlaceholder: '+32 470 12 34 56',
      faxPlaceholder: '+32 2 123 45 67',
    },
  },
  leads: {
    form: {
      phonePlaceholder: '+32 470 12 34 56',
    },
  },
  customerContacts: {
    phonePlaceholder: '+32 2 123 45 67',
  },
  customersClient: {
    colLocation: 'Facturatieadres',
  },
  customerForm: {
    sectionBillingAddress: 'Facturatieadres',
    summaryLabelBillingAddress: 'Facturatieadres',
  },
  contactForm: {
    summaryLabelMobile: 'Gsm',
  },
  activityTimeline: {
    fields: {
      mobile: 'Gsm',
    },
  },
  personColumns: {
    mobilePhone: 'Gsm',
  },
  importExport: {
    fields: {
      company: {
        mobile: 'Gsm',
      },
      person: {
        mobilePhone: 'Gsm-nummer',
      },
    },
  },
  quickAddPerson: {
    fieldPhonePlaceholder: '+32 470 …',
  },
} satisfies Regional<'crm'>;
