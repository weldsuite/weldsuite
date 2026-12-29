/**
 * Plan billing text the server writes on invoice lines, in billing emails and
 * on the invoice's notes. Exported by `pnpm rust:i18n`.
 */
export const serverStrings = {
  /** `14 November 2026`. */
  date: '{d} {month} {y}',
  inboxes: 'WeldReach inboxes',
  inboxRestOfMonth: 'WeldReach inbox, rest of the month',
  phoneNumber: 'Phone number {number}',
  phoneNumberRestOfMonth: 'Phone number {number}, rest of the month',
  /** The text message with the code that proves a phone. Only letters of the GSM alphabet: any other makes it cost more. It starts with the code. */
  freeCode: '{code} is your WeldSuite code. It works for 10 minutes.',
  phoneNumberSetup: 'Phone number {number}, one-time setup',
  /** A WeldHost domain on its invoice (ADR HOST-009). */
  domain: {
    registration: 'Domain registration: {domain} (1 year)',
    renewal: 'Domain renewal: {domain} (1 year)',
    /** The in-app warning that a domain needs renewing by hand. */
    renewalNeeded: {
      title: 'Renew {domain} before {date}',
      noPaymentMethod:
        'Auto-renew could not charge {domain}: there is no saved payment method. Renew it now from WeldHost so it does not expire on {date}.',
      refused:
        'The renewal charge for {domain} did not go through. Check the payment method in Billing, then renew it from WeldHost before {date}.',
    },
    /** The in-app warning that a connected host name's certificate isn't renewing. */
    certificate: {
      failingTitle: "The SSL certificate of {host} isn't renewing",
      failing:
        "The free SSL certificate of {host} expires on {date} and WeldSuite can't renew it. Check that its DNS still points at WeldSuite; the renewal is then tried again by itself.",
      expiredTitle: 'The SSL certificate of {host} has expired',
      expired:
        "Visitors of {host} now see a security warning: its SSL certificate expired on {date} and WeldSuite can't renew it. Check that its DNS still points at WeldSuite; a new certificate then follows by itself.",
    },
  },
  plan: {
    description: '{plan}, {seats}, {cycle}',
    /** A plan at one price for the whole workspace. */
    flatDescription: '{plan}, {cycle}',
    seats: { one: '{count} seat', other: '{count} seats' },
    cycle: { monthly: 'monthly', yearly: 'yearly' },
  },
  /** Off a trial's first charge: what iDEAL or Bancontact paid to start it. */
  trialCredit: 'Already paid at the start of the trial',
  proration: {
    seatChange: '{plan}: {from} to {to} seats, rest of the period',
    upgrade: 'Upgrade to {plan} ({seats} seats), rest of the period',
    flatUpgrade: 'Upgrade to {plan}, rest of the period',
  },
  /** What a private person adds to a plan by the month. */
  extras: {
    member: 'Extra member',
    storage100: '100 GB extra storage',
    storage500: '500 GB extra storage',
    several: '{count} × {extra}',
    restOfMonth: '{extra}, rest of the month',
  },
  invoiceNote: 'Paid through Mollie ({payment}). Workspace: {workspace}.',
  /** The monthly invoice of the storefront fees Mollie collected (ADR COM-015). */
  storefrontFees: {
    line: 'Storefront transaction fees',
    lineLessReturned: 'Storefront transaction fees, less {returned} given back on refunds',
  },
};
