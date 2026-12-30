import type { Regional } from './regional';

export const settings = {
  menu: {
    billing: 'Facturatie',
    entities: 'Boekhouding & lonen',
  },
  search: {
    billing: 'Betaalmethoden en facturatie beheren',
  },
  companyInfo: {
    registrationNumber: 'Ondernemingsnummer',
  },
  generalSettings: {
    description: 'Tijdzone van de werkruimte, bedrijfsinformatie en facturatieadres',
    registrationNumber: 'Ondernemingsnummer',
  },
  activity: {
    entityTypes: {
      bill: 'Aankoopfactuur',
      purchase_order: 'Aankooporder',
      hr_payslip: 'Loonfiche',
    },
    actions: {
      reconciled: 'Afgepunt',
      unreconciled: 'Afpunting ongedaan gemaakt',
    },
    phrases: {
      reconciled: 'afgepunt',
      unreconciled: 'weer op niet afgepunt gezet',
    },
  },
  billing: {
    title: 'Facturatie',
    paymentMethods: {
      sepaDebit: 'SEPA-domiciliëring',
      addDescriptionMollie: 'Je wordt doorgestuurd naar Mollie om een kaart of een SEPA-domiciliëring te bevestigen. Je gegevens worden door Mollie verwerkt en nooit door WeldSuite opgeslagen.',
    },
    cancelConfirm: 'Weet je zeker dat je je abonnement wilt annuleren? Het blijft actief tot het einde van je huidige facturatieperiode.',
    messages: {
      cancelSuccess: 'Abonnement wordt geannuleerd aan het einde van de facturatieperiode',
    },
    trialGate: {
      billingCycle: 'Facturatieperiode',
      methodBankHint: 'Vandaag {amount}, die gaat van je eerste betaling af. Latere betalingen gaan via SEPA-domiciliëring.',
      freePhone: {
        title: 'Bevestig je gsm-nummer',
        body: 'Je hebt je zonder e-mailadres aangemeld, daarom bevestigen we je gsm-nummer. We sturen je eenmalig een code per sms.',
        number: 'Gsm-nummer',
      },
    },
  },
  roles: {
    objects: {
      purchase_orders: 'Aankooporders',
      bills: 'Aankoopfacturen',
      absences: 'Ziektemeldingen',
      payroll: 'Loonadministratie (WeldHR)',
    },
  },
  integrations: {
    list: {
      descriptions: {
        moneybird: 'Importeer contacten, verkoopfacturen, producten en aankoopfacturen naar WeldBooks.',
        exact: 'Importeer contacten, verkoopfacturen en aankoopfacturen naar WeldBooks.',
        picqer: 'Tweerichtingssynchronisatie van producten, voorraad, magazijnen, bestellingen, picklijsten en aankopen met Picqer WMS.',
        odoo: 'Synchroniseer producten, leveranciers, voorraad en aankooporders met Odoo voor het aanvullen in WeldStash.',
      },
    },
    exact: {
      description: 'Importeer contacten, verkoopfacturen en aankoopfacturen uit Exact Online naar WeldBooks, met wat er is betaald.',
      objects: {
        bills: 'Aankoopfacturen met hun regels en wat er is betaald. Ze worden niet in het grootboek van WeldBooks geboekt.',
      },
    },
    moneybird: {
      description: 'Importeer contacten, verkoopfacturen (met PDF), producten, aankoopfacturen en kastickets (met bijlagen), bankrekeningen en banktransacties uit Moneybird naar WeldBooks.',
      overview: 'Log in bij Moneybird en kies de WeldBooks-administratie waarnaar je synchroniseert. Na de eerste import komen de meeste wijzigingen vanzelf binnen; banktransacties volgen iets later. Geïmporteerde facturen en aankoopfacturen houden hun Moneybird-nummer en worden in WeldBooks niet opnieuw geboekt: je boekhouding blijft in Moneybird. De factuur-PDF’s en bijlagen open je in WeldBooks.',
    },
    picqer: {
      description: 'Tweezijdige sync van producten, voorraad, magazijnen, orders, picklijsten en aankopen met Picqer WMS.',
      overview: 'Vul je Picqer-subdomein en API-sleutel in. Na de eerste import pusht Picqer voorraad-, picklijst-, order- en aankoopwijzigingen via webhooks, met een periodieke inhaal-sync. Voorraadhoeveelheden behandelen Picqer als magazijnwaarheid tenzij je de objectrichting overschrijft.',
    },
    odoo: {
      description: 'Synchroniseer producten, leveranciers, voorraad, aankooporders en verkoophistorie met Odoo.',
      overview: 'Vul je Odoo-adres, database, login en API-sleutel in. WeldStash leest producten, leveranciers, voorraad, aankooporders en verkoophistorie uit Odoo om het aanvullen te plannen, en stuurt nabestellingen terug naar Odoo als offerteaanvragen. Odoo blijft de bron van de gegevens.',
    },
    connectors: {
      settings: {
        bills: 'Aankoopfacturen',
        billsDescription: 'Aankoopfacturen en kastickets (met bijlagen) als WeldBooks-rekeningen. Geen journaalposten.',
        suppliersDescription: 'Leveranciers voor aankoop.',
        purchaseOrders: 'Aankooporders',
        purchaseOrdersDescription: 'Aankooporders en ontvangststatus.',
        entityDescription: 'Geïmporteerde facturen, aankoopfacturen en bankgegevens landen in deze rechtspersoon.',
      },
      moneybirdPush: {
        description: 'Kies hoe de facturen en aankoopfacturen die WeldBooks naar Moneybird stuurt daar worden geboekt.',
        expenseLedgerLabel: 'Kostengrootboekrekening (aankoopfacturen)',
        twoWayLedgerHint: 'Grootboekrekeningen voor facturen, producten en aankoopfacturen die in WeldBooks zijn gemaakt en naar Moneybird gaan.',
      },
      types: {
        bills: 'Aankoopfactuur',
        receipts: 'Kasticket',
      },
      externalFields: {
        billingFirstName: 'Voornaam facturatieadres',
        billingLastName: 'Achternaam facturatieadres',
      },
    },
  },
  entities: {
    title: 'Boekhouding & lonen',
    description: 'Hoe elk bedrijf van deze werkruimte de boekhouding voert en de lonen betaalt.',
    tabs: {
      employers: 'Werkgevers (loonadministratie)',
    },
  },
  legalEntities: {
    general: {
      houseNumberAddition: 'Bus',
    },
    registrations: {
      invalidNumber: {
        vat: 'Gebruik het btw-nummer met landcode, bijvoorbeeld BE0123456789',
      },
    },
    bankAccounts: {
      accountTypes: {
        credit_card: 'Kredietkaart',
      },
    },
  },
  weldpass: {
    templates: {
      icons: {
        'credit-card': 'Kredietkaart',
      },
    },
  },
  phoneNumbers: {
    newNumber: {
      search: {
        cityPlaceholder: 'Begin met typen, bijv. Brussel',
      },
      identity: {
        fields: {
          companyRegNumber: 'Ondernemingsnummer of bedrijfsregistratienummer',
        },
      },
    },
  },
  fieldMappingFields: {
    mobilePhone: 'Gsm',
    billingAddress: 'Facturatieadres',
  },
  apiKeyPermissions: {
    entities: {
      glAccounts: {
        description: 'Rekeningstelsel',
      },
      bills: {
        name: 'Aankoopfacturen',
      },
      payments: {
        description: 'Betalingen op facturen en aankoopfacturen',
      },
      accountingDocuments: {
        description: 'Kastickets en onderliggende bestanden',
      },
    },
  },
  sso: {
    addon: {
      unpaidDescription: 'Single sign-on staat uit omdat de factuur van de add-on niet is betaald. Betaal de openstaande factuur onder Facturatie om het weer aan te zetten.',
    },
    errors: {
      subscriptionUnpaid: 'De factuur voor single sign-on is achterstallig. Betaal hem onder Facturatie om single sign-on weer aan te zetten.',
      billingAdminRequired: 'Alleen een eigenaar van de werkruimte kan de facturatie van single sign-on wijzigen.',
      billingBusy: 'Er is al een andere facturatiewijziging bezig. Probeer het zo meteen opnieuw.',
      billingUnavailable: 'Facturatie is op dit moment niet beschikbaar. Probeer het later opnieuw.',
    },
  },
} satisfies Regional<'settings'>;
