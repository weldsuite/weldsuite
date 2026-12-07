/**
 * Plan billing text the server writes on invoice lines, in billing emails and
 * on the invoice's notes. Exported by `pnpm rust:i18n`.
 */
export const serverStrings = {
  /** `14 November 2026`. */
  date: '{d} {month} {y}',
  inboxes: 'WeldReach inboxes',
  inboxRestOfMonth: 'WeldReach inbox, rest of the month',
  plan: {
    description: '{plan}, {seats}, {cycle}',
    seats: { one: '{count} seat', other: '{count} seats' },
    cycle: { monthly: 'monthly', yearly: 'yearly' },
  },
  proration: {
    seatChange: '{plan}: {from} to {to} seats, rest of the period',
    upgrade: 'Upgrade to {plan} ({seats} seats), rest of the period',
  },
  invoiceNote: 'Paid through Mollie ({payment}). Workspace: {workspace}.',
  /** The monthly invoice of the storefront fees Mollie collected (ADR COM-015). */
  storefrontFees: {
    line: 'Storefront transaction fees',
    lineLessReturned: 'Storefront transaction fees, less {returned} given back on refunds',
  },
};
