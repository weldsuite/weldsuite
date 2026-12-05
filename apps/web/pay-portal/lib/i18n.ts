/**
 * Customer-facing copy, one dictionary per language (en, nl, es, fr), as in
 * sign-portal. The language is the document's `locale` (the sender's choice
 * for this customer) once it is loaded; before that, and for a link that does
 * not work, the browser's Accept-Language decides. A language without a
 * dictionary falls back to English.
 *
 * Adding a language is adding its dictionary to `dictionaries`: the language
 * matching and the number and date formats follow from it.
 *
 * Dutch uses the informal "je" and Spanish "tú", as the other portals do;
 * French uses "vous".
 */

const en = {
  /** BCP 47 locale for amounts and dates in this language. */
  intlLocale: 'en-GB',
  metaDescription: 'View, download and pay your invoice, or accept your quote.',
  home: {
    title: 'Invoices and quotes',
    body: 'Open the link in the email you received to view your invoice or quote, download it and pay or accept it online.',
  },
  invalid: {
    title: 'This link is no longer valid',
    body: 'This link is no longer valid. Ask the sender for a new one.',
  },
  error: {
    title: 'Something went wrong',
    body: 'We could not load this page. Check your connection and try again.',
    retry: 'Try again',
  },
  kind: { invoice: 'Invoice', quote: 'Quote' },
  from: 'From',
  billTo: 'Bill to',
  quoteFor: 'Prepared for',
  issueDate: 'Issue date',
  dueDate: 'Due date',
  validUntil: 'Valid until',
  lines: {
    caption: 'Lines',
    description: 'Description',
    quantity: 'Qty',
    unitPrice: 'Unit price',
    vat: 'VAT',
    total: 'Total',
  },
  totals: {
    subtotal: 'Subtotal',
    vatAt: (rate: string) => `VAT ${rate}%`,
    total: 'Total',
    paid: 'Paid',
    balanceDue: 'Balance due',
  },
  notes: 'Notes',
  paymentTerms: 'Payment terms',
  details: {
    title: 'Pay by bank transfer',
    iban: 'IBAN',
    bic: 'BIC',
    reference: 'Reference',
    vatNumber: 'VAT number',
    registrationNumber: 'Chamber of Commerce',
    email: 'Email',
    phone: 'Phone',
  },
  status: {
    paid: { title: 'Paid', body: 'This invoice has been paid. Thank you.' },
    partiallyPaid: (balance: string) => ({ title: 'Partly paid', body: `A balance of ${balance} is still open.` }),
    overdue: (date: string) => ({ title: 'Overdue', body: `This invoice was due on ${date}. Please pay it as soon as you can.` }),
    cancelled: { title: 'Cancelled', body: 'This document was cancelled. There is nothing to pay.' },
    pending: { title: 'Payment pending', body: 'Your payment is being processed. This can take a moment.' },
    accepted: { title: 'Accepted', body: 'This quote has been accepted.' },
    declined: { title: 'Declined', body: 'This quote was declined.' },
    expired: (date: string | null) => ({
      title: 'Expired',
      body: date ? `This quote was valid until ${date} and can no longer be accepted.` : 'This quote has expired and can no longer be accepted.',
    }),
  },
  actions: {
    downloadPdf: 'Download PDF',
    payNow: (amount: string) => `Pay now ${amount}`,
    paying: 'Opening the payment page',
    printPage: 'Print',
  },
  pay: {
    methods: 'Pay online with iDEAL, Bancontact, card or another method.',
    conflict: 'There is nothing left to pay on this document. Reload the page to see its latest state.',
    unavailable: 'Online payment is not available right now. You can pay by bank transfer with the details below.',
    rateLimited: 'Too many attempts. Wait a minute and try again.',
    notFound: 'This link is no longer valid. Ask the sender for a new one.',
    generic: 'We could not start the payment. Please try again.',
  },
  accept: {
    title: 'Accept this quote',
    intro: 'Enter your name and email address to accept this quote.',
    name: 'Full name',
    email: 'Email address',
    emailHint: 'Format: you@example.com',
    agree: 'I accept this quote and its terms',
    submit: 'Accept quote',
    submitting: 'Accepting',
    nameRequired: 'Enter your full name.',
    emailInvalid: 'Enter an email address in the format you@example.com.',
    agreeRequired: 'Tick the box to accept the quote.',
    errorPrefix: 'Error',
    conflict: 'This quote can no longer be accepted. Reload the page to see its latest state.',
    rateLimited: 'Too many attempts. Wait a minute and try again.',
    notFound: 'This link is no longer valid. Ask the sender for a new one.',
    generic: 'We could not save your answer. Please try again.',
    doneTitle: 'Quote accepted',
    doneBody: (name: string, when: string) => `Accepted by ${name} on ${when}.`,
    thanks: 'Thank you. The sender has been told.',
  },
  return: {
    title: 'Payment',
    received: { title: 'Payment received', body: 'Thank you. Your payment has been received.' },
    pending: { title: 'Payment pending', body: 'Your payment has not been confirmed yet. This can take a moment: check again in a minute.' },
    notCompleted: { title: 'Payment not completed', body: 'The payment was not completed, and nothing was charged. You can try again.' },
    tryAgain: 'Try again',
    refresh: 'Check again',
    back: 'Back to the document',
  },
  language: 'English',
}

export type Dictionary = typeof en

const nl: Dictionary = {
  intlLocale: 'nl-NL',
  metaDescription: 'Bekijk, download en betaal je factuur, of accepteer je offerte.',
  home: {
    title: 'Facturen en offertes',
    body: 'Open de link in de e-mail die je hebt ontvangen om je factuur of offerte te bekijken, te downloaden en online te betalen of te accepteren.',
  },
  invalid: {
    title: 'Deze link is niet meer geldig',
    body: 'Deze link is niet meer geldig. Vraag de afzender om een nieuwe.',
  },
  error: {
    title: 'Er ging iets mis',
    body: 'We konden deze pagina niet laden. Controleer je verbinding en probeer het opnieuw.',
    retry: 'Opnieuw proberen',
  },
  kind: { invoice: 'Factuur', quote: 'Offerte' },
  from: 'Van',
  billTo: 'Factuur aan',
  quoteFor: 'Opgesteld voor',
  issueDate: 'Datum',
  dueDate: 'Vervaldatum',
  validUntil: 'Geldig tot',
  lines: {
    caption: 'Regels',
    description: 'Omschrijving',
    quantity: 'Aantal',
    unitPrice: 'Prijs per stuk',
    vat: 'Btw',
    total: 'Totaal',
  },
  totals: {
    subtotal: 'Subtotaal',
    vatAt: (rate: string) => `Btw ${rate}%`,
    total: 'Totaal',
    paid: 'Betaald',
    balanceDue: 'Openstaand bedrag',
  },
  notes: 'Opmerkingen',
  paymentTerms: 'Betalingsvoorwaarden',
  details: {
    title: 'Betalen per bankoverschrijving',
    iban: 'IBAN',
    bic: 'BIC',
    reference: 'Kenmerk',
    vatNumber: 'Btw-nummer',
    registrationNumber: 'KvK-nummer',
    email: 'E-mail',
    phone: 'Telefoon',
  },
  status: {
    paid: { title: 'Betaald', body: 'Deze factuur is betaald. Bedankt.' },
    partiallyPaid: (balance: string) => ({ title: 'Gedeeltelijk betaald', body: `Er staat nog ${balance} open.` }),
    overdue: (date: string) => ({ title: 'Verlopen', body: `Deze factuur had betaald moeten zijn op ${date}. Betaal hem alsjeblieft zo snel mogelijk.` }),
    cancelled: { title: 'Geannuleerd', body: 'Dit document is geannuleerd. Er hoeft niets betaald te worden.' },
    pending: { title: 'Betaling in behandeling', body: 'Je betaling wordt verwerkt. Dit kan even duren.' },
    accepted: { title: 'Geaccepteerd', body: 'Deze offerte is geaccepteerd.' },
    declined: { title: 'Afgewezen', body: 'Deze offerte is afgewezen.' },
    expired: (date: string | null) => ({
      title: 'Verlopen',
      body: date ? `Deze offerte was geldig tot ${date} en kan niet meer worden geaccepteerd.` : 'Deze offerte is verlopen en kan niet meer worden geaccepteerd.',
    }),
  },
  actions: {
    downloadPdf: 'PDF downloaden',
    payNow: (amount: string) => `Nu betalen ${amount}`,
    paying: 'De betaalpagina wordt geopend',
    printPage: 'Afdrukken',
  },
  pay: {
    methods: 'Betaal online met iDEAL, Bancontact, creditcard of een andere methode.',
    conflict: 'Er valt niets meer te betalen op dit document. Laad de pagina opnieuw voor de laatste stand.',
    unavailable: 'Online betalen is nu niet beschikbaar. Je kunt betalen per bankoverschrijving met de gegevens hieronder.',
    rateLimited: 'Te veel pogingen. Wacht een minuut en probeer het opnieuw.',
    notFound: 'Deze link is niet meer geldig. Vraag de afzender om een nieuwe.',
    generic: 'We konden de betaling niet starten. Probeer het opnieuw.',
  },
  accept: {
    title: 'Deze offerte accepteren',
    intro: 'Vul je naam en e-mailadres in om deze offerte te accepteren.',
    name: 'Volledige naam',
    email: 'E-mailadres',
    emailHint: 'Formaat: jij@voorbeeld.nl',
    agree: 'Ik accepteer deze offerte en de voorwaarden',
    submit: 'Offerte accepteren',
    submitting: 'Accepteren',
    nameRequired: 'Vul je volledige naam in.',
    emailInvalid: 'Vul een e-mailadres in zoals jij@voorbeeld.nl.',
    agreeRequired: 'Vink het vakje aan om de offerte te accepteren.',
    errorPrefix: 'Fout',
    conflict: 'Deze offerte kan niet meer worden geaccepteerd. Laad de pagina opnieuw voor de laatste stand.',
    rateLimited: 'Te veel pogingen. Wacht een minuut en probeer het opnieuw.',
    notFound: 'Deze link is niet meer geldig. Vraag de afzender om een nieuwe.',
    generic: 'We konden je antwoord niet opslaan. Probeer het opnieuw.',
    doneTitle: 'Offerte geaccepteerd',
    doneBody: (name: string, when: string) => `Geaccepteerd door ${name} op ${when}.`,
    thanks: 'Bedankt. De afzender is op de hoogte gebracht.',
  },
  return: {
    title: 'Betaling',
    received: { title: 'Betaling ontvangen', body: 'Bedankt. We hebben je betaling ontvangen.' },
    pending: { title: 'Betaling in behandeling', body: 'Je betaling is nog niet bevestigd. Dit kan even duren: kijk over een minuut opnieuw.' },
    notCompleted: { title: 'Betaling niet voltooid', body: 'De betaling is niet voltooid en er is niets afgeschreven. Je kunt het opnieuw proberen.' },
    tryAgain: 'Opnieuw proberen',
    refresh: 'Opnieuw controleren',
    back: 'Terug naar het document',
  },
  language: 'Nederlands',
}

/** Every language the portal speaks, one dictionary each. */
const es: Dictionary = {
  intlLocale: 'es-ES',
  metaDescription: 'Consulta, descarga y paga tu factura, o acepta tu presupuesto.',
  home: {
    title: 'Facturas y presupuestos',
    body: 'Abre el enlace del correo electrónico que has recibido para consultar tu factura o presupuesto, descargarlo y pagarlo o aceptarlo en línea.',
  },
  invalid: {
    title: 'Este enlace ya no es válido',
    body: 'Este enlace ya no es válido. Pide al remitente uno nuevo.',
  },
  error: {
    title: 'Algo ha salido mal',
    body: 'No hemos podido cargar esta página. Comprueba tu conexión e inténtalo de nuevo.',
    retry: 'Intentarlo de nuevo',
  },
  kind: { invoice: 'Factura', quote: 'Presupuesto' },
  from: 'De',
  billTo: 'Facturar a',
  quoteFor: 'Preparado para',
  issueDate: 'Fecha de emisión',
  dueDate: 'Fecha de vencimiento',
  validUntil: 'Válido hasta',
  lines: {
    caption: 'Líneas',
    description: 'Descripción',
    quantity: 'Cant.',
    unitPrice: 'Precio unitario',
    vat: 'IVA',
    total: 'Total',
  },
  totals: {
    subtotal: 'Subtotal',
    vatAt: (rate: string) => `IVA ${rate}%`,
    total: 'Total',
    paid: 'Pagado',
    balanceDue: 'Saldo pendiente',
  },
  notes: 'Notas',
  paymentTerms: 'Condiciones de pago',
  details: {
    title: 'Pagar por transferencia bancaria',
    iban: 'IBAN',
    bic: 'BIC',
    reference: 'Referencia',
    vatNumber: 'Número de IVA',
    registrationNumber: 'Registro mercantil',
    email: 'Correo electrónico',
    phone: 'Teléfono',
  },
  status: {
    paid: { title: 'Pagada', body: 'Esta factura ha sido pagada. Gracias.' },
    partiallyPaid: (balance: string) => ({ title: 'Pagada parcialmente', body: `Aún quedan ${balance} pendientes.` }),
    overdue: (date: string) => ({ title: 'Vencida', body: `Esta factura venció el ${date}. Págala lo antes posible, por favor.` }),
    cancelled: { title: 'Cancelado', body: 'Este documento ha sido cancelado. No hay nada que pagar.' },
    pending: { title: 'Pago pendiente', body: 'Tu pago se está procesando. Esto puede tardar un momento.' },
    accepted: { title: 'Aceptado', body: 'Este presupuesto ha sido aceptado.' },
    declined: { title: 'Rechazado', body: 'Este presupuesto ha sido rechazado.' },
    expired: (date: string | null) => ({
      title: 'Caducado',
      body: date ? `Este presupuesto era válido hasta el ${date} y ya no se puede aceptar.` : 'Este presupuesto ha caducado y ya no se puede aceptar.',
    }),
  },
  actions: {
    downloadPdf: 'Descargar PDF',
    payNow: (amount: string) => `Pagar ahora ${amount}`,
    paying: 'Abriendo la página de pago',
    printPage: 'Imprimir',
  },
  pay: {
    methods: 'Paga en línea con iDEAL, Bancontact, tarjeta u otro método.',
    conflict: 'No queda nada por pagar en este documento. Recarga la página para ver su estado más reciente.',
    unavailable: 'El pago en línea no está disponible en este momento. Puedes pagar por transferencia bancaria con los datos que aparecen a continuación.',
    rateLimited: 'Demasiados intentos. Espera un minuto e inténtalo de nuevo.',
    notFound: 'Este enlace ya no es válido. Pide al remitente uno nuevo.',
    generic: 'No hemos podido iniciar el pago. Inténtalo de nuevo.',
  },
  accept: {
    title: 'Aceptar este presupuesto',
    intro: 'Introduce tu nombre y tu dirección de correo electrónico para aceptar este presupuesto.',
    name: 'Nombre completo',
    email: 'Dirección de correo electrónico',
    emailHint: 'Formato: tu@ejemplo.com',
    agree: 'Acepto este presupuesto y sus condiciones',
    submit: 'Aceptar presupuesto',
    submitting: 'Aceptando',
    nameRequired: 'Introduce tu nombre completo.',
    emailInvalid: 'Introduce una dirección de correo electrónico con el formato tu@ejemplo.com.',
    agreeRequired: 'Marca la casilla para aceptar el presupuesto.',
    errorPrefix: 'Error',
    conflict: 'Este presupuesto ya no se puede aceptar. Recarga la página para ver su estado más reciente.',
    rateLimited: 'Demasiados intentos. Espera un minuto e inténtalo de nuevo.',
    notFound: 'Este enlace ya no es válido. Pide al remitente uno nuevo.',
    generic: 'No hemos podido guardar tu respuesta. Inténtalo de nuevo.',
    doneTitle: 'Presupuesto aceptado',
    doneBody: (name: string, when: string) => `Aceptado por ${name} el ${when}.`,
    thanks: 'Gracias. Se ha avisado al remitente.',
  },
  return: {
    title: 'Pago',
    received: { title: 'Pago recibido', body: 'Gracias. Hemos recibido tu pago.' },
    pending: { title: 'Pago pendiente', body: 'Tu pago aún no está confirmado. Esto puede tardar un momento: vuelve a comprobarlo en un minuto.' },
    notCompleted: { title: 'Pago no completado', body: 'El pago no se ha completado y no se ha cobrado nada. Puedes intentarlo de nuevo.' },
    tryAgain: 'Intentarlo de nuevo',
    refresh: 'Volver a comprobar',
    back: 'Volver al documento',
  },
  language: 'Español',
}

const fr: Dictionary = {
  intlLocale: 'fr-FR',
  metaDescription: 'Consultez, téléchargez et payez votre facture, ou acceptez votre devis.',
  home: {
    title: 'Factures et devis',
    body: 'Ouvrez le lien contenu dans l’e-mail que vous avez reçu pour consulter votre facture ou votre devis, le télécharger et le payer ou l’accepter en ligne.',
  },
  invalid: {
    title: 'Ce lien n’est plus valide',
    body: 'Ce lien n’est plus valide. Demandez-en un nouveau à l’expéditeur.',
  },
  error: {
    title: 'Une erreur s’est produite',
    body: 'Nous n’avons pas pu charger cette page. Vérifiez votre connexion et réessayez.',
    retry: 'Réessayer',
  },
  kind: { invoice: 'Facture', quote: 'Devis' },
  from: 'De',
  billTo: 'Facturé à',
  quoteFor: 'Établi pour',
  issueDate: 'Date d’émission',
  dueDate: 'Date d’échéance',
  validUntil: 'Valable jusqu’au',
  lines: {
    caption: 'Lignes',
    description: 'Description',
    quantity: 'Qté',
    unitPrice: 'Prix unitaire',
    vat: 'TVA',
    total: 'Total',
  },
  totals: {
    subtotal: 'Sous-total',
    vatAt: (rate: string) => `TVA ${rate} %`,
    total: 'Total',
    paid: 'Payé',
    balanceDue: 'Solde à payer',
  },
  notes: 'Remarques',
  paymentTerms: 'Conditions de paiement',
  details: {
    title: 'Payer par virement bancaire',
    iban: 'IBAN',
    bic: 'BIC',
    reference: 'Référence',
    vatNumber: 'N° de TVA',
    registrationNumber: 'Chambre de commerce',
    email: 'E-mail',
    phone: 'Téléphone',
  },
  status: {
    paid: { title: 'Payée', body: 'Cette facture a été payée. Merci.' },
    partiallyPaid: (balance: string) => ({ title: 'Partiellement payée', body: `Un solde de ${balance} reste à régler.` }),
    overdue: (date: string) => ({ title: 'En retard', body: `Cette facture était due le ${date}. Veuillez la régler dès que possible.` }),
    cancelled: { title: 'Annulé', body: 'Ce document a été annulé. Il n’y a rien à payer.' },
    pending: { title: 'Paiement en attente', body: 'Votre paiement est en cours de traitement. Cela peut prendre un moment.' },
    accepted: { title: 'Accepté', body: 'Ce devis a été accepté.' },
    declined: { title: 'Refusé', body: 'Ce devis a été refusé.' },
    expired: (date: string | null) => ({
      title: 'Expiré',
      body: date ? `Ce devis était valable jusqu’au ${date} et ne peut plus être accepté.` : 'Ce devis a expiré et ne peut plus être accepté.',
    }),
  },
  actions: {
    downloadPdf: 'Télécharger le PDF',
    payNow: (amount: string) => `Payer maintenant ${amount}`,
    paying: 'Ouverture de la page de paiement',
    printPage: 'Imprimer',
  },
  pay: {
    methods: 'Payez en ligne avec iDEAL, Bancontact, par carte ou avec un autre moyen de paiement.',
    conflict: 'Il n’y a plus rien à payer sur ce document. Rechargez la page pour voir son dernier état.',
    unavailable: 'Le paiement en ligne n’est pas disponible pour le moment. Vous pouvez payer par virement bancaire avec les informations ci-dessous.',
    rateLimited: 'Trop de tentatives. Patientez une minute et réessayez.',
    notFound: 'Ce lien n’est plus valide. Demandez-en un nouveau à l’expéditeur.',
    generic: 'Nous n’avons pas pu lancer le paiement. Veuillez réessayer.',
  },
  accept: {
    title: 'Accepter ce devis',
    intro: 'Saisissez votre nom et votre adresse e-mail pour accepter ce devis.',
    name: 'Nom complet',
    email: 'Adresse e-mail',
    emailHint: 'Format : vous@exemple.fr',
    agree: 'J’accepte ce devis et ses conditions',
    submit: 'Accepter le devis',
    submitting: 'Acceptation en cours',
    nameRequired: 'Saisissez votre nom complet.',
    emailInvalid: 'Saisissez une adresse e-mail au format vous@exemple.fr.',
    agreeRequired: 'Cochez la case pour accepter le devis.',
    errorPrefix: 'Erreur',
    conflict: 'Ce devis ne peut plus être accepté. Rechargez la page pour voir son dernier état.',
    rateLimited: 'Trop de tentatives. Patientez une minute et réessayez.',
    notFound: 'Ce lien n’est plus valide. Demandez-en un nouveau à l’expéditeur.',
    generic: 'Nous n’avons pas pu enregistrer votre réponse. Veuillez réessayer.',
    doneTitle: 'Devis accepté',
    doneBody: (name: string, when: string) => `Accepté par ${name} le ${when}.`,
    thanks: 'Merci. L’expéditeur a été prévenu.',
  },
  return: {
    title: 'Paiement',
    received: { title: 'Paiement reçu', body: 'Merci. Votre paiement a bien été reçu.' },
    pending: { title: 'Paiement en attente', body: 'Votre paiement n’a pas encore été confirmé. Cela peut prendre un moment : vérifiez à nouveau dans une minute.' },
    notCompleted: { title: 'Paiement non abouti', body: 'Le paiement n’a pas abouti et rien n’a été débité. Vous pouvez réessayer.' },
    tryAgain: 'Réessayer',
    refresh: 'Vérifier à nouveau',
    back: 'Retour au document',
  },
  language: 'Français',
}

export const dictionaries = { en, nl, es, fr } satisfies Record<string, Dictionary>

export type Locale = keyof typeof dictionaries
export const DEFAULT_LOCALE: Locale = 'en'
export const LOCALES = Object.keys(dictionaries) as Locale[]

export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value)
}

/** The portal language for a language tag (`nl-BE` is `nl`), or null when there is no dictionary for it. */
export function matchLocale(tag: string | null | undefined): Locale | null {
  const primary = tag?.trim().toLowerCase().split('-')[0]
  return isLocale(primary) ? primary : null
}

/** First supported locale in an `Accept-Language` header, else null. */
export function localeFromAcceptLanguage(header: string | null | undefined): Locale | null {
  if (!header) return null
  for (const part of header.split(',')) {
    const locale = matchLocale(part.split(';')[0])
    if (locale) return locale
  }
  return null
}

/** The language a route's loader data carries: a bare locale (the root's) or an object with one (a document's). */
export function localeOfLoaderData(data: unknown): Locale | null {
  if (isLocale(data)) return data
  if (data && typeof data === 'object' && 'locale' in data && isLocale(data.locale)) return data.locale
  return null
}

/** The document's language wins when there is a dictionary for it; else the browser's, else English. */
export function chooseLocale(documentLocale: string | null | undefined, acceptLanguage: string | null | undefined): Locale {
  return matchLocale(documentLocale) ?? localeFromAcceptLanguage(acceptLanguage) ?? DEFAULT_LOCALE
}

/** The BCP 47 locale that numbers, amounts and dates are written in for a portal language. */
export function intlLocale(locale: Locale): string {
  return dictionaries[locale].intlLocale
}
