/** Abonnementsfacturatie-tekst van de server. Zie `../en/server-billing.ts`. */
export const serverStrings = {
  date: '{d} {month} {y}',
  inboxes: 'WeldReach-inboxen',
  inboxRestOfMonth: 'WeldReach-inbox, rest van de maand',
  phoneNumber: 'Telefoonnummer {number}',
  phoneNumberRestOfMonth: 'Telefoonnummer {number}, rest van de maand',
  /** The text message with the code that proves a phone. Only letters of the GSM alphabet: any other makes it cost more. It starts with the code. */
  freeCode: '{code} is uw WeldSuite-code. De code werkt 10 minuten.',
  phoneNumberSetup: 'Telefoonnummer {number}, eenmalige activering',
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
    /** The in-app warning that a connected host name's certificate isn't renewing. */
    certificate: {
      failingTitle: 'Het SSL-certificaat van {host} wordt niet verlengd',
      failing:
        'Het gratis SSL-certificaat van {host} verloopt op {date} en WeldSuite kan het niet verlengen. Controleer of de DNS nog naar WeldSuite wijst; de verlenging wordt dan vanzelf opnieuw geprobeerd.',
      expiredTitle: 'Het SSL-certificaat van {host} is verlopen',
      expired:
        'Bezoekers van {host} zien nu een beveiligingswaarschuwing: het SSL-certificaat is op {date} verlopen en WeldSuite kan het niet verlengen. Controleer of de DNS nog naar WeldSuite wijst; daarna volgt vanzelf een nieuw certificaat.',
    },
  },
  plan: {
    description: '{plan}, {seats}, {cycle}',
    flatDescription: '{plan}, {cycle}',
    seats: { one: '{count} gebruiker', other: '{count} gebruikers' },
    cycle: { monthly: 'maandelijks', yearly: 'jaarlijks' },
  },
  trialCredit: 'Al betaald bij de start van de proefperiode',
  proration: {
    seatChange: '{plan}: van {from} naar {to} gebruikers, rest van de periode',
    upgrade: 'Overstap naar {plan} ({seats} gebruikers), rest van de periode',
    flatUpgrade: 'Overstap naar {plan}, rest van de periode',
  },
  extras: {
    member: 'Extra lid',
    storage100: '100 GB extra opslag',
    storage500: '500 GB extra opslag',
    several: '{count} × {extra}',
    restOfMonth: '{extra}, rest van de maand',
  },
  invoiceNote: 'Betaald via Mollie ({payment}). Werkruimte: {workspace}.',
  storefrontFees: {
    line: 'Transactiekosten webwinkel',
    lineLessReturned: 'Transactiekosten webwinkel, min {returned} teruggegeven bij terugbetalingen',
  },
};
