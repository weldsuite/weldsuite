/** French text the server writes for billing. See `../en/server-billing.ts`. */
export const serverStrings = {
  date: '{d} {month} {y}',
  inboxes: 'Boîtes de réception WeldReach',
  inboxRestOfMonth: 'Boîte de réception WeldReach, reste du mois',
  plan: {
    description: '{plan}, {seats}, {cycle}',
    seats: {
      one: '{count} siège',
      other: '{count} sièges',
    },
    cycle: {
      monthly: 'mensuel',
      yearly: 'annuel',
    },
  },
  proration: {
    seatChange: '{plan} : de {from} à {to} sièges, reste de la période',
    upgrade: 'Passage à {plan} ({seats} sièges), reste de la période',
  },
  invoiceNote: 'Payé via Mollie ({payment}). Espace de travail : {workspace}.',
};
