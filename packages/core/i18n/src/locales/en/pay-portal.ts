/**
 * WeldBooks' public page for an invoice or quote (apps/web/pay-portal), in
 * English: a customer views, downloads, pays or accepts the document they were
 * sent. The server picks the language (the document's `locale`, else
 * Accept-Language, else English) and sends that one dictionary with the page.
 * `{name}` placeholders are filled in the portal; every language keeps the
 * same ones. Amounts and dates are formatted by the portal, not written here.
 */
export const payPortal = {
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
    /** `{rate}` is the percentage, already formatted ("21"). */
    vatAt: 'VAT {rate}%',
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
    partiallyPaid: { title: 'Partly paid', body: 'A balance of {balance} is still open.' },
    overdue: { title: 'Overdue', body: 'This invoice was due on {date}. Please pay it as soon as you can.' },
    cancelled: { title: 'Cancelled', body: 'This document was cancelled. There is nothing to pay.' },
    pending: { title: 'Payment pending', body: 'Your payment is being processed. This can take a moment.' },
    accepted: { title: 'Accepted', body: 'This quote has been accepted.' },
    declined: { title: 'Declined', body: 'This quote was declined.' },
    /** `body` when the quote has a valid-until date, `bodyWithoutDate` when it has none. */
    expired: {
      title: 'Expired',
      body: 'This quote was valid until {date} and can no longer be accepted.',
      bodyWithoutDate: 'This quote has expired and can no longer be accepted.',
    },
  },
  actions: {
    downloadPdf: 'Download PDF',
    payNow: 'Pay now {amount}',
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
    /** `{name}` is who accepted, `{when}` the date and time. */
    doneBody: 'Accepted by {name} on {when}.',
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
};
