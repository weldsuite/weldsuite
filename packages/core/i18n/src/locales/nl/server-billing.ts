/** Abonnementsfacturatie-tekst van de server. Zie `../en/server-billing.ts`. */
export const serverStrings = {
  date: '{d} {month} {y}',
  inboxes: 'WeldReach-inboxen',
  inboxRestOfMonth: 'WeldReach-inbox, rest van de maand',
  plan: {
    description: '{plan}, {seats}, {cycle}',
    seats: { one: '{count} gebruiker', other: '{count} gebruikers' },
    cycle: { monthly: 'maandelijks', yearly: 'jaarlijks' },
  },
  proration: {
    seatChange: '{plan}: van {from} naar {to} gebruikers, rest van de periode',
    upgrade: 'Overstap naar {plan} ({seats} gebruikers), rest van de periode',
  },
  invoiceNote: 'Betaald via Mollie ({payment}). Werkruimte: {workspace}.',
  storefrontFees: {
    line: 'Transactiekosten webwinkel',
    lineLessReturned: 'Transactiekosten webwinkel, min {returned} teruggegeven bij terugbetalingen',
  },
};
