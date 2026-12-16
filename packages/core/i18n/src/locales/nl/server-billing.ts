/** Abonnementsfacturatie-tekst van de server. Zie `../en/server-billing.ts`. */
export const serverStrings = {
  date: '{d} {month} {y}',
  inboxes: 'WeldReach-inboxen',
  inboxRestOfMonth: 'WeldReach-inbox, rest van de maand',
  domain: {
    registration: 'Domeinregistratie: {domain} (1 jaar)',
    renewal: 'Domeinverlenging: {domain} (1 jaar)',
    renewalNeeded: {
      title: 'Verleng {domain} vóór {date}',
      noPaymentMethod:
        'Automatisch verlengen kon {domain} niet afschrijven: er is geen betaalmethode opgeslagen. Verleng het domein nu in WeldHost, zodat het niet verloopt op {date}.',
      refused:
        'De afschrijving voor het verlengen van {domain} is niet gelukt. Controleer de betaalmethode bij Facturering en verleng het domein vóór {date} in WeldHost.',
    },
  },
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
