/** French text the server writes for books. See `../en/server-books.ts`. */
export const serverStrings = {
  /** A recurring invoice set to send itself that was not sent: why, and the daily run's in-app notice. */
  recurring: {
    send: {
      autoFinalizeOff: "Envoi impossible : la facture n’est pas finalisée (activez la finalisation automatique).",
      finalizeFailed: "Envoi impossible : la facture n’est pas finalisée ({error})",
      notFinalized: "Envoi impossible : la facture n’est pas finalisée.",
      noAddress: "Envoi impossible : le contact n’a pas d’adresse e-mail.",
      invalidAddress: "Envoi impossible : l’adresse e-mail du contact n’est pas valide.",
      mailNotSetUp: "Envoi impossible : l’e-mail n’est pas configuré sur ce serveur.",
      linkNotSetUp: "Envoi impossible : le lien public du document n’est pas configuré (PAY_PORTAL_PUBLIC_URL et une clé de signature).",
      mailRefused: "Le serveur de messagerie a refusé l’e-mail.",
      notMarkedSent: "L’e-mail est parti, mais la facture n’a pas pu être marquée comme envoyée : {error}",
      failed: "L’e-mail n’a pas pu être envoyé : {error}"
    },
    notice: {
      title: "La facture {number} n’a pas été envoyée",
      body: "La facture récurrente a créé la facture {number}, mais elle n’a pas pu être envoyée par e-mail au client. {reason}"
    }
  },
  /** What the project's manager is told about an installment that is due ("ready" or "waiting"). */
  secondPerson: {
    someone: "Un collègue",
    ask: {
      title: "{person} demande votre accord",
      body: "{amount} à {supplier}. Le paiement part quand vous l’approuvez aussi."
    },
    approved: {
      title: "{person} a dit oui",
      body: "{amount} à {supplier} peut maintenant partir à la banque."
    }
  },
  /** E-invoices over Peppol: a delivery that failed, and the page made of one that came without a PDF. */
  peppol: {
    failed: {
      title: "La facture électronique {number} n’est pas arrivée",
      body: "La facture {number} n’a pas pu être remise via Peppol. {reason}"
    },
    /** Why it was not delivered, when WeldSuite knows; otherwise the access point's own text. */
    reason: {
      unconfirmed: "Le point d’accès n’a pas confirmé la remise.",
      refused: "Le fournisseur du client ne l’a pas acceptée.",
      left: "Votre entreprise a quitté Peppol avant l’envoi.",
      unregistered: "Votre entreprise n’est pas inscrite sur Peppol.",
      invalid: "L’expéditeur ou le destinataire n’a pas d’identifiant Peppol valide.",
      file_missing: "La facture électronique enregistrée n’existe plus."
    },
    notFetched: "Une facture électronique est arrivée par Peppol, mais elle n’a pas pu être récupérée. Demandez à l’expéditeur de la renvoyer ou de l’envoyer par e-mail. Référence : {reference}",
    otherTotal: "Le total de la facture électronique est de {sent}, mais ces lignes font {bill}. Vérifiez la TVA avant de l’approuver.",
    page: {
      invoice: "Facture",
      creditNote: "Avoir",
      date: "Date",
      due: "Échéance",
      description: "Description",
      quantity: "Quantité",
      unitPrice: "Prix",
      tax: "TVA",
      amount: "Montant",
      subtotal: "Sous-total",
      total: "Total",
      notes: "Remarques",
      payment: "Paiement",
      from: "De",
      to: "À"
    }
  },
  installments: {
    ready: {
      title: "Brouillon de facture prêt : {name}",
      body: "L’échéance {name} de {project} est arrivée. Vérifiez le brouillon de facture et envoyez-le."
    },
    waiting: {
      title: "L’échéance {name} ne peut pas encore être facturée",
      body: "Elle est arrivée pour {project}, mais il n’y a pas de brouillon de facture. {reason}"
    },
    blocked: {
      noCustomer: "Définissez d’abord le client du projet.",
      notBillable: "Le projet n’est pas facturable.",
      noPrice: "Définissez d’abord le prix du projet.",
      noEntity: "Son entité juridique n’existe plus."
    }
  },
  statement: {
    title: 'Relevé des postes ouverts',
    invoice: 'Facture',
    creditNote: 'Avoir',
    document: 'Document',
    date: 'Date',
    dueDate: 'Date d’échéance',
    amount: 'Montant',
    balance: 'Solde',
    total: 'Total dû',
    from: 'De',
    to: 'À',
    nothingOpen: 'Aucun poste ouvert.',
    vatNumber: 'N° de TVA',
  },
  document: {
    description: 'Description',
    quantity: 'Qté',
    unitPrice: 'Prix unitaire',
    tax: 'TVA',
    amount: 'Montant',
    subtotal: 'Sous-total',
    total: 'Total',
    paid: 'Payé',
    balanceDue: 'Solde dû',
    notes: 'Remarques',
    payment: 'Paiement',
    from: 'De',
    to: 'À',
    invoice: 'Facture',
    creditNote: 'Avoir',
    quote: 'Devis',
    issueDate: 'Date',
    dueDate: 'Date d’échéance',
    validUntil: 'Valable jusqu’au',
    reference: 'Référence',
    vat: 'N° de TVA',
    registration: 'N° d’immatriculation',
    payTo: 'Veuillez virer le montant sur l’IBAN',
    payRef: 'en indiquant',
    scanToPay: 'Scannez pour payer avec votre application bancaire',
    payOnline: 'Payer en ligne :',
    termsDays: 'Paiement sous {days} jours',
  },
  delivery: {
    openInvoices: 'Factures ouvertes :',
  },
  currency: {
    INR: 'Roupie indienne',
    BRL: 'Réal brésilien',
  },
  email: {
    invoice: {
      subject: 'Facture {number} de {companyName}',
      body: 'Bonjour {customerName},\n\nVeuillez trouver ci-joint la facture {number} de {companyName} d’un montant de {amount}. Nous vous remercions de la régler avant le {dueDate}.\n\nVous pouvez consulter et payer la facture sur {link}.\n\nCordialement,\n{companyName}',
    },
    creditNote: {
      subject: 'Avoir {number} de {companyName}',
      body: 'Bonjour {customerName},\n\nVeuillez trouver ci-joint l’avoir {number} de {companyName} d’un montant de {amount}.\n\nVous pouvez le consulter sur {link}.\n\nCordialement,\n{companyName}',
    },
    quote: {
      subject: 'Devis {number} de {companyName}',
      body: 'Bonjour {customerName},\n\nVeuillez trouver ci-joint le devis {number} de {companyName} d’un montant de {amount}. Le devis est valable jusqu’au {dueDate}.\n\nVous pouvez le consulter et l’accepter sur {link}.\n\nCordialement,\n{companyName}',
    },
    reminder1: {
      subject: 'Rappel : facture {number}',
      body: 'Bonjour {customerName},\n\nD’après nos écritures, la facture {number} d’un montant de {amount} n’a pas encore été réglée. Elle était à échéance le {dueDate}. Il s’agit peut-être d’un oubli.\n\nVous pouvez consulter et payer la facture sur {link}.\n\nCordialement,\n{companyName}',
    },
    reminder2: {
      subject: 'Deuxième rappel : facture {number}',
      body: 'Bonjour {customerName},\n\nMalgré notre précédent rappel, nous n’avons pas encore reçu le paiement de la facture {number} d’un montant de {amount} (échéance le {dueDate}). Nous vous prions de la régler dans les meilleurs délais.\n\nVous pouvez payer sur {link}.\n\nCordialement,\n{companyName}',
    },
    reminder3: {
      subject: 'Dernier avis : facture {number}',
      body: 'Bonjour {customerName},\n\nLa facture {number} d’un montant de {amount} (échéance le {dueDate}) reste impayée malgré nos rappels. Ceci est notre dernier avis.\n\nVeuillez régler le montant sous 14 jours sur {link}.\n\nCordialement,\n{companyName}',
    },
    statutoryNotice: {
      subject: 'Dernier avis (mise en demeure de 14 jours) : facture {number}',
      body: 'Bonjour {customerName},\n\nLa facture {number} d’un montant de {amount} (échéance le {dueDate}) reste impayée malgré nos rappels.\n\nVeuillez régler la somme due de {totalClaim} dans un délai de {noticeDays} jours à compter de la réception de ce courrier sur {link}. À défaut, nous sommes en droit de facturer des frais de recouvrement extrajudiciaire de {collectionCosts} ainsi que les intérêts légaux.\n\nCordialement,\n{companyName}',
    },
    statutoryClaim: {
      subject: 'Mise en demeure avec frais de recouvrement : facture {number}',
      body: 'Bonjour {customerName},\n\nLa facture {number} d’un montant de {amount} (échéance le {dueDate}) reste impayée. Nous facturons donc des frais de recouvrement extrajudiciaire de {collectionCosts} ainsi que des intérêts légaux de {interest}.\n\nVeuillez régler immédiatement la somme totale de {totalClaim} sur {link}.\n\nCordialement,\n{companyName}',
    },
  },
  reports: {
    msg: {
      Income: 'Produits',
      'Total income': 'Total des produits',
      'Cost of goods sold': 'Coût des marchandises vendues',
      'Total cost of goods sold': 'Total du coût des marchandises vendues',
      'Gross profit': 'Marge brute',
      Expenses: 'Charges',
      'Total expenses': 'Total des charges',
      'Net operating income': 'Résultat d’exploitation net',
      'Other income': 'Autres produits',
      'Total other income': 'Total des autres produits',
      'Other expenses': 'Autres charges',
      'Total other expenses': 'Total des autres charges',
      'Net other income': 'Autres produits nets',
      'Net income': 'Résultat net',
      'Profit and loss': 'Compte de résultat',
      Assets: 'Actifs',
      'Total assets': 'Total des actifs',
      Liabilities: 'Passifs',
      'Total liabilities': 'Total des passifs',
      Equity: 'Capitaux propres',
      'Total equity': 'Total des capitaux propres',
      'Total liabilities and equity': 'Total des passifs et capitaux propres',
      'Balance sheet': 'Bilan',
      Debit: 'Débit',
      Credit: 'Crédit',
      Total: 'Total',
      'Trial balance': 'Balance générale',
      Date: 'Date',
      Entry: 'Écriture',
      Balance: 'Solde',
      'Opening balance': 'Solde d’ouverture',
      'Closing balance': 'Solde de clôture',
      'Only the lines of the requested page are listed.': 'Seules les lignes de la page demandée sont listées.',
      'Operating activities': 'Activités d’exploitation',
      'Investing activities': 'Activités d’investissement',
      'Financing activities': 'Activités de financement',
      'Customer receipts': 'Encaissements clients',
      'Supplier payments': 'Paiements fournisseurs',
      'Operating expenses paid': 'Charges d’exploitation payées',
      Taxes: 'Impôts et taxes',
      Payroll: 'Paie',
      'Other operating': 'Autres opérations d’exploitation',
      'Fixed assets': 'Immobilisations',
      Loans: 'Prêts',
      'Opening cash balance': 'Trésorerie d’ouverture',
      'Net change in cash': 'Variation nette de la trésorerie',
      'Closing cash balance': 'Trésorerie de clôture',
      'By month': 'Par mois',
      'Cash flow': 'Flux de trésorerie',
      Inflows: 'Entrées',
      Outflows: 'Sorties',
      Net: 'Net',
      'Movements on the cash and bank accounts of the ledger, grouped by what the other side of each entry says the money was for.': 'Mouvements sur les comptes de caisse et de banque du grand livre, regroupés selon la contrepartie de chaque écriture.',
      'Revenue by customer': 'Chiffre d’affaires par client',
      Revenue: 'Chiffre d’affaires',
      'Expenses by category': 'Charges par catégorie',
      Expense: 'Charge',
      Current: 'Courant',
      'Aged receivables': 'Balance âgée des créances clients',
      'Aged payables': 'Balance âgée des dettes fournisseurs',
      Change: 'Variation',
      'Change %': 'Variation %',
      Code: 'Code',
      Name: 'Nom',
      Cash: 'Caisse',
      Accrual: 'Engagement',
      operating: 'exploitation',
      investing: 'investissement',
      financing: 'financement',
      'Basis: {0}': 'Base : {0}',
      'Amounts in {0}': 'Montants en {0}',
      'Period: {0} to {1}': 'Période : du {0} au {1}',
      'As of {0}': 'Au {0}',
      '{0} days': '{0} jours',
      'Assets and liabilities plus equity differ by {0}.': 'L’actif et le passif plus les capitaux propres diffèrent de {0}.',
      'General ledger: {0} {1}': 'Grand livre : {0} {1}',
      'Net cash from {0} activities': 'Flux de trésorerie nets : {0}',
      'Open documents as of {0}.': 'Documents ouverts au {0}.',
    },
  },
};
