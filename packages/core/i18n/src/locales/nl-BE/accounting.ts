import type { Regional } from './regional';

export const accounting = {
  sidebar: {
    groups: {
      purchases: 'Aankoop',
    },
    items: {
      chartOfAccounts: 'Rekeningstelsel',
      bills: 'Aankoopfacturen',
    },
  },
  accounts: {
    title: 'Rekeningstelsel',
    messages: {
      accountCreatedDesc: '{name} is toegevoegd aan het rekeningstelsel.',
    },
    subtypeLabels: {
      creditCard: 'Kredietkaart',
      payroll: 'Loonkosten',
    },
  },
  administrations: {
    detailsDialog: {
      labels: {
        chartOfAccountsTemplate: 'Sjabloon rekeningstelsel',
      },
    },
  },
  dashboard: {
    charts: {
      billCount: {
        one: '1 openstaande aankoopfactuur',
        other: '{count} openstaande aankoopfacturen',
      },
      info: {
        payables: 'Openstaande aankoopfacturen naar dagen over de vervaldatum, per vandaag',
      },
    },
  },
  bills: {
    title: 'Aankoopfacturen',
    createBill: 'Aankoopfactuur aanmaken',
    editBill: 'Aankoopfactuur bewerken',
    backToBills: 'Terug naar aankoopfacturen',
    vendorPhonePlaceholder: '+32 2 123 45 67',
    cityPlaceholder: 'Brussel',
    postalCodePlaceholder: '1000',
    stats: {
      totalBills: 'Totaal aankoopfacturen',
      totalBillsDesc: 'Alle aankoopfacturen',
    },
    loadingBills: 'Aankoopfacturen laden...',
    selectAdministration: 'Selecteer een administratie om aankoopfacturen te bekijken.',
    noBillsFound: 'Geen aankoopfacturen gevonden.',
  },
  cashEntries: {
    categories: {
      salariesWages: 'Lonen en wedden',
    },
  },
  vendors: {
    phonePlaceholder: '+32 470 12 34 56',
    cityPlaceholder: 'Brussel',
    postalCodePlaceholder: '1000',
    table: {
      bills: 'Aankoopfacturen',
    },
  },
  directDebits: {
    title: 'Domiciliëring',
    newDirectDebit: 'Nieuwe domiciliëring',
    debitSummary: 'Domiciliëringsoverzicht',
    notesPlaceholder: 'Voeg eventuele aanvullende opmerkingen over deze domiciliëring toe...',
    createDirectDebit: 'Domiciliëring aanmaken',
    creatingDirectDebit: 'Domiciliëring aanmaken...',
    directDebitCreated: 'Domiciliëring {reference} aangemaakt',
    failedToCreate: 'Aanmaken domiciliëring mislukt',
  },
  paymentBatches: {
    batchTypes: {
      employeePayroll: 'Loonadministratie personeel',
    },
  },
  customers: {
    billingAddress: 'Facturatieadres',
    taxIdPlaceholder: 'BE0123456789',
    phonePlaceholder: '+32 470 12 34 56',
    mobile: 'Gsm',
    mobilePlaceholder: '+32 470 12 34 56',
    addressLine2Placeholder: 'Bus, verdieping',
    cityPlaceholder: 'Brussel',
    postalCodePlaceholder: '1000',
    sameAsBilling: 'Hetzelfde als facturatieadres',
    sameAsBillingDesc: 'Gebruik facturatieadres voor verzending',
    paymentMethodOptions: {
      creditCard: 'Kredietkaart',
    },
  },
  integrations: {
    buttons: {
      chartOfAccounts: 'Rekeningstelsel',
    },
  },
  bankLinks: {
    titleOut: 'Koppelen aan aankoopfacturen of creditnota’s',
    hintOut: 'Kies een of meer openstaande aankoopfacturen, of creditnota’s die ermee zijn terugbetaald. Zoek op nummer, leverancier of referentie.',
    types: {
      bill: 'Aankoopfactuur',
    },
    dialogDescriptionBill: 'Kies de uitgaande transactie waarmee deze aankoopfactuur is betaald.',
  },
  bankTransactionPanel: {
    connections: {
      billFallback: 'Aankoopfactuur',
    },
  },
  recordLinks: {
    billFallback: 'Aankoopfactuur',
  },
  bankingPages: {
    noBankAccountsDesc: 'Voeg een bankrekening toe om afschriften te importeren en betalingen automatisch af te stemmen met facturen en aankoopfacturen.',
    categorizeTitleOut: 'Geen aankoopfactuur?',
    categorizeHintOut: 'Voor geld dat geen leveranciersbetaling is — bankkosten, kaartkosten, belastingbetalingen, privéopnames — kies een grootboekrekening. Maak geen aankoopfactuur aan je bank.',
  },
  billForm: {
    billDetails: 'Aankoopfactuurgegevens',
    createBill: 'Aankoopfactuur aanmaken',
    updateBill: 'Aankoopfactuur bijwerken',
    billNotFound: 'Aankoopfactuur niet gevonden.',
    backToBills: 'Terug naar aankoopfacturen',
    newBill: 'Nieuwe aankoopfactuur',
    editBill: 'Aankoopfactuur bewerken {number}',
    saveFailed: 'Aankoopfactuur opslaan mislukt',
    billCreated: 'Aankoopfactuur aangemaakt',
    billUpdated: 'Aankoopfactuur bijgewerkt',
  },
  billDetail: {
    billNotFound: 'Aankoopfactuur niet gevonden.',
    backToBills: 'Terug naar aankoopfacturen',
    noLineItemsDescription: 'Deze aankoopfactuur heeft geen regelitems.',
    rejectBillTitle: 'Aankoopfactuur afwijzen',
    rejectBillDescription: 'Geef een reden voor het afwijzen van deze aankoopfactuur.',
    deleteDraftTitle: 'Conceptaankoopfactuur {number} verwijderen?',
    draftDeleted: 'Conceptaankoopfactuur verwijderd',
    deleteDraftFailed: 'De aankoopfactuur kon niet worden verwijderd',
  },
  contacts: {
    kvkNumber: 'Ondernemingsnummer',
    billingAddress: 'Facturatieadres',
    sameAsBilling: 'Gelijk aan het facturatieadres',
    archiveDesc: 'Een gearchiveerd contact verdwijnt uit lijsten en keuzelijsten. Facturen, aankoopfacturen en betalingen blijven zoals ze zijn en je kunt het contact op elk moment herstellen.',
    deleteDesc: 'Hiermee verwijder je het contact definitief. Dat kan alleen zolang er geen factuur, aankoopfactuur, betaling of ander record naar verwijst.',
    connected: {
      tabBills: 'Aankoopfacturen',
      noBills: 'Nog geen aankoopfacturen voor dit contact.',
      newBill: 'Nieuwe aankoopfactuur',
    },
  },
  invoiceDetail: {
    billTo: 'Facturatieadres',
  },
  invoiceAddresses: {
    billingAddress: 'Facturatieadres',
  },
  paymentMethods: {
    credit_card: 'Kredietkaart',
    direct_debit: 'Domiciliëring',
  },
  reports: {
    colBill: 'Aankoopfactuur',
    cashCategoryPayroll: 'Lonen',
  },
  settings: {
    ledgerCatchUp: {
      description: 'Boekt facturen, aankoopfacturen en betalingen van vóór het automatisch boeken, zodat het grootboek en de belastingaangiftes ze meenemen.',
      counts: {
        bills: 'Aankoopfacturen',
      },
      types: {
        bill: 'Aankoopfactuur',
      },
    },
  },
  documents: {
    actions: {
      createBill: 'Aankoopfactuur aanmaken',
    },
    typeLabels: {
      purchase_invoice: 'Aankoopfactuur',
      receipt: 'Kasticket',
    },
    ocrFieldKvk: 'Ondernemingsnummer:',
    createBill: 'Aankoopfactuur aanmaken',
    supplierKvk: 'Ondernemingsnummer',
    createBillFromDocument: 'Aankoopfactuur maken van document',
    noOcrHint: 'Automatisch lezen (OCR) is niet beschikbaar, dus leverancier en bedrag blijven leeg. Open een document en kies "Aankoopfactuur maken van document" om de factuur handmatig in te voeren; de factuur wordt aan het document gekoppeld.',
  },
  entities: {
    taxIdPlaceholder: 'BE0123456789',
  },
  billsPage: {
    emptyDescription: 'Maak je eerste aankoopfactuur aan om te beginnen',
    searchPlaceholder: 'Aankoopfacturen zoeken...',
    newBill: 'Nieuwe aankoopfactuur',
    noBills: 'Geen aankoopfacturen gevonden',
  },
  kpiCards: {
    bills: '{count} aankoopfacturen',
  },
  statusLabels: {
    journalEntrySource: {
      bill: 'Aankoopfactuur',
      payroll: 'Loon',
      purchase_order: 'Aankooporder',
      bill_credit_note: 'Aankoopcreditnota',
    },
  },
  layout: {
    noEntityDescription: 'Maak een juridische entiteit aan om WeldBooks te gebruiken. Het rekeningstelsel en de belastingtarieven voor de gekozen jurisdictie worden automatisch ingesteld.',
  },
  addressFields: {
    line2Placeholder: 'Bus, unit (optioneel)',
  },
  numbering: {
    description: 'Hoe facturen, creditnota’s, aankoopfacturen en memoriaalboekingen genummerd worden. Wil je de nummering van je vorige pakket voortzetten, stel dan het volgende nummer in.',
    types: {
      bill: 'Aankoopfacturen',
    },
  },
  lockDates: {
    purchase: 'Afsluitdatum aankoop',
    purchaseHelp: 'Aankoopfacturen.',
    exceptions: {
      lockTypes: {
        purchase: 'Aankoop',
      },
    },
  },
  invoicePdf: {
    billTo: 'FACTURATIEADRES',
  },
  invoiceTemplateDocument: {
    billTo: 'Facturatieadres',
    fields: {
      sellerRegistrationId: 'Ondernemingsnummer',
    },
  },
  invoiceTemplates: {
    designer: {
      viewMobile: 'Gsm',
    },
    blocks: {
      billTo: 'Facturatieadres',
    },
  },
} satisfies Regional<'accounting'>;
