import type { Regional } from './regional';

export const sweep = {
  weldbooks: {
    createEntity: {
      vatPlaceholder: 'bijv. BE0123456789',
    },
    bankAccountForm: {
      noLedgerAccounts: 'Geen bank-/kasrekeningen in het rekeningstelsel',
      autoReconcileLabel: 'Automatisch afpunten van geïmporteerde transacties bij ≥ 80% overeenkomst',
    },
    reconciliationRuleForm: {
      editTitle: 'Afpuntregel bewerken',
      newTitle: 'Nieuwe afpuntregel',
      description: 'Wanneer een banktransactie voldoet aan de voorwaarden, worden de acties toegepast tijdens import of automatisch afpunten.',
      actionsDescription: 'Wanneer een banktransactie voldoet aan bovenstaande voorwaarden, pas dan het volgende toe tijdens het afpunten.',
      activeLabel: 'Actief (toepassen tijdens automatisch afpunten)',
    },
    bankTransactionsTable: {
      unreconciled: 'Niet afgepunt',
      reconciled: 'Afgepunt',
    },
    billDetail: {
      billFallback: 'Aankoopfactuur',
    },
    records: {
      noBillPaymentsDescription: 'Betalingen op deze aankoopfactuur verschijnen hier.',
      billApproved: 'Aankoopfactuur goedgekeurd',
      approveBillTitle: 'Deze aankoopfactuur goedkeuren?',
      approveBillDescription: 'Bij goedkeuren wordt de aankoopfactuur in het grootboek geboekt. Daarna kan hij niet meer worden bewerkt; correcties lopen via een creditnota.',
    },
  },
  weldchat: {
    recordChats: {
      groups: {
        bill: 'Aankoopfacturen',
      },
      open: {
        bill: 'Aankoopfactuur openen',
      },
      types: {
        bill: 'Aankoopfactuur',
      },
    },
  },
  welddesk: {
    customerForm: {
      phonePlaceholder: '+32 470 12 34 56',
    },
  },
  shared: {
    commandPalette: {
      create: {
        bill: 'Aankoopfactuur toevoegen',
      },
      recordTypes: {
        bill: 'Aankoopfacturen',
      },
      states: {
        unreconciled: 'Niet afgepunt',
        reconciled: 'Afgepunt',
        mobile: 'Gsm',
        purchase_invoice: 'Aankoopfactuur',
        receipt: 'Kasticket',
      },
    },
    billing: 'Facturatie',
  },
  entities: {
    billFallbackTitle: 'Aankoopfactuur',
    billNumberTitle: 'Aankoopfactuur {number}',
    fieldMobile: 'Gsm',
    fieldRegistrationNumber: 'Ondernemingsnummer',
  },
  settings: {
    billing: {
      checkout: {
        billingPeriod: 'Facturatieperiode',
      },
      messages: {
        cancelSuccess: 'Abonnement wordt opgezegd aan het einde van de facturatieperiode',
      },
    },
    profile: {
      phoneInvalid: 'Voer een geldig telefoonnummer in, bijvoorbeeld +32 470 12 34 56',
    },
    billingPage: {
      accessDeniedDescription: 'Je hebt geen toestemming om de pagina Facturatie te openen.',
      pageLabel: 'Facturatie',
    },
  },
  weldcrm: {
    globalCallPanel: {
      notEnoughCredits: 'Onvoldoende tegoed om een gesprek te starten. Vul je saldo aan bij Instellingen → Facturatie.',
    },
    contactDetailView: {
      mobile: 'Gsm',
    },
    customerDetailSidebar: {
      mobileSuffix: '{number} (Gsm)',
      regNumber: 'Ondernemingsnummer',
    },
  },
} satisfies Regional<'sweep'>;
