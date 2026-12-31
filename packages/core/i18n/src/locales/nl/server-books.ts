/** Tekst die de Rust-backend in WeldBooks-documenten schrijft. Zie `../en/server-books.ts`. */
export const serverStrings = {
  /** A recurring invoice set to send itself that was not sent: why, and the daily run's in-app notice. */
  recurring: {
    send: {
      autoFinalizeOff: "Kan niet versturen: de factuur is niet afgerond (zet automatisch afronden aan).",
      finalizeFailed: "Kan niet versturen: de factuur is niet afgerond ({error})",
      notFinalized: "Kan niet versturen: de factuur is niet afgerond.",
      noAddress: "Kan niet versturen: het contact heeft geen e-mailadres.",
      invalidAddress: "Kan niet versturen: het e-mailadres van het contact is niet geldig.",
      mailNotSetUp: "Kan niet versturen: e-mail is niet ingesteld op deze server.",
      linkNotSetUp: "Kan niet versturen: de openbare documentlink is niet ingesteld (PAY_PORTAL_PUBLIC_URL en een ondertekeningssleutel).",
      mailRefused: "De mailserver heeft de e-mail geweigerd.",
      notMarkedSent: "De e-mail is verstuurd, maar de factuur kon niet als verstuurd worden gemarkeerd: {error}",
      failed: "De e-mail kon niet worden verstuurd: {error}"
    },
    notice: {
      title: "Factuur {number} is niet verstuurd",
      body: "De terugkerende factuur heeft factuur {number} gemaakt, maar die kon niet naar de klant worden gemaild. {reason}"
    }
  },
  /** What the project's manager is told about an installment that is due ("ready" or "waiting"). */
  secondPerson: {
    someone: "Een collega",
    ask: {
      title: "{person} vraagt om jouw ja",
      body: "{amount} aan {supplier}. Het gaat de deur uit als jij het ook goedkeurt."
    },
    approved: {
      title: "{person} zei ja",
      body: "{amount} aan {supplier} kan nu naar de bank."
    }
  },
  /** E-invoices over Peppol: a delivery that failed, and the page made of one that came without a PDF. */
  peppol: {
    failed: {
      title: "E-factuur {number} is niet aangekomen",
      body: "Factuur {number} kon niet via Peppol worden bezorgd. {reason}"
    },
    /** Why it was not delivered, when WeldSuite knows; otherwise the access point's own text. */
    reason: {
      unconfirmed: "Het Peppol-netwerk bevestigde niet dat de factuur is bezorgd.",
      refused: "De aanbieder van de klant accepteerde de factuur niet.",
      left: "Je bedrijf is uitgeschreven bij Peppol voordat de factuur was verstuurd.",
      unregistered: "Je bedrijf is niet aangemeld bij Peppol.",
      invalid: "De afzender of ontvanger heeft geen geldig Peppol-ID.",
      file_missing: "De opgeslagen e-factuur is er niet meer."
    },
    notFetched: "Er is een e-factuur binnengekomen via Peppol, maar die kon niet worden opgehaald. Vraag de afzender om de factuur opnieuw of per e-mail te sturen. Referentie: {reference}",
    otherTotal: "Het totaal van de e-factuur is {sent}, maar deze regels komen op {bill}. Controleer de btw voordat je de factuur goedkeurt.",
    page: {
      invoice: "Factuur",
      creditNote: "Creditnota",
      date: "Datum",
      due: "Vervaldatum",
      description: "Omschrijving",
      quantity: "Aantal",
      unitPrice: "Prijs",
      tax: "Btw",
      amount: "Bedrag",
      subtotal: "Subtotaal",
      total: "Totaal",
      notes: "Opmerkingen",
      payment: "Betaling",
      from: "Van",
      to: "Aan"
    }
  },
  installments: {
    ready: {
      title: "Conceptfactuur klaar: {name}",
      body: "Termijn {name} van {project} is aan de beurt. Controleer de conceptfactuur en verstuur die."
    },
    waiting: {
      title: "Termijn {name} kan nog niet worden gefactureerd",
      body: "De termijn is aan de beurt voor {project}, maar er is geen conceptfactuur. {reason}"
    },
    blocked: {
      noCustomer: "Stel eerst de klant van het project in.",
      notBillable: "Het project is niet factureerbaar.",
      noPrice: "Stel eerst de prijs van het project in.",
      noEntity: "De juridische entiteit bestaat niet meer."
    }
  },
  statement: {
    title: "Overzicht openstaande posten",
    invoice: "Factuur",
    creditNote: "Creditnota",
    document: "Document",
    date: "Datum",
    dueDate: "Vervaldatum",
    amount: "Bedrag",
    balance: "Openstaand",
    total: "Totaal openstaand",
    from: "Van",
    to: "Aan",
    nothingOpen: "Er staat niets open.",
    vatNumber: "BTW-nummer"
  },
  document: {
    description: "Omschrijving",
    quantity: "Aantal",
    unitPrice: "Prijs",
    tax: "BTW",
    amount: "Bedrag",
    subtotal: "Subtotaal",
    total: "Totaal",
    paid: "Betaald",
    balanceDue: "Openstaand",
    notes: "Opmerkingen",
    payment: "Betalen",
    from: "Van",
    to: "Aan",
    invoice: "Factuur",
    creditNote: "Creditnota",
    quote: "Offerte",
    issueDate: "Datum",
    dueDate: "Vervaldatum",
    validUntil: "Geldig tot",
    reference: "Kenmerk",
    vat: "BTW-nummer",
    registration: "KvK-nummer",
    payTo: "Maak het bedrag over naar IBAN",
    payRef: "onder vermelding van",
    scanToPay: "Scan om te betalen met je bank-app",
    payOnline: "Online betalen:",
    termsDays: "Betaling binnen {days} dagen"
  },
  delivery: {
    openInvoices: "Openstaande facturen:"
  },
  currency: {
    INR: "Indiase Roepie",
    BRL: "Braziliaanse real"
  },
  email: {
    invoice: {
      subject: "Factuur {number} van {companyName}",
      body: "Beste {customerName},\n\nHierbij ontvangt u factuur {number} van {companyName} voor {amount}. Wij vragen u het bedrag voor {dueDate} te betalen.\n\nU kunt de factuur bekijken en betalen via {link}.\n\nMet vriendelijke groet,\n{companyName}"
    },
    creditNote: {
      subject: "Creditnota {number} van {companyName}",
      body: "Beste {customerName},\n\nHierbij ontvangt u creditnota {number} van {companyName} voor {amount}.\n\nU kunt de creditnota bekijken via {link}.\n\nMet vriendelijke groet,\n{companyName}"
    },
    quote: {
      subject: "Offerte {number} van {companyName}",
      body: "Beste {customerName},\n\nHierbij ontvangt u offerte {number} van {companyName} voor {amount}. De offerte is geldig tot {dueDate}.\n\nU kunt de offerte bekijken en accepteren via {link}.\n\nMet vriendelijke groet,\n{companyName}"
    },
    reminder1: {
      subject: "Herinnering: factuur {number}",
      body: "Beste {customerName},\n\nOnze administratie laat zien dat factuur {number} van {amount} nog niet is betaald. De vervaldatum was {dueDate}. Mogelijk is de betaling over het hoofd gezien.\n\nU kunt de factuur bekijken en betalen via {link}.\n\nMet vriendelijke groet,\n{companyName}"
    },
    reminder2: {
      subject: "Tweede herinnering: factuur {number}",
      body: "Beste {customerName},\n\nOndanks onze eerdere herinnering hebben wij factuur {number} van {amount} (vervaldatum {dueDate}) nog niet ontvangen. Wij verzoeken u het bedrag zo spoedig mogelijk te betalen.\n\nU kunt betalen via {link}.\n\nMet vriendelijke groet,\n{companyName}"
    },
    reminder3: {
      subject: "Laatste aanmaning: factuur {number}",
      body: "Beste {customerName},\n\nFactuur {number} van {amount} (vervaldatum {dueDate}) is ondanks onze herinneringen nog niet betaald. Dit is onze laatste aanmaning.\n\nWij verzoeken u het bedrag binnen 14 dagen te betalen via {link}.\n\nMet vriendelijke groet,\n{companyName}"
    },
    statutoryNotice: {
      subject: "Laatste aanmaning (14-dagenbrief): factuur {number}",
      body: "Beste {customerName},\n\nFactuur {number} van {amount} (vervaldatum {dueDate}) is ondanks onze herinneringen nog niet betaald.\n\nWij verzoeken u het openstaande bedrag van {totalClaim} binnen {noticeDays} dagen na ontvangst van deze brief te betalen via {link}. Betaalt u niet op tijd, dan zijn wij gerechtigd buitengerechtelijke incassokosten van {collectionCosts} en wettelijke rente bij u in rekening te brengen.\n\nMet vriendelijke groet,\n{companyName}"
    },
    statutoryClaim: {
      subject: "Aanmaning incassokosten: factuur {number}",
      body: "Beste {customerName},\n\nFactuur {number} van {amount} (vervaldatum {dueDate}) is nog steeds niet betaald. Wij berekenen daarom buitengerechtelijke incassokosten van {collectionCosts} en wettelijke rente van {interest}.\n\nWij verzoeken u in totaal {totalClaim} per omgaande te betalen via {link}.\n\nMet vriendelijke groet,\n{companyName}"
    }
  },
  reports: {
    msg: {
      Income: "Opbrengsten",
      "Total income": "Totaal opbrengsten",
      "Cost of goods sold": "Kostprijs van de omzet",
      "Total cost of goods sold": "Totaal kostprijs van de omzet",
      "Gross profit": "Brutowinst",
      Expenses: "Kosten",
      "Total expenses": "Totaal kosten",
      "Net operating income": "Netto bedrijfsresultaat",
      "Other income": "Overige opbrengsten",
      "Total other income": "Totaal overige opbrengsten",
      "Other expenses": "Overige kosten",
      "Total other expenses": "Totaal overige kosten",
      "Net other income": "Netto overige opbrengsten",
      "Net income": "Nettoresultaat",
      "Profit and loss": "Winst- en verliesrekening",
      Assets: "Activa",
      "Total assets": "Totaal activa",
      Liabilities: "Passiva",
      "Total liabilities": "Totaal schulden",
      Equity: "Eigen vermogen",
      "Total equity": "Totaal eigen vermogen",
      "Total liabilities and equity": "Totaal passiva",
      "Balance sheet": "Balans",
      Debit: "Debet",
      Credit: "Credit",
      Total: "Totaal",
      "Trial balance": "Proef- en saldibalans",
      Date: "Datum",
      Entry: "Boeking",
      Balance: "Saldo",
      "Opening balance": "Beginsaldo",
      "Closing balance": "Eindsaldo",
      "Only the lines of the requested page are listed.": "Alleen de regels van de gevraagde pagina worden getoond.",
      "Operating activities": "Operationele activiteiten",
      "Investing activities": "Investeringsactiviteiten",
      "Financing activities": "Financieringsactiviteiten",
      "Customer receipts": "Ontvangsten van klanten",
      "Supplier payments": "Betalingen aan leveranciers",
      "Operating expenses paid": "Betaalde bedrijfskosten",
      Taxes: "Belastingen",
      Payroll: "Salarissen",
      "Other operating": "Overig operationeel",
      "Fixed assets": "Vaste activa",
      Loans: "Leningen",
      "Opening cash balance": "Beginsaldo liquide middelen",
      "Net change in cash": "Netto mutatie liquide middelen",
      "Closing cash balance": "Eindsaldo liquide middelen",
      "By month": "Per maand",
      "Cash flow": "Kasstroomoverzicht",
      Inflows: "Instroom",
      Outflows: "Uitstroom",
      Net: "Netto",
      "Movements on the cash and bank accounts of the ledger, grouped by what the other side of each entry says the money was for.": "Mutaties op de kas- en bankrekeningen van het grootboek, gegroepeerd naar waarvoor het geld volgens de tegenboeking bestemd was.",
      "Revenue by customer": "Omzet per klant",
      Revenue: "Omzet",
      "Expenses by category": "Kosten per categorie",
      Expense: "Kosten",
      Current: "Huidig",
      "Aged receivables": "Debiteurenouderdom",
      "Aged payables": "Crediteurenouderdom",
      Change: "Wijziging",
      "Change %": "Wijziging %",
      Code: "Code",
      Name: "Naam",
      Cash: "Kas",
      Accrual: "Transactiebasis",
      operating: "operationele",
      investing: "investerings",
      financing: "financierings",
      "Basis: {0}": "Grondslag: {0}",
      "Amounts in {0}": "Bedragen in {0}",
      "Period: {0} to {1}": "Periode: {0} t/m {1}",
      "As of {0}": "Per {0}",
      "{0} days": "{0} dagen",
      "Assets and liabilities plus equity differ by {0}.": "Activa en passiva plus eigen vermogen verschillen {0}.",
      "General ledger: {0} {1}": "Grootboek: {0} {1}",
      "Net cash from {0} activities": "Netto kasstroom uit {0} activiteiten",
      "Open documents as of {0}.": "Openstaande documenten per {0}."
    }
  }
};
